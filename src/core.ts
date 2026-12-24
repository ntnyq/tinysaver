import { FileDownloader } from './downloader/file'
import type {
  DownloadOptions,
  SaveCanvasOptions,
  SaveJSONOptions,
  SaveTextOptions,
} from './types'

/**
 * Shared downloader instance used by the package convenience functions.
 *
 * Use this instance when direct access to {@link FileDownloader} methods is useful.
 */
export const downloader: FileDownloader = new FileDownloader()

/**
 * Saves a Blob or URL using an API compatible with FileSaver.js `saveAs`.
 *
 * @param blob - Blob object or URL string to save.
 * @param filename - Suggested name for the downloaded file.
 * @param options - Download lifecycle and browser behavior options.
 * @throws If the browser DOM is unavailable or save setup fails.
 *
 * @example
 *
 * ```typescript
 * import { saveAs } from 'tinysaver'
 *
 * const file = new File(['hello'], 'note.txt')
 * saveAs(file) // Uses the file name "note.txt".
 * ```
 */
export function saveAs(
  blob: string | Blob,
  filename?: string,
  options?: DownloadOptions,
) {
  downloader.save(blob, filename, options)
}

/**
 * Saves a Blob or URL and resolves when the download workflow completes.
 *
 * Browser downloads resolve after dispatching the anchor click, without
 * confirming that the file was written to disk. File System Access resolves
 * after all writes and the writer's `close()` fulfill.
 * See {@link DownloadOptions.onComplete} for completion semantics and exceptions.
 *
 * @param blob - Blob object or URL string to save.
 * @param filename - Suggested name for the downloaded file.
 * @param options - Download lifecycle and browser behavior options.
 * @returns A promise that rejects when saving fails or is aborted.
 *
 * @example
 *
 * ```typescript
 * import { saveAsAsync } from 'tinysaver'
 *
 * await saveAsAsync(new Blob(['hello']), 'note.txt')
 * console.log('Download click dispatched')
 * ```
 */
export function saveAsAsync(
  blob: string | Blob,
  filename?: string,
  options?: DownloadOptions,
) {
  return downloader.saveAsync(blob, filename, options)
}

/**
 * Saves text content as a UTF-8 file with automatic BOM handling.
 *
 * @param text - Text content to save.
 * @param filename - Suggested name for the downloaded file.
 * @param options - Text MIME type and download behavior options.
 * @throws If the browser DOM is unavailable or save setup fails.
 *
 * @example
 *
 * ```typescript
 * import { saveText } from 'tinysaver'
 *
 * saveText('Hello', 'note.txt') // Saves UTF-8 text with a BOM.
 * ```
 */
export function saveText(
  text: string,
  filename: string,
  options?: SaveTextOptions,
) {
  downloader.saveText(text, filename, options)
}

/**
 * Serializes and saves JSON-compatible data as a UTF-8 file.
 *
 * @param data - Value passed to `JSON.stringify`.
 * @param filename - Suggested name for the downloaded file.
 * @param options - JSON formatting and download behavior options.
 * @throws If serialization fails or produces no JSON string.
 *
 * @example
 *
 * ```typescript
 * import { saveJSON } from 'tinysaver'
 *
 * saveJSON({ id: 1 }, 'user.json', { space: 2 }) // Indents by two spaces.
 * ```
 */
export function saveJSON(
  data: unknown,
  filename: string,
  options?: SaveJSONOptions,
) {
  downloader.saveJSON(data, filename, options)
}

/**
 * Converts a canvas to an image Blob and saves it as a file.
 *
 * @param canvas - Canvas containing the image to save.
 * @param filename - Suggested name for the downloaded file.
 * @param options - Image conversion and download behavior options.
 * @throws If the canvas throws synchronously during conversion.
 *
 * @example
 *
 * ```typescript
 * import { saveCanvas } from 'tinysaver'
 *
 * const canvas = document.createElement('canvas')
 * canvas.getContext('2d')?.fillRect(0, 0, 20, 20)
 * saveCanvas(canvas, 'square.png') // Exports the drawing as PNG.
 * ```
 */
export function saveCanvas(
  canvas: HTMLCanvasElement,
  filename: string,
  options?: SaveCanvasOptions,
) {
  downloader.saveCanvas(canvas, filename, options)
}
