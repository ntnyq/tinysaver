import { isString, isInteger, isUndefined, isNull } from '@ntnyq/utils'
import { createAbortError } from '../shared/abort'
import {
  CANCELLATION_SOURCE,
  CANCELLATION_TIMEOUT,
  DOWNLOAD_CONFLICT_ACTION,
  DOWNLOAD_STATE,
  MAX_TIMEOUT,
  PROGRESS_INTERVAL,
  WEB_EXTENSION_SAVE_ERROR_CODE as ERROR_CODE,
} from './constants'
import type { CancellationSource } from './constants'
import { toWebExtensionSaveError, WebExtensionSaveError } from './error'
import { findFinalDownload, recordEarlyChange } from './events'
import type { EarlyChange } from './events'
import {
  createBlobUrl,
  resolveObjectUrlAdapter,
  resolveSaveSource,
  resolveDownloadsApi,
  resolveDownloadFilename,
  validateBlobUrl,
  validateSignal,
} from './input'
import type { SaveInput } from './input'
import { runSafely, createSaveNotifications } from './notifications'
import type {
  BlobUrlOptions,
  DownloadDelta,
  DownloadItem,
  DownloadState,
  WebExtensionDownloadApi,
  WebExtensionSaverOptions,
} from './types'

/**
 * Coordinate a single native download until it stops using the object URL.
 * A timeout can notify the caller before the browser has stopped.
 */
class SaveTask {
  // Type-only declarations avoid a generated helper call per class field.
  declare private readonly options: WebExtensionSaverOptions & BlobUrlOptions
  declare private readonly notifications: ReturnType<
    typeof createSaveNotifications
  >
  declare private api?: WebExtensionDownloadApi
  declare private id?: number
  // Discard other IDs as soon as download() identifies this task.
  declare private earlyEvents?: Map<number, EarlyChange>
  declare private nativeReason: string | undefined
  declare private completedPath: string | undefined
  declare private deadline?: number
  declare private filename: string
  declare private revokeUrl?: () => void | Promise<void>
  declare private abortSignal?: AbortSignal
  declare private timeoutId?: ReturnType<typeof setTimeout>
  declare private pollTimerId?: ReturnType<typeof setTimeout>
  declare private cancellation?: { reason: unknown }
  declare private hasTerminated: boolean

  declare private readonly onFailure: (cause: unknown) => void
  declare private readonly onAbort: () => void
  declare private readonly onDownloadChanged: (delta: DownloadDelta) => void
  declare private readonly onDownloadErased: (id: number) => void

  constructor(options: WebExtensionSaverOptions & BlobUrlOptions) {
    this.options = options
    this.filename = ''
    this.hasTerminated = false
    this.notifications = createSaveNotifications(options)

    this.onFailure = cause => {
      this.releaseResources()
      this.notifications.fail(toWebExtensionSaveError(cause))
    }

    this.onAbort = () => {
      const signal = this.options.signal

      this.requestCancellation(
        signal && 'reason' in signal ? signal.reason : createAbortError(),
        CANCELLATION_SOURCE.abort,
      )
    }

    this.onDownloadChanged = delta => {
      if (this.earlyEvents) {
        recordEarlyChange(this.earlyEvents, delta.id, delta)
      } else if (delta.id === this.id && !this.hasTerminated) {
        this.handleChange(delta)
      }
    }

    this.onDownloadErased = id => {
      if (this.earlyEvents) {
        recordEarlyChange(this.earlyEvents, id, null)
      }

      if (id !== this.id || this.hasTerminated) {
        return
      }

      this.failErased(id)
    }
  }

  /**
   * Only a completion event can confirm the final destination.
   * @param delta - Native change matched to this download ID.
   */
  private handleChange(delta: DownloadDelta) {
    if (delta.error) {
      this.nativeReason = delta.error.current
    }

    if (delta.state?.current === DOWNLOAD_STATE.complete) {
      this.completedPath = delta.filename?.current
    }

    this.handleDownloadState(delta.id, delta.state?.current, this.nativeReason)
  }

  private failErased(id: number) {
    this.releaseResources()
    const reason = this.cancellation
      ? this.cancellation.reason
      : new WebExtensionSaveError(ERROR_CODE.downloadErased, { downloadId: id })

    this.notifications.fail(reason)
  }

  private isActive() {
    return !this.hasTerminated && !this.cancellation
  }

  start(input: SaveInput, filename?: string) {
    this.prepareDownload(input, filename).catch(this.onFailure)

    return this.notifications.promise
  }

  private async prepareDownload(input: SaveInput, filename?: string) {
    const source = resolveSaveSource(input)

    // Accept ownership before path and capability checks can reject the save.
    if (isString(source) && this.options.revokeObjectURL === true) {
      const adapter = resolveObjectUrlAdapter(this.options.objectURL)

      this.revokeUrl = () => adapter.revokeObjectURL(source)
    }

    this.filename = resolveDownloadFilename(source, filename)
    this.api = resolveDownloadsApi(this.options.downloads)
    this.listenForCancellation()

    if (this.cancellation) {
      this.releaseResources()

      return
    }

    const url = isString(source) ? source : await this.createOwnedUrl(source)

    // A signal or timeout may fire while the adapter creates the URL.
    if (!this.isActive()) {
      this.releaseResources()

      return
    }

    await this.startDownload(this.api, url)
  }

