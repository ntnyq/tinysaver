import { DEFAULT_DOWNLOAD_OPTIONS, DOWNLOAD_PHASE } from '../constants'
import { FileDownloader } from '../downloader/file'
import { reportDownloadError } from '../downloader/lifecycle'
import { saveStreamWithFileSystemAccess } from '../fs/stream'
import { throwIfAborted, toError, withTimeoutSignal } from '../shared/abort'
import type {
  DownloadOptions,
  DownloadStreamSource,
  SaveStreamOptions,
} from '../types'
import { createBufferedBlob } from './buffer'
import { resolveStreamSource, toReadableStream } from './source'

/**
 * Prevents duplicate start and progress notifications during the Blob save.
 *
 * @param options - Settings used while consuming the stream.
 * @returns A shallow copy without `onStart` and `onProgress`.
 */
function withoutStreamCallbacks(options: DownloadOptions): DownloadOptions {
  const saveOptions = { ...options }

  delete saveOptions.onProgress
  delete saveOptions.onStart

  return saveOptions
}

/**
 * Cancels the active reader and reports failures once.
 *
 * @param cause - Failure to propagate to the caller.
 * @param reader - Reader acquired by this save, if available.
 * @param streamOptions - Observers for the stream workflow.
 * @param delegatedSave - Whether saveAsync already handles error reporting.
 * @returns The normalized failure used to reject the stream save.
 */
function handleStreamFailure(
  cause: unknown,
  reader: ReadableStreamDefaultReader<Uint8Array> | undefined,
  streamOptions: SaveStreamOptions,
  delegatedSave: boolean,
) {
  const typedError = toError(cause)

  reader?.cancel(typedError).catch(() => null)

  if (!delegatedSave) {
    reportDownloadError(typedError, streamOptions)
  }

  return typedError
}

/**
 * Extends the default downloader with stream and response support.
 */
export class StreamDownloader extends FileDownloader {
  /**
   * Consumes a readable source and saves its bytes as a file.
   *
   * Resolves after the File System Access writer closes, or after dispatching
   * the buffered Blob's download click. Browser downloads do not confirm that
   * the file was written to disk.
   * See {@link DownloadOptions.onComplete} for completion semantics and exceptions.
   *
   * @param source - Stream, response, or asynchronous byte iterable to consume.
   * @param filename - Suggested filename for the download.
   * @param options - Stream MIME type and download behavior options.
   * @returns A promise that resolves when the save workflow completes.
   *
   * @example
   *
   * ```typescript
   * import { StreamDownloader } from 'tinysaver/stream'
   *
   * const downloader = new StreamDownloader()
   * const source = new Blob(['hello']).stream()
   * await downloader.saveStream(source, 'note.txt', {
   *   preferFileSystemAccess: true,
   * }) // Writes directly when the picker is available.
   * ```
   */
  public async saveStream(
    source: DownloadStreamSource,
    filename: string,
    options?: SaveStreamOptions,
  ) {
    const mergedOptions: DownloadOptions = {
      ...DEFAULT_DOWNLOAD_OPTIONS,
      ...options,
    }
    const { signal, cleanup } = withTimeoutSignal(mergedOptions)
    const streamOptions: SaveStreamOptions = {
      ...mergedOptions,
      // The same deadline covers reading the stream and saving the Blob.
      timeout: 0,
      ...(signal ? { signal } : {}),
    }
    let delegatedSave = false
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined

    try {
      const resolvedSource = resolveStreamSource(source, options)

      if (!resolvedSource) {
        throw new Error('Response body is not readable')
      }

      streamOptions.mimeType = resolvedSource.mimeType
      // Reserve the source before callbacks or a pending picker can yield
      // control to another consumer of the same stream.
      reader = toReadableStream(resolvedSource.source).getReader()
      streamOptions.onStart?.()
      streamOptions.onPhaseChange?.(DOWNLOAD_PHASE.downloading)

      throwIfAborted(signal)

      const saved = await saveStreamWithFileSystemAccess(
        reader,
        filename,
        streamOptions,
        resolvedSource.expectedBytes,
      )

      if (!saved) {
        const blob = await createBufferedBlob(
          reader,
          resolvedSource,
          streamOptions,
        )

        // The buffered save no longer needs the source, even for delayed clicks.
        reader.releaseLock()
        reader = undefined

        // saveAsync reports failures even if setup throws synchronously.
        delegatedSave = true
        await this.saveAsync(
          blob,
          filename,
          withoutStreamCallbacks(streamOptions),
        )

        return
      }

      streamOptions.onPhaseChange?.(DOWNLOAD_PHASE.completed)
    } catch (error) {
      throw handleStreamFailure(error, reader, streamOptions, delegatedSave)
    } finally {
      reader?.releaseLock()
      cleanup()
    }

    // Completion observer failures reject without reporting a failed save.
    streamOptions.onComplete?.()
  }
}

/**
 * Shared instance used by the stream entry point.
 */
const streamDownloader = new StreamDownloader()

/**
 * Consumes a readable source and saves its bytes as a file.
 *
 * Resolves after the File System Access writer closes, or after dispatching
 * the buffered Blob's download click. Browser downloads do not confirm that
 * the file was written to disk.
 * See {@link DownloadOptions.onComplete} for completion semantics and exceptions.
 *
 * @param source - Stream, response, or asynchronous byte iterable to consume.
 * @param filename - Suggested filename for the download.
 * @param options - Stream MIME type and download behavior options.
 * @returns A promise that resolves when the save workflow completes.
 *
 * @example
 *
 * ```typescript
 * import { saveStream } from 'tinysaver/stream'
 *
 * const response = new Response('id,name', {
 *   headers: { 'Content-Type': 'text/csv;charset=utf-8' },
 * })
 * await saveStream(response, 'users.csv') // Saves the response body.
 * ```
 */
export function saveStream(
  source: DownloadStreamSource,
  filename: string,
  options?: SaveStreamOptions,
) {
  return streamDownloader.saveStream(source, filename, options)
}
