import { isString } from '@ntnyq/utils'
import {
  DEFAULT_DOWNLOAD_OPTIONS,
  DEFAULT_IMAGE_QUALITY,
  DEFAULT_IMAGE_TYPE,
  DEFAULT_JSON_MIME,
  DEFAULT_TEXT_MIME,
} from '../constants'
import { saveBlobWithFileSystemAccess } from '../fs/blob'
import { toError } from '../shared/abort'
import { addBom, resolveFilename } from '../shared/blob'
import type {
  DownloadOptions,
  SaveCanvasOptions,
  SaveJSONOptions,
  SaveTextOptions,
} from '../types'
import { saveWithDownloadAttribute } from './dom'
import { reportDownloadError } from './lifecycle'
import {
  checkCors as checkRemoteCors,
  downloadRemoteUrl,
  downloadWithProgress as downloadRemoteWithProgress,
} from './remote'

/**
 * Coordinates browser download transports behind a reusable object-oriented API.
 *
 * Prefer the package-level convenience functions unless a dedicated instance is
 * useful for dependency injection, spying, or lifecycle isolation.
 */
export class FileDownloader {
  /**
   * Baseline options merged with per-call overrides.
   */
  private readonly defaultOptions = DEFAULT_DOWNLOAD_OPTIONS

  /**
   * Uses an anchor because the GET may outlast user activation.
   *
   * @param url - Remote URL to fetch by GET.
   * @param name - Suggested filename for the response Blob.
   * @param options - Request settings and download callbacks.
   * @returns A promise that settles after transfer and saving, or rejects
   * on failure or cancellation.
   */
  private downloadWithProgress(
    url: string,
    name: string,
    options: DownloadOptions,
  ) {
    return downloadRemoteWithProgress(url, name, options, (blob, blobName) =>
      this.saveBlob(
        blob,
        blobName,
        { ...options, preferFileSystemAccess: false },
        false,
      ),
    )
  }

  /**
   * Connects the CORS probe and progress-aware GET to the remote URL workflow.
   *
   * @param url - Cross-origin URL to save.
   * @param name - Suggested filename if the response can be read.
   * @param options - Request, navigation, and lifecycle settings.
   * @returns A promise that resolves after the save or navigation attempt
   * and rejects after reporting a failure.
   */
  private handleRemoteUrl(url: string, name: string, options: DownloadOptions) {
    return downloadRemoteUrl(url, name, options, {
      checkCors: checkRemoteCors,
      downloadWithProgress: this.downloadWithProgress.bind(this),
    })
  }

  /**
   * Selects a save path for local content, URLs, and completed transfers.
   *
   * @param blob - Source URL or file content.
   * @param name - Requested filename, or an empty string for automatic naming.
   * @param options - Merged download settings.
   * @param emitStart - False when the remote transfer already emitted onStart.
   * @returns The pending save, or `undefined` for synchronous completion.
   */
  private saveBlob(
    blob: string | Blob,
    name: string,
    options: DownloadOptions,
    emitStart = true,
  ): Promise<void> | void {
    const finalName = resolveFilename(blob, name)

    if (emitStart) {
      options.onStart?.()
    }

    const normalizedBlob = isString(blob) ? blob : addBom(blob, options)

    /**
     * Uses the anchor path when the file picker is unavailable or disabled.
     *
     * @returns The pending save, or `undefined` for synchronous completion.
     */
    const saveWithAnchor = () =>
      saveWithDownloadAttribute(
        normalizedBlob,
        finalName,
        options,
        (url, filename, remoteOptions) =>
          this.handleRemoteUrl(url, filename, remoteOptions),
      )

    // Fall back when the picker is unavailable. Cancellation ends the save.
    if (!isString(normalizedBlob) && options.preferFileSystemAccess === true) {
      return saveBlobWithFileSystemAccess(
        normalizedBlob,
        finalName,
        options,
      ).then(saved => (saved ? undefined : saveWithAnchor()))
    }

    return saveWithAnchor()
  }

  /**
   * Saves a Blob or URL through the best available browser download transport.
   * @throws An error before starting if the browser DOM is unavailable.
   *
   * @param blob - Blob object or URL string to save.
   * @param name - Suggested filename for the download.
   * @param options - Download lifecycle and browser behavior options.
   *
   * @example
   *
   * ```typescript
   * import { FileDownloader } from 'tinysaver'
   *
   * const downloader = new FileDownloader()
   * const file = new File(['hello'], 'note.txt')
   * downloader.save(file) // Uses the file name "note.txt".
   * ```
   */
  public save(
    blob: string | Blob,
    name?: string,
    options: DownloadOptions = {},
  ) {
    const mergedOptions = { ...this.defaultOptions, ...options }
    /**
     * Reports a failure using the merged lifecycle callbacks.
     *
     * @param error - Failure caught during the save.
     * @returns The normalized error for synchronous rethrow.
     */
    const reportError = (error: unknown) =>
      reportDownloadError(error, mergedOptions)

    try {
      if (typeof window === 'undefined' || typeof document === 'undefined') {
        throw new Error('tinysaver requires a browser window and document')
      }

      // The callback API reports async failures through onError. Setup failures
      // also propagate to the caller synchronously.
      this.saveBlob(blob, name ?? '', mergedOptions)?.catch(reportError)
    } catch (error) {
      throw reportError(error)
    }
  }

