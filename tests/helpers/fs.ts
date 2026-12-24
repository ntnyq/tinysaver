import { vi } from 'vitest'
import type { FileSystemWritable, SaveFilePicker } from '../../src/fs/access'

export function createWriter() {
  return {
    abort: vi
      .fn<(reason?: unknown) => Promise<void>>()
      .mockResolvedValue(undefined),
    close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    write: vi.fn<FileSystemWritable['write']>().mockResolvedValue(undefined),
  }
}

export function setSaveFilePicker(picker: SaveFilePicker) {
  Object.defineProperty(window, 'showSaveFilePicker', {
    configurable: true,
    value: picker,
  })
}

export function mockSaveFilePicker(
  writer: FileSystemWritable = createWriter(),
) {
  const picker = vi.fn<SaveFilePicker>().mockResolvedValue({
    createWritable: () => Promise.resolve(writer),
  })

  setSaveFilePicker(picker)

  return picker
}

export function captureChunks(chunks: BlobPart[]) {
  mockSaveFilePicker({
    write(chunk) {
      chunks.push(chunk)

      return Promise.resolve()
    },
    close: async () => {},
  })
}
