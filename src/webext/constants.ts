import type { ValueOf } from '@ntnyq/utils'

/**
 * Milliseconds between native progress samples or initial snapshot retries.
 */
export const PROGRESS_INTERVAL = 500

/**
 * Maximum wait in milliseconds for optional metadata after a terminal event.
 */
export const FINAL_LOOKUP_TIMEOUT = 1000

/**
 * Maximum time in milliseconds to let native completion win an abort race.
 */
export const CANCELLATION_TIMEOUT = 1000

/**
 * Largest delay in milliseconds supported by signed 32-bit browser timers.
 */
export const MAX_TIMEOUT = 2_147_483_647

/**
 * Browser policies for resolving a destination filename conflict.
 *
 * @example
 * ```typescript
 * import { DOWNLOAD_CONFLICT_ACTION, saveBlob } from 'tinysaver/webext'
 * await saveBlob(new Blob(['hello']), 'hello.txt', {
 *   conflictAction: DOWNLOAD_CONFLICT_ACTION.uniquify,
 * })
 * ```
 */
export const DOWNLOAD_CONFLICT_ACTION = {
  /**
   * Choose a unique filename without replacing the existing file.
   */
  uniquify: 'uniquify',
  /**
   * Replace the existing file.
   */
  overwrite: 'overwrite',
  /**
   * Ask the user how to handle the conflict when supported.
   */
  prompt: 'prompt',
} as const

/**
 * Native states reported by the extension Downloads API.
 *
 * @example
 * ```typescript
 * import { DOWNLOAD_STATE, saveBlob } from 'tinysaver/webext'
 * await saveBlob(new Blob(['hello']), 'hello.txt', {
 *   onStateChange(state, id) {
 *     if (state === DOWNLOAD_STATE.complete) console.log(id)
 *   },
 * })
 * ```
 */
export const DOWNLOAD_STATE = {
  /**
   * The browser is processing the download.
   */
  inProgress: 'in_progress',
  /**
   * The browser confirmed the download completed.
   */
  complete: 'complete',
  /**
   * The download stopped before completion, including cancellation.
   */
  interrupted: 'interrupted',
} as const

/**
 * Indicates when a save promise resolved.
 *
 * @example
 * ```typescript
 * import { saveBlob, WEB_EXTENSION_SAVE_STATUS } from 'tinysaver/webext'
 * const result = await saveBlob(new Blob(['hello']), 'hello.txt')
 * console.log(result.status === WEB_EXTENSION_SAVE_STATUS.completed) // true
 * ```
 */
export const WEB_EXTENSION_SAVE_STATUS = {
  /**
   * The browser assigned an ID and the caller requested an early result.
   */
  started: 'started',
  /**
   * The browser confirmed completion of the native download.
   */
  completed: 'completed',
} as const

/**
 * Origin of a cancellation request, independent of the caller's abort reason.
 */
export const CANCELLATION_SOURCE = {
  /**
   * The caller aborted the signal.
   */
  abort: 'abort',
  /**
   * The configured deadline expired.
   */
  timeout: 'timeout',
} as const

/**
 * Determines whether to report cancellation before the browser confirms it.
 */
export type CancellationSource = ValueOf<typeof CANCELLATION_SOURCE>

/**
 * Exact rejection messages used only when the browser supplies no code.
 */
export const NATIVE_ERROR_MESSAGE = {
  /**
   * Firefox reports dismissal of the Save As dialog.
   */
  userCanceled: 'Download canceled by the user',
  /**
   * Access to the requested operation was denied.
   */
  permissionDenied: 'Permission denied',
  /**
   * The extension lacks the downloads permission.
   */
  missingDownloadsPermission: 'Missing downloads permission',
} as const

/**
 * Stable error codes for extension saves. Signal aborts retain their reason.
 *
 * @example
 * ```typescript
 * import { WEB_EXTENSION_SAVE_ERROR_CODE } from 'tinysaver/webext'
 * console.log(WEB_EXTENSION_SAVE_ERROR_CODE.userCanceled) // 'USER_CANCELED'
 * ```
 */
export const WEB_EXTENSION_SAVE_ERROR_CODE = {
  /**
   * The extension context does not expose the required Downloads API.
   */
  unsupported: 'UNSUPPORTED',
  /**
   * The source or timeout is invalid.
   */
  invalidArgument: 'INVALID_ARGUMENT',
  /**
   * The suggested filename is not a valid relative path.
   */
  invalidFilename: 'INVALID_FILENAME',
  /**
   * The supplied URL is not a Blob URL.
   */
  invalidBlobUrl: 'INVALID_BLOB_URL',
  /**
   * The current context or adapter cannot manage object URLs.
   */
  objectUrlUnavailable: 'OBJECT_URL_UNAVAILABLE',
  /**
   * The browser explicitly denied download access.
   */
  permissionDenied: 'PERMISSION_DENIED',
  /**
   * The browser reported cancellation by the user.
   */
  userCanceled: 'USER_CANCELED',
  /**
   * The browser could not start the download.
   */
  downloadFailed: 'DOWNLOAD_FAILED',
  /**
   * A native download stopped before completion.
   */
  downloadInterrupted: 'DOWNLOAD_INTERRUPTED',
  /**
   * The download record was removed before completion.
   */
  downloadErased: 'DOWNLOAD_ERASED',
  /**
   * The configured time limit expired.
   */
  timeout: 'TIMEOUT',
} as const

/**
 * Union of the public extension save error code values.
 */
export type WebExtensionSaveErrorCode = ValueOf<
  typeof WEB_EXTENSION_SAVE_ERROR_CODE
>