  private async createOwnedUrl(blob: Blob) {
    const adapter = resolveObjectUrlAdapter(this.options.objectURL)
    const url = await createBlobUrl(adapter, blob)

    this.revokeUrl = () => adapter.revokeObjectURL(url)
    validateBlobUrl(url)

    return url
  }

  private listenForCancellation() {
    const { timeout = 0, signal } = this.options

    if (!Number.isFinite(timeout) || timeout < 0 || timeout > MAX_TIMEOUT) {
      throw new WebExtensionSaveError(ERROR_CODE.invalidArgument)
    }

    validateSignal(signal)

    if (signal?.aborted === true) {
      this.onAbort()

      return
    }

    if (signal) {
      this.abortSignal = signal
      signal.addEventListener('abort', this.onAbort, { once: true })
    }

    if (timeout > 0) {
      this.deadline = Date.now() + timeout
      this.timeoutId = setTimeout(() => {
        this.requestCancellation(
          new WebExtensionSaveError(ERROR_CODE.timeout, {
            downloadId: this.id,
          }),
          CANCELLATION_SOURCE.timeout,
        )
      }, timeout)
    }
  }

  private async startDownload(api: WebExtensionDownloadApi, url: string) {
    // Register listeners first so a failed subscription prevents submission.
    api.onChanged.addListener(this.onDownloadChanged)
    api.onErased?.addListener(this.onDownloadErased)

    // Injected subscriptions can synchronously abort before submission.
    if (!this.isActive()) {
      this.releaseResources()

      return
    }

    const { conflictAction = DOWNLOAD_CONFLICT_ACTION.uniquify, saveAs } =
      this.options

    this.earlyEvents = new Map()
    const id = await api.download({
      url,
      filename: this.filename,
      conflictAction,
      ...(isUndefined(saveAs) ? {} : { saveAs }),
    })

    if (!isDownloadId(id)) {
      throw new WebExtensionSaveError(ERROR_CODE.unsupported)
    }

    this.id = id
    const { terminal, reason } = this.earlyEvents.get(id) ?? {}

    this.nativeReason = reason
    delete this.earlyEvents

    if (!isUndefined(terminal)) {
      this.replayTerminalEvent(id, terminal)

      return
    }

    if (this.cancellation) {
      await this.cancelDownload(api, id)

      return
    }

    this.notifications.reportStart(id, this.filename)

    // A small file can finish before download() returns its ID.
    if (!this.hasTerminated) {
      await this.refreshDownload(id, true)
    }
  }

  /**
   * Stop observing before a start callback can cancel an already ended task.
   * @param id - Native ID matched against events received during creation.
   * @param terminal - First terminal change, or null for a removed record.
   */
  private replayTerminalEvent(id: number, terminal: DownloadDelta | null) {
    this.releaseResources()

    if (this.cancellation) {
      return
    }

    this.notifications.reportStart(id, this.filename)

    if (terminal) {
      this.handleChange(terminal)
    } else {
      this.failErased(id)
    }
  }

  private requestCancellation(reason: unknown, source: CancellationSource) {
    if (!this.isActive()) {
      return
    }

    this.cancellation = { reason }
    this.clearTimersAndAbortListener()

    if (source === CANCELLATION_SOURCE.timeout || isUndefined(this.id)) {
      this.notifications.fail(reason)
    }

    if (this.api && !isUndefined(this.id)) {
      const { api, id } = this

      this.cancelDownload(api, id).catch(this.onFailure)
    }
  }

  /**
   * @returns Milliseconds left to resolve a race between abort and completion.
   */
  private cancellationDelay() {
    return isUndefined(this.deadline)
      ? CANCELLATION_TIMEOUT
      : Math.min(CANCELLATION_TIMEOUT, Math.max(0, this.deadline - Date.now()))
  }

  private async cancelDownload(api: WebExtensionDownloadApi, id: number) {
    // Bound the caller's wait independently of native resource ownership.
    // A late event or snapshot still releases the URL after this deadline.
    this.timeoutId = setTimeout(() => {
      this.notifications.fail(this.cancellation?.reason)

      // Either cancel() or its follow-up search may still be pending.
      if (!this.hasTerminated) {
        this.refreshDownload(id, true).catch(this.onFailure)
      }
    }, this.cancellationDelay())

    try {
      await api.cancel(id)
    } catch {
      // Completion can win the race with cancel(). Check the actual record.
    }

    // A failed search leaves URL ownership unchanged until a retry or event
    // confirms termination. A completed snapshot wins a pending abort.
    if (!this.hasTerminated) {
      await this.refreshDownload(id, true)
    }

    if (!this.hasTerminated) {
      clearTimeout(this.timeoutId)
      this.notifications.fail(this.cancellation?.reason)
    }
  }

