import { assert, describe, expect, it, vi } from 'vitest'
import { FileDownloader } from '../../src/downloader/file'
import type { SaveFilePicker } from '../../src/fs/access'
import { observeResult, resolveAfter } from '../helpers/async'
import {
  createWriter,
  setSaveFilePicker,
  mockSaveFilePicker,
} from '../helpers/fs'

describe('Blob writes', () => {
  it('save should use File System Access API when preferred', async () => {
    const downloader = new FileDownloader()
    const writer = createWriter()
    const showSaveFilePicker = mockSaveFilePicker(writer)

    await new Promise<void>((resolve, reject) => {
      downloader.save(new Blob(['fsa']), 'fsa.txt', {
        preferFileSystemAccess: true,
        disableClick: true,
        onComplete: resolve,
        onError: reject,
      })
    })
    expect(showSaveFilePicker).toHaveBeenCalledTimes(1)
    expect(writer.write).toHaveBeenCalledTimes(1)
    expect(writer.close).toHaveBeenCalledTimes(1)
  })

  it('should abort a File System Access write when it fails', async () => {
    const downloader = new FileDownloader()
    const writer = createWriter()

    writer.write.mockRejectedValue(new Error('disk full'))
    mockSaveFilePicker(writer)

    await expect(
      downloader.saveAsync(new Blob(['content']), 'content.txt', {
        preferFileSystemAccess: true,
      }),
    ).rejects.toThrow('disk full')

    expect(writer.abort).toHaveBeenCalledTimes(1)
  })

  it('should report File System Access cancellation as aborted', async () => {
    const downloader = new FileDownloader()
    const phases: string[] = []

    setSaveFilePicker(
      vi
        .fn<SaveFilePicker>()
        .mockRejectedValue(new DOMException('cancelled', 'AbortError')),
    )

    await expect(
      downloader.saveAsync(new Blob(['content']), 'content.txt', {
        onPhaseChange: phase => phases.push(phase),
        preferFileSystemAccess: true,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(phases).toStrictEqual(['saving', 'aborted'])
  })

  it('should preserve autoBom with File System Access', async () => {
    const downloader = new FileDownloader()
    const writer = createWriter()

    mockSaveFilePicker(writer)

    await new Promise<void>((resolve, reject) => {
      downloader.saveText('hello', 'hello.txt', {
        onComplete: resolve,
        onError: reject,
        preferFileSystemAccess: true,
      })
    })

    const writtenBlob = writer.write.mock.calls[0]?.[0]

    assert(writtenBlob instanceof Blob)

    expect(writtenBlob).toBeInstanceOf(Blob)
    const bytes = new Uint8Array(await writtenBlob.arrayBuffer())

    expect(bytes.slice(0, 3)).toStrictEqual(new Uint8Array([0xef, 0xbb, 0xbf]))
  })

  it('rejects an already-aborted Blob before opening the picker', async () => {
    const controller = new AbortController()
    const picker = mockSaveFilePicker()
    const onError = vi.fn<(error: Error) => void>()
    const onComplete = vi.fn<() => void>()

    controller.abort()

    await expect(
      new FileDownloader().saveAsync(new Blob(['x']), 'x.txt', {
        onComplete,
        onError,
        preferFileSystemAccess: true,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(picker).not.toHaveBeenCalled()
    expect(onComplete).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('cancels a Blob during a pending write', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const writer = createWriter()

    writer.write.mockReturnValue(new Promise(() => {}))
    writer.abort.mockReturnValue(new Promise(() => {}))
    const onComplete = vi.fn<() => void>()
    const onError = vi.fn<(error: Error) => void>()

    mockSaveFilePicker(writer)
    const result = observeResult(
      new FileDownloader().saveAsync(new Blob(['x']), 'x.txt', {
        onComplete,
        onError,
        preferFileSystemAccess: true,
        signal: controller.signal,
      }),
    )

    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    const bounded = Promise.race([result, resolveAfter('pending', 20)])

    await vi.advanceTimersByTimeAsync(20)

    await expect(bounded).resolves.toBe('AbortError')
    expect(writer.abort).toHaveBeenCalledTimes(1)
    expect(onComplete).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect([
      writer.write.mock.calls.length,
      writer.close.mock.calls.length,
    ]).toStrictEqual([1, 0])
  })
})
