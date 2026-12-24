import { DEFAULT_DOWNLOAD_OPTIONS } from '../constants'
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

function withoutStreamCallbacks(options: DownloadOptions): DownloadOptions {
  const saveOptions = { ...options }

  delete saveOptions.onProgress
  delete saveOptions.onStart

  return saveOptions
}

function handleStreamFailure(
  cause: unknown,
  readableStream: ReadableStream<Uint8Array> | undefined,
  streamOptions: SaveStreamOptions,
  delegatedSave: boolean,
) {
  const typedError = toError(cause)

  if (readableStream && !readableStream.locked) {
    readableStream.cancel(typedError).catch(() => null)
  }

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
      timeout: 0,
      ...(signal ? { signal } : {}),
    }
    let delegatedSave = false
    let readableStream: ReadableStream<Uint8Array> | undefined

    try {
      const resolvedSource = resolveStreamSource(source, options)

      if (!resolvedSource) {
        throw new Error('Response body is not readable')
      }

      streamOptions.mimeType = resolvedSource.mimeType
      readableStream = toReadableStream(resolvedSource.source)
      streamOptions.onStart?.()
      streamOptions.onPhaseChange?.('downloading')

      throwIfAborted(signal)

      const saved = await saveStreamWithFileSystemAccess(
        readableStream,
        filename,
        streamOptions,
        resolvedSource.expectedBytes,
      )

      if (!saved) {
        const blob = await createBufferedBlob(
          readableStream,
          resolvedSource,
          streamOptions,
        )

        delegatedSave = true
        await this.saveAsync(
          blob,
          filename,
          withoutStreamCallbacks(streamOptions),
        )

        return
      }

      streamOptions.onPhaseChange?.('completed')
    } catch (error) {
      throw handleStreamFailure(
        error,
        readableStream,
        streamOptions,
        delegatedSave,
      )
    } finally {
      cleanup()
    }

    // Completion observer failures reject without reporting a failed save.
    streamOptions.onComplete?.()
  }
}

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
 */
export function saveStream(
  source: DownloadStreamSource,
  filename: string,
  options?: SaveStreamOptions,
) {
  return streamDownloader.saveStream(source, filename, options)
}
