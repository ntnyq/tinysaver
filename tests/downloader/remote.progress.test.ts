import { describe, expect, it, vi } from 'vitest'
import { downloadWithProgress } from '../../src/downloader/remote'
import type { DownloadOptions } from '../../src/types'
import { createRequest } from '../helpers/xhr'

function startDownload(options: DownloadOptions, status = 200) {
  const request = createRequest(status)
  const saveBlob = vi.fn<Parameters<typeof downloadWithProgress>[3]>()
  const result = downloadWithProgress(
    'https://files.example/export',
    'export.bin',
    options,
    saveBlob,
  )

  return {
    request,
    result,
    saveBlob,
  }
}

describe('downloadWithProgress', () => {
  it.each([
    { method: 'open', timeout: 1000 },
    { method: 'send', timeout: 0 },
    { method: 'send', timeout: 1000 },
  ] as const)(
    'should clean up when $method throws with timeout=$timeout',
    async ({ method, timeout }) => {
      vi.useFakeTimers()
      const controller = new AbortController()
      const request = createRequest()
      const abort = vi.spyOn(request, 'abort')
      const error = new Error('Request failed')
      const saveBlob = vi.fn<Parameters<typeof downloadWithProgress>[3]>()

      vi.spyOn(request, method).mockImplementationOnce(() => {
        throw error
      })

      const result = downloadWithProgress(
        'https://files.example/export',
        'export.bin',
        { signal: controller.signal, timeout },
        saveBlob,
      )

      await expect(result).rejects.toBe(error)
      expect(vi.getTimerCount()).toBe(0)

      controller.abort()
      expect(abort).not.toHaveBeenCalled()
      expect(saveBlob).not.toHaveBeenCalled()
    },
  )

  it.each<{ kind: string; headers: HeadersInit }>([
    { kind: 'record', headers: { Authorization: 'Bearer test-token' } },
    { kind: 'tuples', headers: [['Authorization', 'Bearer test-token']] },
    {
      kind: 'Headers',
      headers: new Headers({ Authorization: 'Bearer test-token' }),
    },
  ])(
    'should forward $kind headers to the GET download',
    async ({ headers }) => {
      const { request, result } = startDownload({ fetchOptions: { headers } })

      request.dispatchEvent(new Event('load'))
      await result

      expect(request.setRequestHeader).toHaveBeenCalledExactlyOnceWith(
        'authorization',
        'Bearer test-token',
      )
    },
  )

  it.each(['omit', 'same-origin', 'include'] as const)(
    'should enable cross-origin credentials only for credentials=%s',
    async credentials => {
      const { request, result } = startDownload({
        fetchOptions: { credentials },
      })

      request.dispatchEvent(new Event('load'))
      await result

      expect(request.withCredentials).toBe(credentials === 'include')
    },
  )

  it.each([200, 201, 204, 206, 299])(
    'should save a Blob returned with HTTP %s',
    async status => {
      const options = {}
      const { request, result, saveBlob } = startDownload(options, status)

      request.dispatchEvent(new Event('load'))
      await result

      expect(saveBlob).toHaveBeenCalledExactlyOnceWith(
        request.response,
        'export.bin',
        options,
      )
    },
  )

  it.each([199, 300, 304, 404, 500])(
    'should reject HTTP %s without saving its response',
    async status => {
      const { request, result, saveBlob } = startDownload({}, status)

      request.dispatchEvent(new Event('load'))

      await expect(result).rejects.toThrow('Failed to download')
      expect(saveBlob).not.toHaveBeenCalled()
    },
  )

  it.each([
    { lengthComputable: true, total: 10 },
    { lengthComputable: false, total: 0 },
  ])(
    'should report received bytes with lengthComputable=$lengthComputable',
    async ({ lengthComputable, total }) => {
      const onProgress = vi.fn<(loaded: number, total: number) => void>()
      const { request, result } = startDownload({ onProgress })

      request.dispatchEvent(
        new ProgressEvent('progress', {
          lengthComputable,
          loaded: 3,
          total,
        }),
      )
      request.dispatchEvent(new Event('load'))
      await result

      expect(onProgress).toHaveBeenCalledExactlyOnceWith(3, total)
    },
  )
})