  /**
   * Distinguish a deleted record (null) from a transient query failure.
   */
  private async findDownload(id: number) {
    try {
      const items = await this.api?.search({ id })

      return items?.find(item => item.id === id) ?? null
    } catch {
      return undefined
    }
  }

  private async refreshDownload(id: number, initial = false) {
    const item = await this.findDownload(id)

    if (this.hasTerminated) {
      return
    }

    if (isNull(item)) {
      this.onDownloadErased(id)

      return
    }

    if (item) {
      this.handleDownloadState(id, item.state, item.error, item)
    }

    // A cancellation can leave a briefly active record and no terminal event.
    // Keep checking ownership without reporting progress after cancellation.
    const retry = initial && (!item || !!this.cancellation)

    if (retry || (this.isActive() && this.options.onProgress)) {
      this.scheduleRefresh(id, retry)
    }
  }

  private scheduleRefresh(id: number, retry: boolean) {
    if (this.hasTerminated) {
      return
    }

    // An outstanding initial search can fail alongside the cancellation query.
    clearTimeout(this.pollTimerId)
    this.pollTimerId = setTimeout(() => {
      this.refreshDownload(id, retry).catch(this.onFailure)
    }, PROGRESS_INTERVAL)
  }

  private handleDownloadState(
    id: number,
    state?: string,
    reason?: string | null,
    item?: DownloadItem,
  ) {
    if (
      state === DOWNLOAD_STATE.complete ||
      state === DOWNLOAD_STATE.interrupted
    ) {
      // Claim the terminal state before any callback or metadata lookup.
      this.releaseResources()

      if (!this.notifications.isDone) {
        this.notifications.reportState(state, id)
        this.settleDownload(id, state, reason, item).catch(this.onFailure)
      }
    } else if (state === DOWNLOAD_STATE.inProgress && !this.cancellation) {
      this.notifications.reportState(state, id)

      // A state observer can synchronously cancel or finish the download.
      if (this.isActive()) {
        this.notifications.reportProgress(item)
      }
    }
  }

  private async settleDownload(
    id: number,
    state: Exclude<DownloadState, typeof DOWNLOAD_STATE.inProgress>,
    nativeReason?: string | null,
    snapshot?: DownloadItem,
  ) {
    if (state === DOWNLOAD_STATE.complete) {
      const item =
        snapshot ??
        (await findFinalDownload(
          id,
          () => this.findDownload(id),
          this.options.timeout,
        ))

      this.notifications.complete(
        id,
        this.filename,
        item?.state === state ? item : undefined,
        this.completedPath,
      )

      return
    }

    if (this.cancellation) {
      this.notifications.fail(this.cancellation.reason)

      return
    }

    const reason =
      nativeReason ??
      this.nativeReason ??
      (await this.findInterruptionReason(id))
    const code =
      reason === ERROR_CODE.userCanceled
        ? ERROR_CODE.userCanceled
        : ERROR_CODE.downloadInterrupted

    this.notifications.fail(
      new WebExtensionSaveError(code, { downloadId: id, reason }),
    )
  }

  /**
   * @param id - Interrupted download missing an error in its first event.
   * @returns A matching error from the next change or the native record.
   */
  private async findInterruptionReason(id: number) {
    const item = await findFinalDownload(
      id,
      () => this.findDownload(id),
      this.options.timeout,
      this.api?.onChanged,
    )

    return item?.state === DOWNLOAD_STATE.interrupted
      ? (item.error ?? undefined)
      : undefined
  }

  private clearTimersAndAbortListener() {
    clearTimeout(this.timeoutId)
    clearTimeout(this.pollTimerId)
    const signal = this.abortSignal

    if (signal) {
      delete this.abortSignal
      runSafely(() => signal.removeEventListener('abort', this.onAbort))
    }
  }

  private releaseResources() {
    if (this.hasTerminated) {
      return
    }

    this.hasTerminated = true
    delete this.earlyEvents
    this.clearTimersAndAbortListener()
    runSafely(() => this.api?.onChanged.removeListener(this.onDownloadChanged))
    runSafely(() => this.api?.onErased?.removeListener(this.onDownloadErased))

    if (this.revokeUrl) {
      runSafely(this.revokeUrl)
    }
  }
}

/**
 * Start a single save, keeping all listeners and timers local to the task.
 * @param input - Blob, File or URL supplied to the selected entry point.
 * @param filename - Optional destination.
 * @param options - Merged instance and call options.
 * @returns The requested creation or completion result.
 */
export function save(
  input: SaveInput,
  filename: string | undefined,
  options: WebExtensionSaverOptions & BlobUrlOptions,
) {
  return new SaveTask(options).start(input, filename)
}

/**
 * Reject invalid IDs returned by unsupported download implementations.
 * @param id - Value returned by the native download method.
 * @returns Whether the value is a nonnegative integer.
 */
function isDownloadId(id: number) {
  return isInteger(id) && id >= 0
}
