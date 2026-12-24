import {
  createAbortError,
  throwIfAborted,
  waitWithSignal,
} from '../shared/abort'
import type {
  DownloadOptions,
  DownloadStreamSource,
  SaveStreamOptions,
} from '../types'

/**
 * Fallback MIME type for streams without a declared content type.
 */
const DEFAULT_BINARY_MIME = 'application/octet-stream'
/**
 * Milliseconds of continuous stream processing before yielding to the browser.
 */
const STREAM_TASK_BUDGET_MS = 8

/**
 * Metadata resolved from a supported stream source.
 *
 * Response headers contribute expected length and MIME type when available.
 */
export interface ResolvedStreamSource {
  /**
   * Expected decoded bytes for progress and buffer checks, or 0 if unknown.
   */
  expectedBytes: number
  /**
   * Effective MIME type for BOM handling and buffered Blob creation.
   */
  mimeType: string
  /**
   * Byte source remaining after extracting any response metadata.
   */
  source: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>
}

/**
 * Reads the response length only when it describes the bytes Fetch exposes.
 *
 * @param response - Fetch response whose exposed headers describe the body.
 * @returns A positive safe byte count, or 0 when the length is unreliable.
 */
function getExpectedBytes(response: Response): number {
  const contentEncoding = response.headers.get('content-encoding')

  // Fetch decodes the body but preserves the encoded Content-Length. CORS can
  // hide Content-Encoding, so its absence does not establish an identity body.
  if (
    (contentEncoding !== null &&
      contentEncoding.trim().toLowerCase() !== 'identity') ||
    (contentEncoding === null && response.type === 'cors')
  ) {
    return 0
  }

  const expectedBytes = Number(response.headers.get('content-length'))

  return Number.isSafeInteger(expectedBytes) && expectedBytes > 0
    ? expectedBytes
    : 0
}

/**
 * Resolves readable content and metadata from any supported stream source.
 *
 * @param source - Stream, response, or asynchronous byte iterable.
 * @param options - Options that can override the detected MIME type.
 * @returns Resolved source metadata, or `null` for a response without a body.
 */
export function resolveStreamSource(
  source: DownloadStreamSource,
  options?: SaveStreamOptions,
): ResolvedStreamSource | null {
  const mimeType = options?.mimeType ?? ''

  // Response constructors differ across windows, including same-origin frames.
  if (!('body' in source && 'headers' in source)) {
    return {
      source,
      expectedBytes: 0,
      mimeType: mimeType || DEFAULT_BINARY_MIME,
    }
  }

  if (!source.body) {
    return null
  }

  return {
    source: source.body,
    expectedBytes: getExpectedBytes(source),
    mimeType:
      mimeType ||
      (source.headers.get('content-type') ?? '') ||
      DEFAULT_BINARY_MIME,
  }
}

/**
 * Adapts an asynchronous byte iterable to a browser `ReadableStream`.
 *
 * @param source - Native readable stream or asynchronous byte iterable.
 * @returns A native readable stream for the source.
 */
export function toReadableStream(
  source: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
): ReadableStream<Uint8Array> {
  if ('getReader' in source && typeof source.getReader === 'function') {
    return source
  }

  const iterator = source[Symbol.asyncIterator]()
  let cancelled = false

  return new ReadableStream<Uint8Array>({
    /**
     * Stops pending pulls from enqueuing data and closes the iterator.
     *
     * @returns A promise that settles with iterator cleanup.
     */
    async cancel() {
      cancelled = true
      await iterator.return?.()
    },
    /**
     * Copies each chunk before the iterator can reuse its buffer.
     *
     * @param controller - Receives bytes, end of stream, or iterator errors.
     * @returns A promise that resolves after handling one iterator result.
     */
    async pull(controller) {
      try {
        const result = await iterator.next()

        // Cancellation may have closed the stream while next() was pending.
        if (cancelled) {
          return
        }

        if (result.done === true) {
          controller.close()
        } else {
          // Iterators may reuse their buffer as soon as the next pull starts.
          controller.enqueue(new Uint8Array(result.value))
        }
      } catch (error) {
        controller.error(error)
      }
    },
  })
}

/**
 * Consumes a byte stream sequentially with cancellation and progress reporting.
 *
 * @param stream - Native byte stream to consume.
 * @param options - Signal and progress callback options.
 * @param expectedBytes - Expected total byte count, or zero when unknown.
 * @param write - Sequential destination invoked for every chunk.
 * @returns A promise that resolves after every chunk is written, or rejects on
 * source, destination, callback, or cancellation errors.
 */
export async function consumeStream(
  stream: ReadableStream<Uint8Array>,
  options: DownloadOptions,
  expectedBytes: number,
  write: (chunk: Uint8Array) => Promise<void> | void,
) {
  const reader = stream.getReader()
  const signal = options.signal
  let loadedBytes = 0
  let taskStartedAt = performance.now()

  /**
   * Requests cancellation without waiting for source cleanup.
   */
  const abortStream = () => {
    // A source's cancel hook can remain pending indefinitely.
    reader.cancel(createAbortError()).catch(() => null)
  }

  signal?.addEventListener('abort', abortStream, { once: true })

  try {
    if (signal?.aborted === true) {
      abortStream()

      throw createAbortError()
    }

    for (;;) {
      // Sequential reads and writes preserve backpressure and bounded memory.
      // oxlint-disable-next-line no-await-in-loop
      const { done, value } = await waitWithSignal(reader.read(), signal)

      // Cancelling a pending read can resolve it with done set to true. Check
      // the signal before treating that result as end of input.
      throwIfAborted(signal)

      if (done) {
        return
      }

      // oxlint-disable-next-line no-await-in-loop
      await waitWithSignal(Promise.resolve(write(value)), signal)

      throwIfAborted(signal)

      loadedBytes += value.byteLength
      options.onProgress?.(loadedBytes, expectedBytes)

      if (performance.now() - taskStartedAt >= STREAM_TASK_BUDGET_MS) {
        // Ready reads and writes only yield microtasks. Periodically allow
        // timers, user cancellation, and rendering to run as browser tasks.
        // oxlint-disable-next-line no-await-in-loop
        await waitWithSignal(
          new Promise<void>(resolve => {
            setTimeout(resolve, 0)
          }),
          signal,
        )
        taskStartedAt = performance.now()
      }
    }
  } catch (error) {
    throwIfAborted(signal)
    reader.cancel(error).catch(() => null)

    throw error
  } finally {
    signal?.removeEventListener('abort', abortStream)
    reader.releaseLock()
  }
}
