import { DEFAULT_STREAM_MAX_BUFFER_BYTES } from '../constants'
import type { SaveStreamOptions } from '../types'
import { consumeStream, type ResolvedStreamSource } from './source'

/**
 * Maximum size of each block used to combine small chunks (64 KiB).
 */
const STREAM_BUFFER_BLOCK_BYTES = 64 * 1024

/**
 * Tracks the current block while combining stream chunks into a Blob.
 */
interface StreamBuffer {
  /**
   * Partially filled block, or `null` until the next allocation.
   */
  block: Uint8Array<ArrayBuffer> | null
  /**
   * Number of bytes written to the current block, reset when it fills.
   */
  offset: number
}

/**
 * Creates the same size error for oversized headers and observed byte counts.
 *
 * @param maxBufferBytes - Configured upper bound in bytes.
 * @returns A RangeError identifying the exceeded limit.
 */
function createBufferLimitError(maxBufferBytes: number): RangeError {
  return new RangeError(
    `Stream exceeds maximum buffered size of ${maxBufferBytes} bytes`,
  )
}

/**
 * Buffers a stream for browsers or callers using the anchor download path.
 *
 * @param readableStream - Byte stream to consume.
 * @param resolvedSource - MIME type and expected size from the source.
 * @param downloadOptions - Buffer limit, cancellation, and progress settings.
 * @returns A Blob containing the bytes read from the stream.
 * @throws A TypeError for an invalid limit or a RangeError if it is exceeded.
 */
export async function createBufferedBlob(
  readableStream: ReadableStream<Uint8Array>,
  resolvedSource: ResolvedStreamSource,
  downloadOptions: SaveStreamOptions,
): Promise<Blob> {
  const maxBufferBytes =
    downloadOptions.maxBufferBytes ?? DEFAULT_STREAM_MAX_BUFFER_BYTES

  if (!Number.isSafeInteger(maxBufferBytes) || maxBufferBytes <= 0) {
    throw new TypeError('maxBufferBytes must be a positive safe integer')
  }

  if (resolvedSource.expectedBytes > maxBufferBytes) {
    const error = createBufferLimitError(maxBufferBytes)

    readableStream.cancel(error).catch(() => null)

    throw error
  }

  const chunks: BlobPart[] = []
  let bufferedBytes = 0
  const buffer: StreamBuffer = {
    block: null,
    offset: 0,
  }

  await consumeStream(
    readableStream,
    downloadOptions,
    resolvedSource.expectedBytes,
    chunk => {
      // The declared length may be missing or smaller than the actual body.
      if (bufferedBytes + chunk.byteLength > maxBufferBytes) {
        throw createBufferLimitError(maxBufferBytes)
      }

      // Coalesce small chunks so retained objects are bounded by byte capacity.
      let chunkOffset = 0

      while (chunkOffset < chunk.byteLength) {
        // Cap the last allocation at the remaining byte budget, even for limits
        // smaller than one block.
        buffer.block ??= new Uint8Array(
          Math.min(STREAM_BUFFER_BLOCK_BYTES, maxBufferBytes - bufferedBytes),
        )
        const block = buffer.block
        const copyBytes = Math.min(
          block.byteLength - buffer.offset,
          chunk.byteLength - chunkOffset,
        )

        block.set(
          chunk.subarray(chunkOffset, chunkOffset + copyBytes),
          buffer.offset,
        )
        bufferedBytes += copyBytes
        chunkOffset += copyBytes
        buffer.offset += copyBytes

        if (buffer.offset === block.byteLength) {
          chunks.push(block)
          buffer.block = null
          buffer.offset = 0
        }
      }
    },
  )

  if (buffer.block) {
    // Exclude unused capacity so the final block adds no trailing zero bytes.
    chunks.push(buffer.block.subarray(0, buffer.offset))
  }

  return new Blob(chunks, { type: resolvedSource.mimeType })
}
