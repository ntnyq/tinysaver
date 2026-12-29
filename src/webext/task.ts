import { isString, isInteger, isUndefined, isNull } from '@ntnyq/utils'
import { createAbortError } from '../shared/abort'
import {
  CANCELLATION_SOURCE,
  type CancellationSource,
  DOWNLOAD_CONFLICT_ACTION,
  DOWNLOAD_STATE,
  FINAL_LOOKUP_TIMEOUT,
  MAX_TIMEOUT,
  PROGRESS_INTERVAL,
  WEB_EXTENSION_SAVE_ERROR_CODE as ERROR_CODE,
} from './constants'
import { toWebExtensionSaveError, WebExtensionSaveError } from './error'
import {
  createBlobUrl,
  resolveObjectUrlAdapter,
  resolveSaveSource,
  type SaveInput,
  resolveDownloadsApi,
  resolveDownloadFilename,
  validateBlobUrl,
  validateSignal,
} from './input'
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
  // Before download() resolves, keep the first terminal event per candidate ID.
  // A null entry denotes erasure. Drop unrelated IDs as soon as ours is known.
  declare private earlyEvents?: Map<number, DownloadDelta | null>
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
      const state = delta.state?.current

      if (
        this.earlyEvents &&
        (state === DOWNLOAD_STATE.complete ||
          state === DOWNLOAD_STATE.interrupted) &&
        !this.earlyEvents.has(delta.id)
      ) {
        this.earlyEvents.set(delta.id, delta)
      }

      if (delta.id === this.id && !this.hasTerminated) {
        this.handleDownloadState(delta.id, state, delta.error?.current)
      }
    }

    this.onDownloadErased = id => {
      if (this.earlyEvents && !this.earlyEvents.has(id)) {
        this.earlyEvents.set(id, null)
      }

      if (id !== this.id || this.hasTerminated) {
        return
      }

      this.failErased(id)
    }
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

    if (!isInteger(id) || id < 0) {
      throw new WebExtensionSaveError(ERROR_CODE.unsupported)
    }

    this.id = id
    const terminal = this.earlyEvents.get(id)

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
      this.handleDownloadState(
        id,
        terminal.state?.current,
        terminal.error?.current,
      )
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

  private async cancelDownload(api: WebExtensionDownloadApi, id: number) {
    let canceled = false

    try {
      await api.cancel(id)
      canceled = true
    } catch {
      // Completion can win the race with cancel(). Check the actual record.
    }

    // Native events may have already settled this task during cancel().
    const item = this.hasTerminated ? undefined : await this.findDownload(id)

    if (this.hasTerminated) {
      return
    }

    if (item && item.state !== DOWNLOAD_STATE.inProgress) {
      this.handleDownloadState(id, item.state, item.error, item)

      return
    }

    // Retain the URL if the browser still reports an active download.
    if (isUndefined(item) && !canceled) {
      // A late ID can hide a terminal event that preceded both failed calls.
      this.scheduleRefresh(id, true)
    } else if (!item) {
      this.releaseResources()
    }

    this.notifications.fail(this.cancellation?.reason)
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

    // Retry a missed initial snapshot. Chain samples to bound concurrency.
    const retry = initial && !item

    if (retry || (this.isActive() && this.options.onProgress)) {
      this.scheduleRefresh(id, retry)
    }
  }

  private scheduleRefresh(id: number, retry: boolean) {
    // An outstanding initial search can fail alongside the cancellation query.
    clearTimeout(this.pollTimerId)
    this.pollTimerId = setTimeout(() => {
      this.refreshDownload(id, retry).catch(this.onFailure)
    }, PROGRESS_INTERVAL)
  }

  private handleDownloadState(
    id: number,
    state?: string,
    reason?: string,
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

  /**
   * Bound optional lookups without changing the confirmed native outcome.
   * @param id - ID from the terminal event.
   * @returns Available metadata, or no record if the query stalls or fails.
   */
  private async findFinalDownload(id: number) {
    const { timeout = 0 } = this.options
    const limit =
      timeout > 0
        ? Math.min(timeout, FINAL_LOOKUP_TIMEOUT)
        : FINAL_LOOKUP_TIMEOUT
    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), limit)
    })

    try {
      return await Promise.race([this.findDownload(id), deadline])
    } finally {
      clearTimeout(timer)
    }
  }

  private async settleDownload(
    id: number,
    state: Exclude<DownloadState, typeof DOWNLOAD_STATE.inProgress>,
    nativeReason?: string,
    snapshot?: DownloadItem,
  ) {
    if (state === DOWNLOAD_STATE.complete) {
      const item = snapshot ?? (await this.findFinalDownload(id))

      this.notifications.complete(id, this.filename, item ?? undefined)

      return
    }

    if (this.cancellation) {
      this.notifications.fail(this.cancellation.reason)

      return
    }

    const reason = nativeReason ?? (await this.findFinalDownload(id))?.error
    const code =
      reason === ERROR_CODE.userCanceled
        ? ERROR_CODE.userCanceled
        : ERROR_CODE.downloadInterrupted

    this.notifications.fail(
      new WebExtensionSaveError(code, { downloadId: id, reason }),
    )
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
