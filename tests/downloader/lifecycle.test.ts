import { describe, expect, it, vi } from 'vitest'
import { FileDownloader } from '../../src/downloader/file'
import type { DownloadPhase } from '../../src/types'
import { createWriter, mockSaveFilePicker } from '../helpers/fs'
import { createCorsResponse, createRequest } from '../helpers/xhr'

describe('save lifecycle', () => {
  it('reports errors even when the thrown value cannot be stringified', async () => {
    const onError = vi.fn<(error: Error) => void>()

    await expect(
      new FileDownloader().saveAsync(new Blob(), 'a.txt', {
        onStart() {
          throw Object.create(null)
        },
        onError,
      }),
    ).rejects.toBeInstanceOf(Error)
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(Error))
  })

  it('reports cancellation after canvas conversion without escaping the callback', async () => {
    const canvas = document.createElement('canvas')
    const controller = new AbortController()
    const onError = vi.fn<(error: Error) => void>()
    const onPhaseChange = vi.fn<(phase: DownloadPhase) => void>()
    const onComplete = vi.fn<() => void>()
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
    let finishConversion: BlobCallback | undefined

    vi.spyOn(canvas, 'toBlob').mockImplementation(callback => {
      finishConversion = callback
    })

    new FileDownloader().saveCanvas(canvas, 'canvas.png', {
      disableClick: true,
      onComplete,
      onError,
      onPhaseChange,
      signal: controller.signal,
    })
    controller.abort()

    await expect(
      Promise.resolve().then(() => finishConversion?.(new Blob(['image']))),
    ).resolves.toBeUndefined()

    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'AbortError' }),
    )
    expect(onPhaseChange).toHaveBeenCalledExactlyOnceWith('aborted')
    expect(onComplete).not.toHaveBeenCalled()
    expect(createObjectURL).not.toHaveBeenCalled()
  })

  it.each(['onStart', 'onPhaseChange'] as const)(
    'reports %s failures after canvas conversion without escaping the callback',
    async stage => {
      const canvas = document.createElement('canvas')
      const error = new Error(`${stage} failed`)
      const onError = vi.fn<(error: Error) => void>()
      const onComplete = vi.fn<() => void>()
      const createObjectURL = vi.spyOn(URL, 'createObjectURL')
      let finishConversion: BlobCallback | undefined

      vi.spyOn(canvas, 'toBlob').mockImplementation(callback => {
        finishConversion = callback
      })
      const callbacks = {
        onStart: vi.fn<() => void>(),
        onPhaseChange: vi.fn<(phase: DownloadPhase) => void>(),
        [stage]: vi.fn<() => void>(() => {
          throw error
        }),
      }

      new FileDownloader().saveCanvas(canvas, 'canvas.png', {
        disableClick: true,
        onComplete,
        onError,
        ...callbacks,
      })

      await expect(
        Promise.resolve().then(() => finishConversion?.(new Blob(['image']))),
      ).resolves.toBeUndefined()

      expect(onError).toHaveBeenCalledExactlyOnceWith(error)
      expect(callbacks.onPhaseChange).toHaveBeenLastCalledWith('error')
      expect(onComplete).not.toHaveBeenCalled()
      expect(createObjectURL).not.toHaveBeenCalled()
    },
  )

  it('reports a synchronous canvas conversion error before rethrowing it', () => {
    const canvas = document.createElement('canvas')
    const error = new DOMException('Tainted canvas', 'SecurityError')
    const onError = vi.fn<(error: Error) => void>()
    const onPhaseChange = vi.fn<(phase: DownloadPhase) => void>()
    const onComplete = vi.fn<() => void>()

    vi.spyOn(canvas, 'toBlob').mockImplementation(() => {
      throw error
    })

    expect(() =>
      new FileDownloader().saveCanvas(canvas, 'canvas.png', {
        onComplete,
        onError,
        onPhaseChange,
      }),
    ).toThrow(error)

    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        name: 'SecurityError',
        message: 'Tainted canvas',
      }),
    )
    expect(onPhaseChange).toHaveBeenCalledExactlyOnceWith('error')
    expect(onComplete).not.toHaveBeenCalled()
  })

  it('preserves JSON serialization errors when error observers throw', () => {
    const error = new Error('serialization failed')
    const data = {
      toJSON() {
        throw error
      },
    }
    const onError = vi.fn<(error: Error) => void>(() => {
      throw new Error('error observer failed')
    })
    const onPhaseChange = vi.fn<(phase: DownloadPhase) => void>(() => {
      throw new Error('phase observer failed')
    })

    expect(() =>
      new FileDownloader().saveJSON(data, 'failed.json', {
        onError,
        onPhaseChange,
      }),
    ).toThrow(error)

    expect(onError).toHaveBeenCalledExactlyOnceWith(error)
    expect(onPhaseChange).toHaveBeenCalledExactlyOnceWith('error')
  })

  it('reports the error phase when canvas conversion produces no Blob', async () => {
    const canvas = document.createElement('canvas')
    const onError = vi.fn<(error: Error) => void>()
    const onPhaseChange = vi.fn<(phase: DownloadPhase) => void>()
    const onComplete = vi.fn<() => void>()

    vi.spyOn(canvas, 'toBlob').mockImplementation(callback => {
      queueMicrotask(callback.bind(null, null))
    })

    new FileDownloader().saveCanvas(canvas, 'canvas.png', {
      onComplete,
      onError,
      onPhaseChange,
    })
    await Promise.resolve()

    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: 'Failed to convert canvas to blob',
      }),
    )
    expect(onPhaseChange).toHaveBeenCalledExactlyOnceWith('error')
    expect(onComplete).not.toHaveBeenCalled()
  })
})

