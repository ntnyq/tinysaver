import { throwIfAborted, waitWithSignal } from '../shared/abort'
import { addBom } from '../shared/blob'
import { consumeStream } from '../stream/source'
import type { SaveStreamOptions } from '../types'
import { openFileDestination } from './access'

/**
 * Writes stream chunks directly through the File System Access API when preferred.
 *
 * @param reader - Reader reserved for sequential writes.
 * @param name - Suggested filename shown by the browser picker.
 * @param options - Download options controlling API preference and callbacks.
 * @param expectedBytes - Expected byte count used for progress reporting.
 * @returns A promise that resolves to `false` when the picker is disabled
 * or unavailable, or `true` once the writer closes.
 * It rejects on cancellation or a failure while opening, reading, writing,
 * reporting progress, or closing the destination.
 */
export async function saveStreamWithFileSystemAccess(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  name: string,
  options: SaveStreamOptions,
  expectedBytes: number,
): Promise<boolean> {
  const destination = openFileDestination(name, options)

  if (!destination) {
    return false
  }

  const writable = await destination

  try {
    throwIfAborted(options.signal)

    // An empty Blob lets addBom produce just the prefix before the first read.
    const bom = addBom(new Blob([], { type: options.mimeType ?? '' }), options)

    if (bom.size > 0) {
      await waitWithSignal(writable.write(bom), options.signal)
    }

    await consumeStream(reader, options, expectedBytes, chunk =>
      writable.write(new Uint8Array(chunk)),
    )

    throwIfAborted(options.signal)

    // Closing commits the file and cannot reliably be interrupted by abort().
    await writable.close()
  } catch (error) {
    // Cleanup can remain pending, so propagate the stream failure immediately.
    writable.abort?.(error).catch(() => null)

    throw error
  }

  return true
}
