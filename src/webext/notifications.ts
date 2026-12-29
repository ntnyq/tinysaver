import { createDeferred, isNonEmptyString, isNumber } from '@ntnyq/utils'
import { WEB_EXTENSION_SAVE_STATUS } from './constants'
import type {
  DownloadItem,
  DownloadState,
  WebExtensionCompletedResult,
  WebExtensionSaveOptions,
  WebExtensionSaveResult,
} from './types'

/**
 * Ignore synchronous and asynchronous observer or cleanup failures.
 * @param action - A callback that cannot change the browser's outcome.
 */
export function runSafely(action: () => unknown) {
  try {
    Promise.resolve(action()).catch(() => undefined)
  } catch {
    // The browser may already have committed the file.
  }
}

/**
 * Use only confirmed metadata for the destination and file size.
 * @param downloadId - Native download identifier.
 * @param suggestedFilename - Requested relative path.
 * @param item - Final snapshot when available.
 * @param completedPath - Destination included in the completion event.
 * @returns The confirmed result, even if the final lookup failed.
 */
function createCompletedResult(
  downloadId: number,
  suggestedFilename: string,
  item?: DownloadItem,
  completedPath?: string,
) {
  const result: WebExtensionCompletedResult = {
    status: WEB_EXTENSION_SAVE_STATUS.completed,
    downloadId,
    suggestedFilename,
  }

  const path = isNonEmptyString(item?.filename) ? item.filename : completedPath

  if (isNonEmptyString(path)) {
    result.path = path
    result.filename = path.replace(/^.*[\\/]/u, '')
  }

  if (isNumber(item?.fileSize) && item.fileSize >= 0) {
    result.size = item.fileSize
  }

  return result
}

/**
 * Suppress duplicate native samples while keeping unknown totals at zero.
 * @param onProgress - Optional byte observer.
 * @returns A reporter scoped to one download.
 */
function createProgressReporter(
  onProgress: WebExtensionSaveOptions['onProgress'],
) {
  let lastLoaded: number | undefined
  let lastTotal: number | undefined

  return (item?: DownloadItem) => {
    const loaded = item?.bytesReceived

    if (!onProgress || !isNumber(loaded) || loaded < 0) {
      return
    }

    const total = Math.max(0, item?.totalBytes ?? 0)

    if (lastLoaded !== loaded || lastTotal !== total) {
      lastLoaded = loaded
      lastTotal = total
      runSafely(() => onProgress(loaded, total))
    }
  }
}

/**
 * Keep the creation promise independent of terminal callbacks.
 * @param options - Completion policy and observers for one task.
 * @returns The promise and notification methods for the task.
 */
export function createSaveNotifications(options: WebExtensionSaveOptions) {
  const { promise, resolve, reject } = createDeferred<WebExtensionSaveResult>()
  const reportProgress = createProgressReporter(options.onProgress)
  let lastState: DownloadState | undefined
  let done = false

  return {
    promise,
    reportProgress,
    get isDone() {
      return done
    },
    reportStart(downloadId: number, suggestedFilename: string) {
      if (options.waitForCompletion === false) {
        resolve({
          status: WEB_EXTENSION_SAVE_STATUS.started,
          downloadId,
          suggestedFilename,
        })
      }

      runSafely(() => options.onDownloadStarted?.(downloadId))
    },
    reportState(state: DownloadState, id: number) {
      if (!done && lastState !== state) {
        lastState = state
        runSafely(() => options.onStateChange?.(state, id))
      }
    },
    complete(
      id: number,
      filename: string,
      item?: DownloadItem,
      completedPath?: string,
    ) {
      if (done) {
        return
      }

      done = true
      const result = createCompletedResult(id, filename, item, completedPath)

      reportProgress(item)
      runSafely(() => options.onComplete?.(result))
      resolve(result)
    },
    fail(reason: unknown) {
      if (!done) {
        done = true
        runSafely(() => options.onError?.(reason))
        reject(reason)
      }
    },
  }
}