describe('promise API', () => {
  it.each(['onStart', 'onPhaseChange'] as const)(
    'should stop before opening a picker when the %s callback throws',
    async stage => {
      const error = new Error(`${stage} failed`)
      const writer = createWriter()
      const picker = mockSaveFilePicker(writer)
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
        new FileDownloader().saveAsync(new Blob(['x']), 'x.txt', {
          preferFileSystemAccess: true,
          onComplete,
          onError,
          ...callbacks,
        }),
      ).rejects.toBe(error)

      expect([
        picker.mock.calls.length,
        writer.write.mock.calls.length,
        writer.close.mock.calls.length,
        onComplete.mock.calls.length,
      ]).toStrictEqual([0, 0, 0, 0])
      expect(onError).toHaveBeenCalledExactlyOnceWith(error)
      expect(callbacks.onPhaseChange).toHaveBeenLastCalledWith('error')
    },
  )

  it('should preserve the original error when error observers throw', async () => {
    const error = new Error('start failed')
    const onError = vi.fn<(error: Error) => void>(() => {
      throw new Error('error observer failed')
    })

    await expect(
      new FileDownloader().saveAsync(new Blob(['x']), 'x.txt', {
        onStart() {
          throw error
        },
        onPhaseChange() {
          throw new Error('phase observer failed')
        },
        onError,
      }),
    ).rejects.toBe(error)

    expect(onError).toHaveBeenCalledExactlyOnceWith(error)
  })

  it('should reject when an asynchronous completion callback throws', async () => {
    const downloader = new FileDownloader()

    vi.useFakeTimers()
    vi.stubGlobal('MouseEvent', Event)
    vi.spyOn(HTMLElement.prototype, 'dispatchEvent').mockReturnValue(true)

    const savePromise = downloader.saveAsync(
      new Blob(['content']),
      'content.txt',
      {
        onComplete() {
          throw new Error('completion callback failed')
        },
      },
    )
    const resultPromise = savePromise.catch((error: unknown) => error)

    await vi.runAllTimersAsync()
    await expect(resultPromise).resolves.toMatchObject({
      message: 'completion callback failed',
    })
  })

  it('should preserve a download error when the error callback throws', async () => {
    const downloader = new FileDownloader()

    const request = createRequest()

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(createCorsResponse())
    request.respondOnSend('error')

    await expect(
      downloader.saveAsync('https://files.example/report.csv', 'report.csv', {
        onError() {
          throw new Error('error callback failed')
        },
      }),
    ).rejects.toThrow('Network error occurred during download')
  })

  it('should complete the lifecycle for a same-origin URL', async () => {
    const downloader = new FileDownloader()
    const phases: string[] = []

    await downloader.saveAsync('/report.csv', 'report.csv', {
      disableClick: true,
      onPhaseChange: phase => phases.push(phase),
    })

    expect(phases).toStrictEqual(['completed'])
  })
})
