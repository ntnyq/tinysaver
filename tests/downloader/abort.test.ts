import { describe, expect, it, vi } from 'vitest'
import { FileDownloader } from '../../src/downloader/file'
import { StreamDownloader } from '../../src/stream'
import { observeResult, resolveAfter } from '../helpers/async'
import { createStream } from '../helpers/stream'
import { createCorsResponse, createRequest } from '../helpers/xhr'

async function* stalledChunks(): AsyncGenerator<Uint8Array> {
  await new Promise<void>(() => {})
  yield new Uint8Array([1])
}

describe('remote save cancellation', () => {
  it('should reject an already-aborted remote save', async () => {
    const downloader = new FileDownloader()
    const controller = new AbortController()
    const onComplete = vi.fn<() => void>()
    const onError = vi.fn<(error: Error) => void>()
    const phases: string[] = []
    const abortError = new Error('aborted')

    abortError.name = 'AbortError'

    controller.abort()
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortError)

    await expect(
      downloader.saveAsync('https://example.com/file.txt', 'file.txt', {
        disableClick: true,
        onComplete,
        onError,
        onPhaseChange: phase => phases.push(phase),
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(onComplete).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(phases).toStrictEqual(['aborted'])
  })

  it('should apply timeout while probing a remote URL', async () => {
    const downloader = new FileDownloader()
    const onError = vi.fn<(error: Error) => void>()

    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            reject.bind(null, new DOMException('aborted', 'AbortError')),
            { once: true },
          )
        }),
    )

    const saveResult = observeResult(
      downloader.saveAsync('https://example.com/file.txt', 'file.txt', {
        disableClick: true,
        onError,
        timeout: 5,
      }),
    )
    const result = await Promise.race([saveResult, resolveAfter('pending', 25)])

    expect(result).toBe('AbortError')
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('should cancel a delayed remote fallback click', async () => {
    const downloader = new FileDownloader()
    const controller = new AbortController()
    const onComplete = vi.fn<() => void>()
    const onError = vi.fn<(error: Error) => void>()

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, { status: 403 }),
    )
    const savePromise = downloader.saveAsync(
      'https://example.com/file.txt',
      'file.txt',
      {
        clickDelay: 50,
        onComplete,
        onError,
        signal: controller.signal,
      },
    )

    await new Promise<void>(resolve => {
      setTimeout(resolve, 0)
    })
    controller.abort()

    await expect(savePromise).rejects.toMatchObject({ name: 'AbortError' })
    expect(onComplete).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it.each([
    {
      reason: 'abort',
      timeout: 100,
      interrupt: (controller: AbortController) => controller.abort(),
    },
    { reason: 'timeout', timeout: 5, interrupt() {} },
  ])('cancels the delayed CORS download click on $reason', async scenario => {
    const { timeout } = scenario

    vi.useFakeTimers()
    const controller = new AbortController()
    const onComplete = vi.fn<() => void>()
    const onError = vi.fn<(error: Error) => void>()
    const phases: string[] = []

    vi.stubGlobal('MouseEvent', Event)
    const click = vi
      .spyOn(HTMLElement.prototype, 'dispatchEvent')
      .mockReturnValue(true)

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(createCorsResponse())

    const request = createRequest()

    request.respondOnSend('load')
    const result = observeResult(
      new FileDownloader().saveAsync('https://files.example/x', 'x.txt', {
        clickDelay: 50,
        onComplete,
        onError,
        onPhaseChange: phase => phases.push(phase),
        signal: controller.signal,
        timeout,
      }),
    )

    await vi.advanceTimersByTimeAsync(0)
    scenario.interrupt(controller)
    await vi.advanceTimersByTimeAsync(50)

    await expect(result).resolves.toBe('AbortError')
    expect(click).not.toHaveBeenCalled()
    expect(onComplete).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(phases).toStrictEqual([
      'probing',
      'downloading',
      'saving',
      'aborted',
    ])
  })
})

