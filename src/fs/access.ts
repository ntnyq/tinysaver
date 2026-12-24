import { DOWNLOAD_PHASE } from '../constants'
import { throwIfAborted, waitWithSignal } from '../shared/abort'
import type { DownloadOptions } from '../types'

/**
 * File writer operations used by the Blob and stream download transports.
 */
export interface FileSystemWritable {
  /**
   * Discard pending changes after cancellation or a failed write.
   *
   * @param reason - Cancellation reason or write failure.
   * @returns A promise that settles when the writer handles the abort.
   */
  abort?: (reason?: unknown) => Promise<void>
  /**
   * Commit the written data and release the destination.
   *
   * @returns A promise that resolves once the changes are committed.
   */
  close: () => Promise<void>
  /**
   * Write a Blob or stream chunk before accepting the next write.
   *
   * @param data - Content to write at the current file position.
   * @returns A promise that resolves when the write finishes.
   */
  write: (data: Blob | BufferSource | string) => Promise<void>
}

/**
 * Browser picker that opens a destination file for writing.
 *
 * @param options - Suggested filename and accepted file types shown by the picker.
 * @returns A promise for a file handle, or a rejection if selection fails.
 */
export type SaveFilePicker = (options?: {
  /**
   * Initial filename shown in the save dialog.
   */
  suggestedName?: string
  /**
   * File filters mapping MIME types to accepted filename extensions.
   */
  types?: Array<{
    /**
     * Human-readable label for the file filter in the save dialog.
     */
    description?: string
    /**
     * MIME types mapped to accepted extensions, including the leading dot.
     */
    accept: Record<string, string[]>
  }>
}) => Promise<{
  /**
   * Open the selected file for writing.
   *
   * @returns A promise for the writer associated with the selected file.
   */
  createWritable: () => Promise<FileSystemWritable>
}>

/**
 * Window shape used to detect optional file picker support.
 */
type FileSystemAccessWindow = Omit<Window, 'showSaveFilePicker'> & {
  /**
   * Open the browser's save dialog when the API is available.
   */
  showSaveFilePicker?: SaveFilePicker
}

/**
 * Opens the picker while user activation is still available.
 *
 * @param name - Suggested filename shown in the save dialog.
 * @param options - Picker preference, cancellation signal, and phase observer.
 * @returns A writer promise, or `null` if the picker is disabled or missing.
 */
export function openFileDestination(
  name: string,
  options: DownloadOptions,
): Promise<FileSystemWritable> | null {
  const browserWindow = window as FileSystemAccessWindow

  if (
    options.preferFileSystemAccess !== true ||
    typeof browserWindow.showSaveFilePicker !== 'function'
  ) {
    return null
  }

  const picker = browserWindow.showSaveFilePicker.bind(browserWindow)

  options.onPhaseChange?.(DOWNLOAD_PHASE.saving)

  return createFileSystemWritable(picker, name, options.signal)
}

/**
 * Opens a file destination while observing cancellation at each creation step.
 *
 * A writer returned after cancellation is aborted without delaying rejection.
 *
 * @param picker - Browser picker bound to its window.
 * @param name - Suggested filename shown in the picker.
 * @param signal - Cancellation signal for destination creation.
 * @returns The writable destination ready to receive file content.
 */
async function createFileSystemWritable(
  picker: SaveFilePicker,
  name: string,
  signal?: AbortSignal,
): Promise<FileSystemWritable> {
  throwIfAborted(signal)

  const handle = await waitWithSignal(picker({ suggestedName: name }), signal)

  throwIfAborted(signal)

  const pendingWritable = handle.createWritable()

  try {
    const writable = await waitWithSignal(pendingWritable, signal)

    throwIfAborted(signal)

    return writable
  } catch (error) {
    // Cancelling the wait leaves createWritable running. Abort a late writer
    // without delaying the original rejection.
    pendingWritable.then(writable => writable.abort?.(error)).catch(() => null)

    throw error
  }
}
