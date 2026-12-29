import { assert, describe, expect, it, vi } from 'vitest'
import { StreamDownloader } from '../../src/stream'
import type { SaveStreamOptions } from '../../src/stream'
import { observeResult, resolveAfter } from '../helpers/async'
import { captureChunks } from '../helpers/fs'

async function* reusedChunks(): AsyncGenerator<Uint8Array> {
  const buffer = new Uint8Array(3).subarray(1, 2)

  for (const value of [1, 2, 3, 4]) {
    buffer[0] = value
    yield Promise.resolve(buffer)
  }
}

describe('stream sources and buffer limits', () => {
  it.each([
    {
      preferFileSystemAccess: false,
      mode: 'signal',
      options(): SaveStreamOptions {
        return {
          signal: new AbortController().signal,
        }
      },
    },
    {
      preferFileSystemAccess: true,
      mode: 'signal',
      options(): SaveStreamOptions {
        return {
          signal: new AbortController().signal,
        }
      },
    },
    {
      preferFileSystemAccess: false,
      mode: 'timeout',
      options(): SaveStreamOptions {
        return {
          timeout: 1_000,
        }
      },
    },
    {
      preferFileSystemAccess: true,
      mode: 'timeout',
      options(): SaveStreamOptions {
        return {
          timeout: 1_000,
        }
      },
    },
  ])(
    'should preserve reused iterator buffers with picker=$preferFileSystemAccess and $mode',
    async scenario => {
      const { preferFileSystemAccess } = scenario
      const chunks: BlobPart[] = []

      vi.spyOn(URL, 'createObjectURL').mockImplementation(blob => {
        assert(blob instanceof Blob)
        chunks.push(blob)

        return 'blob:reused-buffer'
      })
      captureChunks(chunks)

      await new StreamDownloader().saveStream(reusedChunks(), 'reused.bin', {
        disableClick: true,
        preferFileSystemAccess,
        ...scenario.options(),
      })

      const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer())

      expect([...bytes]).toStrictEqual([1, 2, 3, 4])
    },
  )

  it('should reject an oversized response without waiting for source cleanup', async () => {
    vi.useFakeTimers()
    const cancel = vi.fn<() => Promise<void>>(() => new Promise<void>(() => {}))
    const response = new Response(new ReadableStream({ cancel }), {
      headers: { 'content-length': '10' },
    })
    const result = observeResult(
      new StreamDownloader().saveStream(response, 'large.bin', {
        maxBufferBytes: 5,
      }),
    )
    const observed = Promise.race([result, resolveAfter('pending', 25)])

    await vi.advanceTimersByTimeAsync(25)

    await expect(observed).resolves.toBe('RangeError')
    expect(cancel).toHaveBeenCalledTimes(1)
  })
})
