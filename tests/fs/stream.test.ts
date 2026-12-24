import { assert, describe, expect, it, vi } from 'vitest'
import { StreamDownloader } from '../../src/stream'
import { observeResult, resolveAfter } from '../helpers/async'
import { createWriter, mockSaveFilePicker, captureChunks } from '../helpers/fs'
import { createStream } from '../helpers/stream'

function createSequenceStream(chunkCount: number): ReadableStream<Uint8Array> {
  let produced = 0

  return new ReadableStream({
    pull(controller) {
      if (produced === chunkCount) {
        controller.close()

        return
      }

      controller.enqueue(new Uint8Array([produced % 256]))
      produced += 1
    },
  })
}

describe('stream writes', () => {
  it('should write stream chunks directly with File System Access', async () => {
    const downloader = new StreamDownloader()
    const writer = createWriter()
    const { write, close } = writer

    mockSaveFilePicker(writer)
    vi.stubGlobal('TransformStream', undefined)
    vi.stubGlobal('WritableStream', undefined)
    const stream = createStream([
      new Uint8Array([1, 2]),
      new Uint8Array([3, 4]),
    ])

    await downloader.saveStream(stream, 'stream.bin', {
      preferFileSystemAccess: true,
    })

    expect(write).toHaveBeenCalledTimes(2)
    expect(write).toHaveBeenNthCalledWith(1, new Uint8Array([1, 2]))
    expect(write).toHaveBeenNthCalledWith(2, new Uint8Array([3, 4]))
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('should abort a pending direct write without waiting for writer cleanup', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const writer = createWriter()
    const { write, close, abort } = writer
    const stream = createStream()

    write.mockReturnValue(new Promise(() => {}))
    abort.mockReturnValue(new Promise(() => {}))
    mockSaveFilePicker(writer)
    const result = observeResult(
      new StreamDownloader().saveStream(stream, 'stream.bin', {
        preferFileSystemAccess: true,
        signal: controller.signal,
      }),
    )

    await vi.advanceTimersByTimeAsync(0)
    expect(write).toHaveBeenCalledTimes(1)
    controller.abort()
    const observed = Promise.race([result, resolveAfter('pending', 25)])

    await vi.advanceTimersByTimeAsync(25)

    await expect(observed).resolves.toBe('AbortError')
    expect(abort).toHaveBeenCalledTimes(1)
    expect(close).not.toHaveBeenCalled()
    expect(stream.locked).toBe(false)
  })

  it('should not close the destination when aborted after the final read', async () => {
    const controller = new AbortController()
    const writer = createWriter()
    const { write, close, abort } = writer
    const onComplete = vi.fn<() => void>()
    const onError = vi.fn<(error: Error) => void>()
    const phases: string[] = []
    const scheduleAbort = () =>
      queueMicrotask(controller.abort.bind(controller))

    const stream = new ReadableStream<Uint8Array>(
      {
        start(sourceController) {
          sourceController.enqueue(new Uint8Array([1, 2, 3]))
        },
        pull(sourceController) {
          sourceController.close()
          // Abort after the final read settles but before saving resumes.
          queueMicrotask(() => queueMicrotask(scheduleAbort))
        },
      },
      { highWaterMark: 0 },
    )

    mockSaveFilePicker(writer)

    await expect(
      new StreamDownloader().saveStream(stream, 'existing.bin', {
        onComplete,
        onError,
        onPhaseChange: phase => phases.push(phase),
        preferFileSystemAccess: true,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })

    expect(write).toHaveBeenCalledExactlyOnceWith(new Uint8Array([1, 2, 3]))
    expect(abort).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ name: 'AbortError' }),
    )
    expect(phases).toStrictEqual(['downloading', 'saving', 'aborted'])
    expect([
      close.mock.calls.length,
      onComplete.mock.calls.length,
      onError.mock.calls.length,
      stream.locked,
    ]).toStrictEqual([0, 0, 1, false])
  })

  it.each([
    ['text/plain;charset=utf-8', [239, 187, 191, 1, 2]],
    ['application/xml;charset=utf-8', [239, 187, 191, 1, 2]],
    ['application/octet-stream', [1, 2]],
  ] as const)(
    'should preserve BOM eligibility for direct %s writes',
    async (mimeType, expectedBytes) => {
      const chunks: BlobPart[] = []

      captureChunks(chunks)

      await new StreamDownloader().saveStream(
        new Response(createStream(), { headers: { 'content-type': mimeType } }),
        'stream.bin',
        { autoBom: true, preferFileSystemAccess: true },
      )

      const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())

      expect([...bytes]).toStrictEqual(expectedBytes)
    },
  )

  it('should write every chunk in a long stream with cancellation enabled', async () => {
    let written = 0
    const chunkCount = 25_000

    mockSaveFilePicker({
      write(chunk) {
        assert(chunk instanceof Uint8Array)
        expect(chunk[0]).toBe(written % 256)
        written += 1

        return Promise.resolve()
      },
      close: async () => {},
    })
    const stream = createSequenceStream(chunkCount)

    await new StreamDownloader().saveStream(stream, 'many.bin', {
      preferFileSystemAccess: true,
      signal: new AbortController().signal,
    })

    expect(written).toBe(chunkCount)
    expect(stream.locked).toBe(false)
  })
})