  /**
   * Saves text content as a UTF-8 file with automatic BOM handling.
   *
   * @param text - Text content to save.
   * @param filename - Suggested filename for the download.
   * @param options - Text MIME type and download behavior options.
   * @throws If the browser DOM is unavailable or save setup fails.
   *
   * @example
   *
   * ```typescript
   * import { FileDownloader } from 'tinysaver'
   *
   * const downloader = new FileDownloader()
   * downloader.saveText('id,name', 'users.csv', {
   *   mimeType: 'text/csv;charset=utf-8',
   * }) // Saves a CSV file with a UTF-8 BOM.
   * ```
   */
  public saveText(text: string, filename: string, options?: SaveTextOptions) {
    const mimeType = (options?.mimeType ?? '') || DEFAULT_TEXT_MIME
    const blob = new Blob([text], { type: mimeType })

    this.save(blob, filename, { ...options, autoBom: true })
  }

  /**
   * Serializes and saves JSON-compatible data as a UTF-8 file.
   *
   * @param data - Value passed to `JSON.stringify`.
   * @param filename - Suggested filename for the download.
   * @param options - JSON formatting and download behavior options.
   * @throws If serialization fails or produces no JSON string.
   *
   * @example
   *
   * ```typescript
   * import { FileDownloader } from 'tinysaver'
   *
   * const downloader = new FileDownloader()
   * downloader.saveJSON({ id: 1 }, 'user.json') // Saves compact JSON.
   * ```
   */
  public saveJSON(data: unknown, filename: string, options?: SaveJSONOptions) {
    let text: string

    try {
      const serializedData = JSON.stringify(data, null, options?.space)

      // JSON.stringify(undefined) returns undefined without throwing.
      if (typeof serializedData !== 'string') {
        throw new TypeError('Failed to serialize data as JSON')
      }

      text = serializedData
    } catch (error) {
      throw reportDownloadError(error, options ?? {})
    }

    const blob = new Blob([text], { type: DEFAULT_JSON_MIME })

    this.save(blob, filename, { ...options, autoBom: true })
  }

  /**
   * Converts a canvas to an image Blob and saves it as a file.
   *
   * @param canvas - Canvas containing the image to save.
   * @param filename - Suggested filename for the download.
   * @param options - Image conversion and download behavior options.
   * @throws If the canvas throws synchronously during conversion.
   *
   * @example
   *
   * ```typescript
   * import { FileDownloader } from 'tinysaver'
   *
   * const downloader = new FileDownloader()
   * const canvas = document.createElement('canvas')
   * downloader.saveCanvas(canvas, 'image.jpg', {
   *   type: 'image/jpeg',
   *   quality: 0.8,
   * }) // Exports a JPEG image.
   * ```
   */
  public saveCanvas(
    canvas: HTMLCanvasElement,
    filename: string,
    options?: SaveCanvasOptions,
  ) {
    const conversion = { finished: false }

    try {
      canvas.toBlob(
        blob => {
          conversion.finished = true

          if (blob) {
            try {
              this.save(blob, filename, options)
            } catch {
              // save already reported the failure; do not escape this async task.
            }
          } else {
            reportDownloadError(
              new Error('Failed to convert canvas to blob'),
              options ?? {},
            )
          }
        },
        (options?.type ?? '') || DEFAULT_IMAGE_TYPE,
        options?.quality ?? DEFAULT_IMAGE_QUALITY,
      )
    } catch (error) {
      // The callback handles its own conversion and save failures.
      if (!conversion.finished) {
        reportDownloadError(error, options ?? {})
      }

      throw error
    }
  }

  /**
   * Saves a Blob or URL and resolves after its download workflow completes.
   *
   * Browser downloads resolve after dispatching the anchor click, without
   * confirming that the file was written to disk. File System Access resolves
   * after all writes and the writer's `close()` fulfill.
   * See {@link DownloadOptions.onComplete} for completion semantics and exceptions.
   *
   * @param blob - Blob object or URL string to save.
   * @param name - Suggested filename for the download.
   * @param options - Download lifecycle and browser behavior options.
   * @returns A promise that rejects when saving fails or is aborted.
   *
   * @example
   *
   * ```typescript
   * import { FileDownloader } from 'tinysaver'
   *
   * const downloader = new FileDownloader()
   * await downloader.saveAsync(new Blob(['hello']), 'note.txt')
   * console.log('Download click dispatched')
   * ```
   */
  public saveAsync(
    blob: string | Blob,
    name?: string,
    options: DownloadOptions = {},
  ) {
    return new Promise<void>((resolve, reject) => {
      let settled = false
      /**
       * Rejects a pending save and preserves the first outcome.
       *
       * @param error - Failure to normalize before rejection.
       */
      const rejectOnce = (error: unknown) => {
        if (!settled) {
          settled = true
          reject(toError(error))
        }
      }
      /**
       * Resolves the save only if the completion callback succeeded.
       */
      const resolveOnce = () => {
        if (!settled) {
          settled = true
          resolve()
        }
      }
      /**
       * Rejects a pending save if a terminal callback throws.
       *
       * @param callback - Completion or error observer to invoke.
       */
      const invokeCallback = (callback: () => void) => {
        try {
          callback()
        } catch (error) {
          rejectOnce(error)
        }
      }
      const wrappedOptions: DownloadOptions = {
        ...options,
        // Nonterminal callback errors must propagate to the active transport.
        /**
         * Runs the completion observer before resolving the save.
         */
        onComplete() {
          invokeCallback(() => options.onComplete?.())
          resolveOnce()
        },
        /**
         * Preserves the original rejection if the error observer throws.
         *
         * @param error - Failure reported by the active transport.
         */
        onError(error) {
          rejectOnce(error)
          invokeCallback(() => options.onError?.(error))
        },
      }

      try {
        this.save(blob, name, wrappedOptions)
      } catch (error) {
        rejectOnce(error)
      }
    })
  }
}
