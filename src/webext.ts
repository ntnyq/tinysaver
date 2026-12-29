import { save } from './webext/task'
import type {
  Result,
  WebExtensionCompletedResult,
  WebExtensionSaveResult,
  BlobUrlOptions,
  WebExtensionSaveOptions,
  WebExtensionSaver,
  WebExtensionSaverOptions,
} from './webext/types'

export {
  WebExtensionSaveError,
  type WebExtensionSaveErrorOptions,
} from './webext/error'
export {
  DOWNLOAD_CONFLICT_ACTION,
  DOWNLOAD_STATE,
  WEB_EXTENSION_SAVE_ERROR_CODE,
  WEB_EXTENSION_SAVE_STATUS,
  type WebExtensionSaveErrorCode,
} from './webext/constants'
export type {
  BlobUrlOptions,
  DownloadConflictAction,
  DownloadState,
  ObjectUrlAdapter,
  WebExtensionCompletedResult,
  WebExtensionDownloadApi,
  WebExtensionSaveOptions,
  WebExtensionSaveResult,
  WebExtensionSaveStatus,
  WebExtensionSaver,
  WebExtensionSaverOptions,
  WebExtensionStartedResult,
} from './webext/types'

/**
 * Snapshot adapters and defaults without accessing extension globals.
 * @param options - Instance defaults overridden only by defined call options.
 * @returns A saver whose methods preserve the default completion policy.
 *
 * @example
 * ```typescript
 * import { createWebExtensionSaver } from 'tinysaver/webext'
 * const saver = createWebExtensionSaver({ waitForCompletion: false })
 * const started = await saver.saveBlob(new Blob(['hello']), 'hello.txt')
 * console.log(started.downloadId)
 * ```
 */
export function createWebExtensionSaver<Wait extends boolean>(
  options: WebExtensionSaverOptions & { waitForCompletion: Wait },
): WebExtensionSaver<Wait>
export function createWebExtensionSaver(
  options?: WebExtensionSaverOptions & { waitForCompletion?: never },
): WebExtensionSaver<true>
export function createWebExtensionSaver(
  options?: WebExtensionSaverOptions,
): WebExtensionSaver
export function createWebExtensionSaver(options?: WebExtensionSaverOptions) {
  const defaults = { ...options }

  // An optional property set to undefined must behave like an omitted key.
  function mergeOptions(overrides?: WebExtensionSaveOptions & BlobUrlOptions) {
    const defined = Object.entries(overrides ?? {}).filter(
      ([, value]) => value !== undefined,
    )

    return {
      ...defaults,
      ...Object.fromEntries(defined),
    }
  }

  return {
    saveBlob(
      blob: Blob,
      filename?: string,
      overrides?: WebExtensionSaveOptions,
    ) {
      return save({ blob }, filename, mergeOptions(overrides))
    },
    saveBlobUrl(
      url: string,
      filename?: string,
      overrides?: WebExtensionSaveOptions & BlobUrlOptions,
    ) {
      return save({ url }, filename, mergeOptions(overrides))
    },
  }
}

/**
 * Save a Blob or File through the extension Downloads API.
 * @param blob - Local bytes owned by the caller.
 * @param filename - Relative path, defaulting to File.name or "download".
 * @param options - Native download settings and observers.
 * @returns A completed result, or a started result if waitForCompletion is false.
 * @throws Rejects with WebExtensionSaveError or the signal's abort reason.
 *
 * @example
 * ```typescript
 * import { saveBlob } from 'tinysaver/webext'
 * const result = await saveBlob(new Blob(['hello']), 'exports/hello.txt')
 * console.log(result.path)
 * ```
 */
export function saveBlob<Wait extends boolean>(
  blob: Blob,
  filename: string | undefined,
  options: WebExtensionSaveOptions & { waitForCompletion: Wait },
): Promise<Result<Wait>>
export function saveBlob(
  blob: Blob,
  filename?: string,
  options?: WebExtensionSaveOptions & { waitForCompletion?: never },
): Promise<WebExtensionCompletedResult>
export function saveBlob(
  blob: Blob,
  filename?: string,
  options?: WebExtensionSaveOptions,
): Promise<WebExtensionSaveResult>
export function saveBlob(
  blob: Blob,
  filename?: string,
  options?: WebExtensionSaveOptions,
): Promise<WebExtensionSaveResult> {
  return save({ blob }, filename, { ...options })
}

/**
 * Save an existing object URL accessible to the extension.
 * @param url - A blob: URL. Set revokeObjectURL to transfer ownership.
 * @param filename - Relative path, defaulting to "download".
 * @param options - Native settings, observers and URL ownership.
 * @returns A completed result, or a started result if waitForCompletion is false.
 * @throws Rejects with WebExtensionSaveError or the signal's abort reason.
 *
 * @example
 * ```typescript
 * import { saveBlobUrl } from 'tinysaver/webext'
 * const url = URL.createObjectURL(new Blob(['hello']))
 * const result = await saveBlobUrl(url, 'hello.txt', {
 *   revokeObjectURL: true,
 * })
 * console.log(result.filename)
 * ```
 */
export function saveBlobUrl<Wait extends boolean>(
  url: string,
  filename: string | undefined,
  options: WebExtensionSaveOptions &
    BlobUrlOptions & { waitForCompletion: Wait },
): Promise<Result<Wait>>
export function saveBlobUrl(
  url: string,
  filename?: string,
  options?: WebExtensionSaveOptions &
    BlobUrlOptions & { waitForCompletion?: never },
): Promise<WebExtensionCompletedResult>
export function saveBlobUrl(
  url: string,
  filename?: string,
  options?: WebExtensionSaveOptions & BlobUrlOptions,
): Promise<WebExtensionSaveResult>
export function saveBlobUrl(
  url: string,
  filename?: string,
  options?: WebExtensionSaveOptions & BlobUrlOptions,
): Promise<WebExtensionSaveResult> {
  return save({ url }, filename, { ...options })
}
