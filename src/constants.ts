import type { DownloadOptions } from './types'

/**
 * Default filename used when neither a requested name nor a `File` name exists.
 */
export const DEFAULT_FILENAME = 'download'

/**
 * Default MIME type used when converting canvas content to an image.
 */
export const DEFAULT_IMAGE_TYPE = 'image/png'

/**
 * Default image quality passed to `HTMLCanvasElement.toBlob`.
 */
export const DEFAULT_IMAGE_QUALITY = 0.92

/**
 * Default UTF-8 MIME type used for plain-text downloads.
 */
export const DEFAULT_TEXT_MIME = 'text/plain;charset=utf-8'

/**
 * Default UTF-8 MIME type used for JSON downloads.
 */
export const DEFAULT_JSON_MIME = 'application/json;charset=utf-8'

/**
 * Maximum source bytes buffered by default for a Blob download (256 MiB).
 */
export const DEFAULT_STREAM_MAX_BUFFER_BYTES = 256 * 1024 * 1024

/**
 * Lifecycle phases reported by the `onPhaseChange` callback.
 *
 * @example
 * ```typescript
 * import { DOWNLOAD_PHASE, saveAs } from 'tinysaver'
 *
 * saveAs(new Blob(['hello']), 'hello.txt', {
 *   onPhaseChange(phase) {
 *     if (phase === DOWNLOAD_PHASE.saving) console.log('Saving file')
 *   },
 * })
 * ```
 */
export const DOWNLOAD_PHASE = {
  /**
   * Checks cross-origin access with a HEAD request.
   */
  probing: 'probing',
  /**
   * Starts a remote GET or stream consumption workflow.
   */
  downloading: 'downloading',
  /**
   * Prepares a Blob URL or opens the file picker.
   */
  saving: 'saving',
  /**
   * Follows the same completion rules as the `onComplete` callback.
   */
  completed: 'completed',
  /**
   * Reports a failure other than an `AbortError`.
   */
  error: 'error',
  /**
   * Reports an `AbortError`, including cancellation by timeout.
   */
  aborted: 'aborted',
} as const

/**
 * Download defaults independent of request state and lifecycle callbacks.
 */
export type DefaultDownloadOptions = Required<
  Omit<
    DownloadOptions,
    | 'onStart'
    | 'onComplete'
    | 'onError'
    | 'onProgress'
    | 'signal'
    | 'fetchOptions'
    | 'timeout'
    | 'onPhaseChange'
  >
>

/**
 * Default behavior shared by every {@link FileDownloader} operation.
 *
 * User-provided options are merged over these values for each download.
 */
export const DEFAULT_DOWNLOAD_OPTIONS: DefaultDownloadOptions = {
  /**
   * Preserve the source bytes unless the caller requests a UTF-8 BOM.
   */
  autoBom: false,
  /**
   * Delay in milliseconds before revoking a generated Blob URL after
   * the click is dispatched, skipped, or cancelled.
   */
  revokeTimeout: 40_000,
  /**
   * Delay in milliseconds. Zero keeps direct URL clicks synchronous and
   * schedules generated Blob URL clicks on a timer.
   */
  clickDelay: 0,
  /**
   * Set the anchor's download attribute for named downloads.
   */
  openInNewTab: false,
  /**
   * Dispatch the synthetic click for anchor-based saves.
   */
  disableClick: false,
  /**
   * Allow the CORS probe or GET request for cross-origin URLs.
   */
  navigateDirectly: false,
  /**
   * Probe cross-origin URLs with HEAD before starting a GET request.
   */
  skipHead: false,
  /**
   * Use anchor downloads for Blobs and buffer streams into Blobs.
   */
  preferFileSystemAccess: false,
}
