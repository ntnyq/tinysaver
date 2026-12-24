import { describe, expect, it, vi } from 'vitest'
import type { FileSystemWritable, SaveFilePicker } from '../../src/fs/access'
import { StreamDownloader } from '../../src/stream'
import { observeResult, resolveAfter } from '../helpers/async'
import { createWriter, setSaveFilePicker } from '../helpers/fs'

describe('destination creation', () => {
  it.each([
    { stage: 'picker', pickerDelay: 50, writerDelay: 0, writerCount: 0 },
    { stage: 'writable', pickerDelay: 0, writerDelay: 50, writerCount: 1 },
  ])(
    'times out a stream while waiting for the $stage and cleans up late results',
    async ({ pickerDelay, writerDelay, writerCount }) => {
      vi.useFakeTimers()
      const writer = createWriter()
      const createWritable = vi.fn<() => Promise<FileSystemWritable>>(() =>
        resolveAfter(writer, writerDelay),
      )
      const picker = vi.fn<SaveFilePicker>(() =>
        resolveAfter({ createWritable }, pickerDelay),
      )

      setSaveFilePicker(picker)
      const cancel = vi.fn<(reason?: unknown) => void>()
      const onError = vi.fn<(error: Error) => void>()
      const onComplete = vi.fn<() => void>()
      const stream = new ReadableStream<Uint8Array>({ cancel })
      const result = observeResult(
        new StreamDownloader().saveStream(stream, 'x.bin', {
          onComplete,
          onError,
          preferFileSystemAccess: true,
          timeout: 5,
        }),
      )
      const bounded = Promise.race([result, resolveAfter('pending', 20)])

      await vi.advanceTimersByTimeAsync(20)

      await expect(bounded).resolves.toBe('AbortError')
      expect(cancel).toHaveBeenCalledTimes(1)
      expect([
        onError.mock.calls.length,
        onComplete.mock.calls.length,
      ]).toStrictEqual([1, 0])
      await vi.advanceTimersByTimeAsync(100)
      expect([
        writer.write.mock.calls.length,
        writer.close.mock.calls.length,
      ]).toStrictEqual([0, 0])
      expect([
        createWritable.mock.calls.length,
        writer.abort.mock.calls.length,
      ]).toStrictEqual([writerCount, writerCount])
    },
  )

  it.each([
    [
      'picker',
      (error: Error) => vi.fn<SaveFilePicker>().mockRejectedValue(error),
    ],
    [
      'writable',
      (error: Error) =>
        vi.fn<SaveFilePicker>().mockResolvedValue({
          createWritable: vi
            .fn<() => Promise<FileSystemWritable>>()
            .mockRejectedValue(error),
        }),
    ],
  ] as const)(
    'should cancel the source when %s creation fails',
    async (_stage, createPicker) => {
      const error = new Error('cancelled')

      error.name = 'AbortError'
      const cancel = vi.fn<(reason?: unknown) => void>()
      const stream = new ReadableStream<Uint8Array>({ cancel })

      setSaveFilePicker(createPicker(error))

      await expect(
        new StreamDownloader().saveStream(stream, 'stream.bin', {
          preferFileSystemAccess: true,
        }),
      ).rejects.toBe(error)

      expect(cancel).toHaveBeenCalledExactlyOnceWith(error)
      expect(stream.locked).toBe(false)
    },
  )
})