describe('stream cancellation', () => {
  it('should cancel a pending stream read when aborted', async () => {
    const downloader = new StreamDownloader()
    const controller = new AbortController()
    const cancel = vi.fn<(reason?: unknown) => void>()
    const onError = vi.fn<(error: Error) => void>()
    const phases: string[] = []
    const stream = new ReadableStream<Uint8Array>({ cancel })

    const saveResult = observeResult(
      downloader.saveStream(stream, 'stream.bin', {
        onError,
        onPhaseChange: phase => phases.push(phase),
        signal: controller.signal,
      }),
    )

    controller.abort()

    const result = await Promise.race([saveResult, resolveAfter('pending', 25)])

    expect(result).toBe('AbortError')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(phases).toStrictEqual(['downloading', 'aborted'])
  })

  it('should apply timeout while reading a stream', async () => {
    const downloader = new StreamDownloader()
    const cancel = vi.fn<(reason?: unknown) => void>()
    const onError = vi.fn<(error: Error) => void>()
    const stream = new ReadableStream<Uint8Array>({ cancel })

    await expect(
      downloader.saveStream(stream, 'stream.bin', {
        onError,
        timeout: 5,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(cancel).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('should close an async iterator when aborted', async () => {
    const downloader = new StreamDownloader()
    const controller = new AbortController()
    const closeIterator = vi
      .fn<() => Promise<IteratorReturnResult<undefined>>>()
      .mockResolvedValue({
        done: true,
        value: undefined,
      })
    const source: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]() {
        return {
          next: () => new Promise(() => {}),
          return: closeIterator,
        }
      },
    }

    const savePromise = downloader.saveStream(source, 'stream.bin', {
      signal: controller.signal,
    })

    await new Promise<void>(resolve => {
      setTimeout(resolve, 0)
    })
    controller.abort()

    await expect(savePromise).rejects.toMatchObject({ name: 'AbortError' })
    expect(closeIterator).toHaveBeenCalledTimes(1)
  })

  it('should time out a stalled async generator without waiting for return', async () => {
    vi.useFakeTimers()
    const onError = vi.fn<(error: Error) => void>()

    const result = observeResult(
      new StreamDownloader().saveStream(stalledChunks(), 'stalled.bin', {
        onError,
        timeout: 5,
      }),
    )
    const observed = Promise.race([result, resolveAfter('pending', 25)])

    await vi.advanceTimersByTimeAsync(25)

    await expect(observed).resolves.toBe('AbortError')
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('should release a stream even when its cancellation never settles', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const cancel = vi.fn<() => Promise<void>>(() => new Promise<void>(() => {}))
    const stream = new ReadableStream<Uint8Array>({ cancel })
    const result = observeResult(
      new StreamDownloader().saveStream(stream, 'stream.bin', {
        signal: controller.signal,
      }),
    )

    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    const observed = Promise.race([result, resolveAfter('pending', 25)])

    await vi.advanceTimersByTimeAsync(25)

    await expect(observed).resolves.toBe('AbortError')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(stream.locked).toBe(false)
  })

  it.each([
    {
      reason: 'abort',
      timeout: 0,
      interrupt(controller: AbortController) {
        setTimeout(() => controller.abort(), 5)
      },
    },
    { reason: 'timeout', timeout: 5, interrupt() {} },
  ])(
    'should cancel a buffered download on $reason before its click',
    async scenario => {
      const { timeout } = scenario

      vi.useFakeTimers()
      const controller = new AbortController()

      vi.stubGlobal('MouseEvent', Event)
      const click = vi
        .spyOn(HTMLElement.prototype, 'dispatchEvent')
        .mockReturnValue(true)
      const onComplete = vi.fn<() => void>()
      const onError = vi.fn<(error: Error) => void>()
      const phases: string[] = []
      const result = observeResult(
        new StreamDownloader().saveStream(createStream(), 'stream.bin', {
          clickDelay: 50,
          onComplete,
          onError,
          onPhaseChange(phase) {
            phases.push(phase)
          },
          signal: controller.signal,
          timeout,
        }),
      )

      scenario.interrupt(controller)
      await vi.advanceTimersByTimeAsync(50)

      await expect(result).resolves.toBe('AbortError')
      expect(click).not.toHaveBeenCalled()
      expect(onComplete).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(phases).toStrictEqual(['downloading', 'saving', 'aborted'])
    },
  )

  it('should cancel an already-aborted source without reading it', async () => {
    const controller = new AbortController()
    const cancel = vi.fn<(reason?: unknown) => void>()
    const stream = new ReadableStream<Uint8Array>({ cancel })

    controller.abort()

    await expect(
      new StreamDownloader().saveStream(stream, 'stream.bin', {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(cancel).toHaveBeenCalledTimes(1)
  })
})
