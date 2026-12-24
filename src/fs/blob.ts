import { DOWNLOAD_PHASE } from '../constants'
import { throwIfAborted, waitWithSignal } from '../shared/abort'
import type { DownloadOptions } from '../types'
import { openFileDestination } from './access'

/**
 * Writes a Blob directly through the File System Access API when preferred.
 *
 * @param blob - Blob content to write.
 * @param name - Suggested filename shown by the browser picker.
 * @param options - Download options controlling API preference and callbacks.
 * @returns A promise that resolves to `false` when the picker is disabled
 * or unavailable, or `true` after closing the writer and notifying observers.
 * It rejects on cancellation, picker, write, close, or callback failure.
 */
export async function saveBlobWithFileSystemAccess(
  blob: Blob,
  name: string,
  options: DownloadOptions,
): Promise<boolean> {
  const destination = openFileDestination(name, options)

  if (!destination) {
    return false
  }

  const writable = await destination

  try {
    throwIfAborted(options.signal)

    await waitWithSignal(writable.write(blob), options.signal)

    throwIfAborted(options.signal)

    // Closing commits the file and cannot reliably be interrupted by abort().
    await writable.close()
  } catch (error) {
    // Cleanup can remain pending, so propagate the write failure immediately.
    writable.abort?.(error).catch(() => null)

    throw error
  }

  options.onPhaseChange?.(DOWNLOAD_PHASE.completed)
  options.onComplete?.()

  return true
}
