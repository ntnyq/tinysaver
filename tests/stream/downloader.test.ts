import { assert, describe, expect, it, vi } from 'vitest'
import { StreamDownloader } from '../../src/stream'
import type { DownloadPhase } from '../../src/types'
import { mockSaveFilePicker } from '../helpers/fs'
import { createStream } from '../helpers/stream'

describe('StreamDownloader', () => {
  it('saveStream should save readable stream content', async () => {
    const downloader = new StreamDownloader()
    const saveSpy = vi
      .spyOn(downloader, 'saveAsync')
      .mockResolvedValue(undefined)
    const stream = createStream([new TextEncoder().encode('hello')])

    await downloader.saveStream(stream, 'stream.txt', {
      mimeType: 'text/plain',
    })
    expect(saveSpy).toHaveBeenCalledTimes(1)
    const call = saveSpy.mock.calls[0]

    assert(call)
    const [blob, filename] = call

    assert(blob instanceof Blob)

    expect(filename).toBe('stream.txt')
    expect(blob.type).toBe('text/plain')
  })

  it('releases the buffered source before the completion callback', async () => {
    const stream = createStream()
    const onComplete = vi.fn<() => boolean>(() => stream.locked)

    await new StreamDownloader().saveStream(stream, 'file.bin', {
      disableClick: true,
      onComplete,
    })
    expect(onComplete).toHaveReturnedWith(false)
  })

  it('should emit one lifecycle and report response content length', async () => {
    const downloader = new StreamDownloader()
    const onStart = vi.fn<() => void>()
    const onComplete = vi.fn<() => void>()
    const onProgress = vi.fn<(loaded: number, total: number) => void>()
    const phases: string[] = []
    const response = new Response(
      createStream([new Uint8Array([1, 2]), new Uint8Array([3, 4])]),
      { headers: { 'content-length': '4' } },
    )

    await downloader.saveStream(response, 'stream.bin', {
      disableClick: true,
      onComplete,
      onProgress,
      onStart,
      onPhaseChange: phase => phases.push(phase),
    })

    expect(onStart).toHaveBeenCalledTimes(1)
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onProgress.mock.calls).toStrictEqual([
      [2, 4],
      [4, 4],
    ])
    expect(phases).toStrictEqual(['downloading', 'saving', 'completed'])
  })

  it('should report stream read errors through lifecycle callbacks', async () => {
    const downloader = new StreamDownloader()
    const onError = vi.fn<(error: Error) => void>()
    const phases: string[] = []
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('stream failed'))
      },
    })

    await expect(
      downloader.saveStream(stream, 'stream.bin', {
        onError,
        onPhaseChange: phase => phases.push(phase),
      }),
    ).rejects.toThrow('stream failed')

    expect(onError).toHaveBeenCalledTimes(1)
    expect(phases).toStrictEqual(['downloading', 'error'])
  })

  it.each([false, true])(
    'should preserve the completed phase when onComplete throws with picker=%s',
    async preferFileSystemAccess => {
      const error = new Error('Completion observer failed')
      const onError = vi.fn<(error: Error) => void>()
      const onComplete = vi.fn<() => void>(() => {
        throw error
      })
      const phases: string[] = []

      mockSaveFilePicker()

      await expect(
        new StreamDownloader().saveStream(createStream(), 'stream.bin', {
          disableClick: true,
          preferFileSystemAccess,
          onComplete,
          onError,
          onPhaseChange: phase => phases.push(phase),
        }),
      ).rejects.toBe(error)

      expect(onComplete).toHaveBeenCalledTimes(1)
      expect(onError).not.toHaveBeenCalled()
      expect(phases).toStrictEqual(['downloading', 'saving', 'completed'])
    },
  )

  it.each([false, true])(
    'should report a failing completed phase observer with picker=%s',
    async preferFileSystemAccess => {
      const error = new Error('Phase observer failed')
      const onError = vi.fn<(error: Error) => void>()
      const onComplete = vi.fn<() => void>()
      const onPhaseChange = vi
        .fn<(phase: string) => void>()
        .mockImplementationOnce(() => {})
        .mockImplementationOnce(() => {})
        .mockImplementationOnce(() => {
          throw error
        })

      mockSaveFilePicker()

      await expect(
        new StreamDownloader().saveStream(createStream(), 'stream.bin', {
          disableClick: true,
          preferFileSystemAccess,
          onComplete,
          onError,
          onPhaseChange,
        }),
      ).rejects.toBe(error)

      expect(onComplete).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalledExactlyOnceWith(error)
      expect(onPhaseChange.mock.calls.map(([phase]) => phase)).toStrictEqual([
        'downloading',
        'saving',
        'completed',
        'error',
      ])
    },
  )

  it.each(['onStart', 'onPhaseChange'] as const)(
    'should cancel the source and report a failing initial %s callback',
    async stage => {
      const error = new Error(`${stage} failed`)
      const cancel = vi.fn<() => Promise<void>>(
        () => new Promise<void>(() => {}),
      )
      const source = new ReadableStream<Uint8Array>({ cancel })
      const onError = vi.fn<(error: Error) => void>()
      const onComplete = vi.fn<() => void>()
      const callbacks = {
        onStart: vi.fn<() => void>(),
        onPhaseChange: vi.fn<(phase: DownloadPhase) => void>(),
        [stage]: vi.fn<() => void>(() => {
          throw error
        }),
      }

      await expect(
        new StreamDownloader().saveStream(source, 'failed.bin', {
          onComplete,
          onError,
          ...callbacks,
        }),
      ).rejects.toBe(error)

      expect(cancel).toHaveBeenCalledExactlyOnceWith(error)
      expect(onError).toHaveBeenCalledExactlyOnceWith(error)
      expect(callbacks.onPhaseChange).toHaveBeenLastCalledWith('error')
      expect([onComplete.mock.calls.length, source.locked]).toStrictEqual([
        0,
        false,
      ])
    },
  )

  it('should report the error phase for a response without a body', async () => {
    const onError = vi.fn<(error: Error) => void>()
    const onPhaseChange = vi.fn<(phase: DownloadPhase) => void>()

    await expect(
      new StreamDownloader().saveStream(new Response(null), 'empty.bin', {
        onError,
        onPhaseChange,
      }),
    ).rejects.toThrow('Response body is not readable')

    expect(onError).toHaveBeenCalledTimes(1)
    expect(onPhaseChange).toHaveBeenCalledExactlyOnceWith('error')
  })
})
