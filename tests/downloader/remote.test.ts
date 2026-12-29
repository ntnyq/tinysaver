import { assert, describe, expect, it, vi } from 'vitest'
import { FileDownloader } from '../../src/downloader/file'
import * as remote from '../../src/downloader/remote'
import { mockSaveFilePicker } from '../helpers/fs'
import { createCorsResponse, createRequest } from '../helpers/xhr'

describe('remote transfer', () => {
  it.each([true, false])(
    'honors cancellation as HEAD resolves to %s',
    async ok => {
      const controller = new AbortController()
      const phases: string[] = []

      vi.spyOn(remote, 'checkCors').mockImplementation(() => {
        controller.abort()

        return Promise.resolve(ok)
      })
      await expect(
        new FileDownloader().saveAsync(
          'https://files.example/export',
          'a.txt',
          {
            signal: controller.signal,
            disableClick: true,
            onPhaseChange: phase => phases.push(phase),
          },
        ),
      ).rejects.toMatchObject({ name: 'AbortError' })
      expect(phases).toStrictEqual(['probing', 'aborted'])
    },
  )

  it.each([403, 500])(
    'reports HTTP %s on a direct GET when HEAD is skipped',
    async status => {
      const probe = vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response(null, { status: 405 }))

      vi.stubGlobal('fetch', probe)
      const request = createRequest(status)

      request.respondOnSend('load')
      const onError = vi.fn<(error: Error) => void>()
      const onComplete = vi.fn<() => void>()

      await expect(
        new FileDownloader().saveAsync(
          'https://files.example/export',
          'a.txt',
          {
            skipHead: true,
            onError,
            onComplete,
          },
        ),
      ).rejects.toThrow('Failed to download')

      expect(probe).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onComplete).not.toHaveBeenCalled()
    },
  )

  it('remote URL error path should call onError only once', async () => {
    const downloader = new FileDownloader()
    const onError = vi.fn<(error: Error) => void>()
    const checkCorsSpy = vi.spyOn(remote, 'checkCors').mockResolvedValue(true)
    const downloadWithProgressSpy = vi
      .spyOn(remote, 'downloadWithProgress')
      .mockRejectedValue(new Error('network failed'))

    await expect(
      downloader.saveAsync('https://example.com/a.txt', 'a.txt', {
        onError,
        onProgress: vi.fn<(loaded: number, total: number) => void>(),
      }),
    ).rejects.toThrow('network failed')

    expect(checkCorsSpy).toHaveBeenCalledTimes(1)
    expect(downloadWithProgressSpy).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('saveAsync should report remote progress and completion', async () => {
    const downloader = new FileDownloader()
    const onProgress = vi.fn<(loaded: number, total: number) => void>()
    const onComplete = vi.fn<() => void>()

    vi.spyOn(remote, 'checkCors').mockResolvedValue(true)

    const request = createRequest()

    request.send.mockImplementation(() => {
      request.dispatchEvent(
        new ProgressEvent('progress', {
          lengthComputable: true,
          loaded: 5,
          total: 10,
        }),
      )
      request.dispatchEvent(new Event('load'))
    })

    await downloader.saveAsync('https://example.com/a.txt', 'a.txt', {
      onProgress,
      onComplete,
      disableClick: true,
      fetchOptions: { credentials: 'include' },
    })

    expect(onProgress).toHaveBeenCalledWith(5, 10)
    expect(onComplete).toHaveBeenCalledTimes(1)
  })

  it('saveAsync should report network errors', async () => {
    const downloader = new FileDownloader()
    const onError = vi.fn<(error: Error) => void>()

    const request = createRequest()

    request.respondOnSend('error')
    await expect(
      downloader.saveAsync('https://example.com/c.txt', 'c.txt', {
        skipHead: true,
        onProgress: vi.fn<(loaded: number, total: number) => void>(),
        onError,
      }),
    ).rejects.toThrow('Network error')
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('saveAsync should abort a pending GET when signalled', async () => {
    const downloader = new FileDownloader()
    const onError = vi.fn<(error: Error) => void>()
    const controller = new AbortController()

    const request = createRequest()
    const abort = vi.spyOn(request, 'abort')
    const promise = downloader.saveAsync('https://example.com/d.txt', 'd.txt', {
      skipHead: true,
      onProgress: vi.fn<(loaded: number, total: number) => void>(),
      onError,
      signal: controller.signal,
    })

    controller.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(abort).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('checkCors should forward credentials and the abort signal to HEAD', async () => {
    const { signal } = new AbortController()
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(createCorsResponse())

    const result = await remote.checkCors('https://example.com/e.txt', {
      fetchOptions: { credentials: 'include' },
      signal,
    })

    expect(result).toBe(true)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const init = fetchSpy.mock.calls[0]?.[1]

    assert(init)

    expect(init.credentials).toBe('include')
    expect(init.mode).toBe('cors')
    expect(init.method).toBe('HEAD')
    expect(init.signal).toBe(signal)
  })

  it.each([true, false])(
    'should abort a remote transfer when its progress callback throws with lengthComputable=%s',
    async lengthComputable => {
      const error = new Error('progress failed')
      const request = createRequest()
      const abort = vi.spyOn(request, 'abort')
      const onError = vi.fn<(error: Error) => void>()
      const onComplete = vi.fn<() => void>()
      const createObjectURL = vi.spyOn(URL, 'createObjectURL')

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(createCorsResponse())
      const result = new FileDownloader()
        .saveAsync('https://files.example/file.txt', 'file.txt', {
          disableClick: true,
          onComplete,
          onError,
          onProgress() {
            throw error
          },
        })
        .catch((error_: unknown) => error_)

      await vi.waitFor(() => expect(request.send).toHaveBeenCalledTimes(1))

      request.dispatchEvent(
        new ProgressEvent('progress', {
          lengthComputable,
          loaded: 1,
          total: 2,
        }),
      )
      request.dispatchEvent(new Event('load'))

      await expect(result).resolves.toBe(error)
      expect(abort).toHaveBeenCalledTimes(1)
      expect(onError).toHaveBeenCalledExactlyOnceWith(error)
      expect([
        onComplete.mock.calls.length,
        createObjectURL.mock.calls.length,
      ]).toStrictEqual([0, 0])
    },
  )

  it.each([
    { mode: 'default', options: {} },
    { mode: 'File System Access', options: { preferFileSystemAccess: true } },
  ])(
    'downloads a CORS URL without a progress callback or picker in $mode mode',
    async ({ options }) => {
      const picker = mockSaveFilePicker()
      const request = createRequest()

      vi.spyOn(globalThis, 'fetch').mockResolvedValue(createCorsResponse())
      request.respondOnSend('load')

      await new FileDownloader().saveAsync(
        'https://files.example/report.csv',
        'report.csv',
        { disableClick: true, ...options },
      )

      expect(request.send).toHaveBeenCalledTimes(1)
      expect(picker).not.toHaveBeenCalled()
    },
  )
})
