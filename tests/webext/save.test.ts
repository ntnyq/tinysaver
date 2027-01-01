import { createDeferred } from '@ntnyq/utils'
import type { ValueOf } from '@ntnyq/utils'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import {
  createWebExtensionSaver,
  DOWNLOAD_CONFLICT_ACTION,
  DOWNLOAD_STATE,
  saveBlob,
  saveBlobUrl,
  WEB_EXTENSION_SAVE_ERROR_CODE,
  WEB_EXTENSION_SAVE_STATUS,
  WebExtensionSaveError,
} from '../../src/webext'
import type {
  DownloadConflictAction,
  DownloadState,
  WebExtensionSaveErrorCode,
  WebExtensionDownloadApi,
  WebExtensionCompletedResult,
  WebExtensionSaveResult,
  WebExtensionSaveStatus,
  WebExtensionStartedResult,
} from '../../src/webext'
import { CANCELLATION_SOURCE } from '../../src/webext/constants'
import type { CancellationSource } from '../../src/webext/constants'
import type { DownloadDelta, DownloadItem } from '../../src/webext/types'

function event<T>() {
  const listeners = new Set<(value: T) => void>()

  return {
    listeners,
    addListener: vi.fn<(listener: (value: T) => void) => void>(listener => {
      listeners.add(listener)
    }),
    removeListener(listener: (value: T) => void) {
      return listeners.delete(listener)
    },
    emit(value: T) {
      for (const listener of listeners) {
        listener(value)
      }
    },
  }
}

const active: DownloadItem = { id: 1, state: 'in_progress' }
const done: DownloadItem = {
  id: 1,
  state: 'complete',
  filename: '/tmp/file (1).zip',
  fileSize: 0,
}
const blob = new Blob([])
const url = 'blob:https://example.org/id'

function setup(item: DownloadItem = done) {
  const downloads = {
    download: vi.fn<WebExtensionDownloadApi['download']>().mockResolvedValue(1),
    search: vi
      .fn<WebExtensionDownloadApi['search']>()
      .mockResolvedValue([item]),
    cancel: vi
      .fn<WebExtensionDownloadApi['cancel']>()
      .mockResolvedValue(undefined),
    onChanged: event<DownloadDelta>(),
    onErased: event<number>(),
  }
  const objectURL = {
    createObjectURL: vi
      .fn<(source: Blob) => Promise<string>>()
      .mockResolvedValue(url),
    revokeObjectURL: vi
      .fn<(value: string) => Promise<void>>()
      .mockResolvedValue(undefined),
  }
  const onComplete = vi.fn<(result: WebExtensionCompletedResult) => unknown>()
  const onError = vi.fn<(reason: unknown) => void>()
  const onStateChange = vi.fn<(state: string, id: number) => void>()
  const onDownloadStarted = vi.fn<(id: number) => void>()
  const saver = createWebExtensionSaver({
    downloads,
    objectURL,
    onComplete,
    onError,
    onStateChange,
    onDownloadStarted,
  })
  const change = (state: string, id = 1, reason = '') =>
    downloads.onChanged.emit({
      id,
      state: { current: state },
      error: { current: reason },
    })

  function clean() {
    expect(downloads.onChanged.listeners.size).toBe(0)
    expect(downloads.onErased.listeners.size).toBe(0)
    expect(objectURL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(url)
  }

  return {
    saver,
    downloads,
    objectURL,
    onComplete,
    onError,
    onStateChange,
    onDownloadStarted,
    change,
    clean,
  }
}

describe('extension downloads', () => {
  it('uses browser preferences and resolves completed metadata from the initial snapshot', async () => {
    const { saver, downloads, onComplete, onDownloadStarted, clean } = setup()
    const result = await saver.saveBlob(blob)

    expect(downloads.download.mock.calls[0]?.[0]).toStrictEqual({
      filename: 'download',
      url,
      conflictAction: 'uniquify',
    })
    expect(result).toStrictEqual({
      status: 'completed',
      downloadId: 1,
      suggestedFilename: 'download',
      filename: 'file (1).zip',
      path: done.filename,
      size: 0,
    })
    expect(onComplete).toHaveBeenCalledExactlyOnceWith(result)
    expect(onDownloadStarted).toHaveBeenCalledExactlyOnceWith(1)
    clean()
  })

  it('keeps the inferred completion policy when the caller mutates defaults', async () => {
    const { downloads, objectURL } = setup()
    const defaults = { downloads, objectURL, waitForCompletion: false as const }
    const saver = createWebExtensionSaver(defaults)

    Object.assign(defaults, { waitForCompletion: true })
    const result = await saver.saveBlob(blob)

    expectTypeOf(result).toEqualTypeOf<WebExtensionStartedResult>()
    expect(result.status).toBe('started')
  })

  it('overrides immutable defaults and uses File.name when omitted', async () => {
    const { downloads, objectURL } = setup({
      ...done,
      filename: 'C:\\folder\\changed.txt',
    })
    const file = new File(['a'], '原始.tar.gz')
    const defaults = Object.freeze({
      downloads,
      objectURL,
      saveAs: true,
      conflictAction: 'prompt',
      waitForCompletion: false,
    } as const)
    const saver = createWebExtensionSaver(defaults)
    const started = await saver.saveBlob(file)

    expectTypeOf(started).toEqualTypeOf<WebExtensionStartedResult>()
    expect(downloads.download).toHaveBeenCalledWith({
      filename: file.name,
      url,
      saveAs: true,
      conflictAction: 'prompt',
    })
    const options = Object.freeze({
      saveAs: false,
      conflictAction: 'overwrite',
      waitForCompletion: true,
    } as const)
    const result = await saver.saveBlob(file, '导出/2026/data', options)

    expectTypeOf(result).toEqualTypeOf<WebExtensionCompletedResult>()
    expect(result.filename).toBe('changed.txt')
    expect(downloads.download).toHaveBeenLastCalledWith({
      filename: '导出/2026/data',
      url,
      saveAs: false,
      conflictAction: 'overwrite',
    })
  })

  it.each([
    '',
    ' ',
    '../file',
    'a/../b',
    '/file',
    'foo/',
    'a//b',
    './file',
    'a\\b',
    'C:/file',
    '\\\\server\\file',
    'foo\0',
    'a\nb',
  ])('rejects invalid path %j', async name => {
    const { saver, objectURL } = setup()

    await expect(saver.saveBlob(blob, name)).rejects.toMatchObject({
      code: 'INVALID_FILENAME',
    })
    expect(objectURL.createObjectURL).not.toHaveBeenCalled()
  })
  it.each([
    'http://example.org',
    'https://example.org',
    'file:///tmp/a',
    'data:,a',
    'javascript:alert(1)',
    'blob:',
    'blob: ',
    'blob://',
    'blob:bad url',
    'blob:garbage',
    'blob:nodedata:abc',
    'blob:https://example.org/',
    'blob:https://example.org',
    'blob:null/',
    'blob:https:///id',
    'blob:https://example.org/path/id',
    'blob:https://example.org/?id',
    'blob:https://example.org/#id',
  ])('rejects %j', async value => {
    const { saver, downloads } = setup()

    await expect(saver.saveBlobUrl(value)).rejects.toMatchObject({
      code: 'INVALID_BLOB_URL',
    })
    expect(downloads.download).not.toHaveBeenCalled()
  })
  it.each([
    'blob:null/id',
    'blob:chrome-extension://abc/id',
    'blob:moz-extension://abc/id',
    'blob:https://example.org:8080/id#fragment',
    'blob:file:///id',
  ])('accepts object URLs from %s', async value => {
    const { saver, downloads } = setup()

    await saver.saveBlobUrl(value)
    expect(downloads.download).toHaveBeenCalledWith(
      expect.objectContaining({ url: value }),
    )
  })

  it('revokes malformed adapter output without starting a download', async () => {
    const { saver, objectURL, downloads } = setup()

    objectURL.createObjectURL.mockResolvedValueOnce('blob:garbage')
    await expect(saver.saveBlob(blob)).rejects.toMatchObject({
      code: 'INVALID_BLOB_URL',
    })
    expect(downloads.download).not.toHaveBeenCalled()
    expect(objectURL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(
      'blob:garbage',
    )
  })

  it('preserves completion before ID assignment even after erasure', async () => {
    const { saver, downloads, change, onComplete, onError, clean } = setup()

    downloads.download.mockImplementationOnce(() => {
      change('interrupted', 2, 'USER_CANCELED')
      change('complete')
      downloads.onErased.emit(1)

      return Promise.resolve(1)
    })
    downloads.search.mockResolvedValueOnce([])
    await expect(saver.saveBlob(blob)).resolves.toMatchObject({
      status: 'completed',
      downloadId: 1,
    })
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
    expect(downloads.download).toHaveBeenCalledTimes(1)
    clean()
  })

  it('keeps final metadata when a start observer aborts after completion', async () => {
    const { saver, downloads, change, onDownloadStarted, clean } = setup()
    const controller = new AbortController()

    downloads.download.mockImplementationOnce(() => {
      change('complete')

      return Promise.resolve(1)
    })
    onDownloadStarted.mockImplementationOnce(() => controller.abort())
    await expect(
      saver.saveBlob(blob, undefined, { signal: controller.signal }),
    ).resolves.toMatchObject({ status: 'completed', filename: 'file (1).zip' })
    expect(onDownloadStarted).toHaveBeenCalledExactlyOnceWith(1)
    expect(downloads.cancel).not.toHaveBeenCalled()
    clean()
  })

  it('releases a finished download when its ID arrives after abort', async () => {
    const { saver, downloads, change, onComplete, onError, clean } = setup()
    const controller = new AbortController()
    const pending = createDeferred<number>()

    downloads.download.mockReturnValueOnce(pending.promise)
    const result = saver.saveBlobUrl(url, undefined, {
      revokeObjectURL: true,
      signal: controller.signal,
    })

    controller.abort()
    await expect(result).rejects.toBe(controller.signal.reason)
    change('complete')
    pending.resolve(1)
    await pending.promise
    expect(onComplete).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(downloads.cancel).not.toHaveBeenCalled()
    clean()
  })

  it('keeps an early interruption after returning started', async () => {
    const { saver, downloads, change, onError, clean } = setup()

    downloads.download.mockImplementationOnce(() => {
      change('interrupted', 1, 'NETWORK_FAILED')
      downloads.onErased.emit(1)

      return Promise.resolve(1)
    })
    await expect(
      saver.saveBlob(blob, undefined, { waitForCompletion: false }),
    ).resolves.toMatchObject({ status: 'started' })
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        code: 'DOWNLOAD_INTERRUPTED',
        reason: 'NETWORK_FAILED',
      }),
    )
    clean()
  })

  it('honors an early erasure over a stale completed snapshot', async () => {
    const { saver, downloads, clean } = setup()

    downloads.download.mockImplementationOnce(() => {
      downloads.onErased.emit(1)

      return Promise.resolve(1)
    })
    downloads.search.mockResolvedValueOnce([done])
    await expect(saver.saveBlob(blob)).rejects.toMatchObject({
      code: 'DOWNLOAD_ERASED',
    })
    clean()
  })

  it.each(['chrome', 'browser'])(
    'resolves %s lazily and leaves external URLs alone',
    async key => {
      const { downloads } = setup()

      vi.stubGlobal(key, { downloads })
      const revoke = vi.spyOn(URL, 'revokeObjectURL')

      await saveBlobUrl(url)
      expect(revoke).not.toHaveBeenCalled()
      await saveBlobUrl(url, undefined, { revokeObjectURL: true })
      expect(revoke).toHaveBeenCalledExactlyOnceWith(url)
      await saveBlob(blob)
      expect(revoke).toHaveBeenCalledTimes(2)
    },
  )
  it('prioritizes explicit downloads and browser over chrome', async () => {
    const a = setup()
    const b = setup()

    vi.stubGlobal('chrome', { downloads: b.downloads })
    vi.stubGlobal('browser', { downloads: a.downloads })
    await saveBlobUrl(url)
    await b.saver.saveBlob(blob)
    expect(a.downloads.download).toHaveBeenCalledTimes(1)
    expect(b.downloads.download).toHaveBeenCalledTimes(1)
  })
  it('skips a namespace without a usable download event', async () => {
    const { downloads } = setup()

    vi.stubGlobal('browser', { downloads: { ...downloads, onChanged: {} } })
    vi.stubGlobal('chrome', { downloads })
    await expect(saveBlobUrl(url)).resolves.toMatchObject({
      status: 'completed',
    })
  })

  it('preserves literal hash and question mark characters in native paths', async () => {
    const { saver } = setup({ ...done, filename: '/tmp/notes#1?.txt' })

    await expect(saver.saveBlob(blob)).resolves.toMatchObject({
      filename: 'notes#1?.txt',
    })
  })

  it('reports unavailable API and missing URL support', async () => {
    await expect(saveBlob(blob)).rejects.toMatchObject({ code: 'UNSUPPORTED' })
    const { downloads } = setup()

    vi.stubGlobal('chrome', { downloads })

    class WorkerURL extends URL {}

    Object.defineProperties(WorkerURL, {
      createObjectURL: { value: undefined },
      revokeObjectURL: { value: undefined },
    })
    vi.stubGlobal('URL', WorkerURL)
    await expect(
      saveBlobUrl(url, undefined, { revokeObjectURL: true }),
    ).rejects.toMatchObject({ code: 'OBJECT_URL_UNAVAILABLE' })
    await expect(saveBlob(blob)).rejects.toMatchObject({
      code: 'OBJECT_URL_UNAVAILABLE',
    })
    await expect(saveBlobUrl(url)).resolves.toMatchObject({
      status: 'completed',
    })
  })
  it('preserves completion when asynchronous revocation fails', async () => {
    const { objectURL, saver, clean } = setup()

    objectURL.revokeObjectURL.mockRejectedValueOnce(new Error('release'))
    await expect(saver.saveBlob(blob)).resolves.toMatchObject({
      status: 'completed',
    })
    clean()
  })

  it('recovers the interruption reason when a delta has only a state', async () => {
    const { downloads, saver, clean, onError } = setup(active)

    await saver.saveBlob(blob, undefined, { waitForCompletion: false })
    downloads.search.mockResolvedValueOnce([
      { id: 1, state: 'interrupted', error: 'USER_CANCELED' },
    ])
    downloads.onChanged.emit({ id: 1, state: { current: 'interrupted' } })
    await vi.waitFor(() =>
      expect(onError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ code: 'USER_CANCELED', downloadId: 1 }),
      ),
    )
    clean()
  })

  it('handles adapter and event registration failures', async () => {
    const { objectURL, saver, downloads, clean } = setup()

    objectURL.createObjectURL.mockRejectedValueOnce(new Error('creation'))
    await expect(saver.saveBlob(blob)).rejects.toMatchObject({
      code: 'OBJECT_URL_UNAVAILABLE',
    })
    downloads.onErased.addListener.mockImplementation(() => {
      throw new Error('registration')
    })
    await expect(saver.saveBlob(blob)).rejects.toMatchObject({
      code: 'DOWNLOAD_FAILED',
    })
    expect(downloads.download).not.toHaveBeenCalled()
    clean()
  })
  it.each([
    [new Error('Download canceled by the user'), 'USER_CANCELED'],
    [new Error('Permission denied'), 'PERMISSION_DENIED'],
    [new Error('Missing downloads permission'), 'PERMISSION_DENIED'],
    [
      { code: 'NETWORK_FAILED', message: 'Permission denied' },
      'DOWNLOAD_FAILED',
    ],
    [{ reason: 'USER_CANCELED' }, 'USER_CANCELED'],
    [{ code: '', reason: 'USER_CANCELED' }, 'USER_CANCELED'],
    [{ code: 'PERMISSION_DENIED' }, 'PERMISSION_DENIED'],
    [new Error('cancel request failed'), 'DOWNLOAD_FAILED'],
    [{ toString: null }, 'DOWNLOAD_FAILED'],
    [
      { code: 'SERVER_FAILED', message: 'Download canceled by the user' },
      'DOWNLOAD_FAILED',
    ],
  ] as const)(
    'classifies %j and preserves the native rejection',
    async (cause, code) => {
      const { downloads, objectURL, saver, onError, clean } = setup()

      downloads.download.mockRejectedValueOnce(cause)
      objectURL.revokeObjectURL.mockRejectedValueOnce(new Error('release'))
      onError.mockImplementation(() => {
        throw new Error('callback')
      })
      const result = saver.saveBlob(blob)

      await expect(result).rejects.toBeInstanceOf(WebExtensionSaveError)
      await expect(result).rejects.toMatchObject({ cause, code })
      expect(onError).toHaveBeenCalledTimes(1)
      clean()
    },
  )

  it('commits one completion even if metadata fails and an old query finishes later', async () => {
    const {
      saver,
      downloads,
      change,
      clean,
      onComplete,
      onStateChange,
      onError,
    } = setup()
    const pending = createDeferred<DownloadItem[]>()

    downloads.search
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new Error('metadata'))
    const controller = new AbortController()

    onComplete.mockRejectedValue(new Error('observer'))
    await saver.saveBlob(blob, undefined, {
      waitForCompletion: false,
      signal: controller.signal,
    })
    change('complete', 2)
    change('complete')
    change('complete')
    controller.abort()
    downloads.onErased.emit(1)
    pending.resolve([active])
    await vi.waitFor(() =>
      expect(onComplete).toHaveBeenCalledExactlyOnceWith({
        status: 'completed',
        downloadId: 1,
        suggestedFilename: 'download',
      }),
    )
    expect(onStateChange).toHaveBeenCalledExactlyOnceWith('complete', 1)
    expect(onError).not.toHaveBeenCalled()
    expect(downloads.cancel).not.toHaveBeenCalled()
    expect(downloads.download).toHaveBeenCalledTimes(1)
    clean()
  })
  it.each([
    ['USER_CANCELED', 'USER_CANCELED'],
    ['NETWORK_FAILED', 'DOWNLOAD_INTERRUPTED'],
  ])('keeps observing %s after returning the ID', async (reason, code) => {
    const { saver, change, onError, clean, objectURL } = setup(active)

    await expect(
      saver.saveBlob(blob, 'a', { waitForCompletion: false }),
    ).resolves.toStrictEqual({
      downloadId: 1,
      status: 'started',
      suggestedFilename: 'a',
    })
    expect(objectURL.revokeObjectURL).not.toHaveBeenCalled()
    change('interrupted', 1, reason)
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ code, reason, downloadId: 1 }),
    )
    clean()
  })
  it('detects an erased record after a failed initial search', async () => {
    vi.useFakeTimers()
    const { saver, downloads, clean, onError } = setup(active)

    downloads.search.mockRejectedValueOnce(new Error('snapshot'))
    await saver.saveBlob(blob, undefined, { waitForCompletion: false })
    await vi.advanceTimersByTimeAsync(500)
    expect(downloads.search).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    downloads.onErased.emit(1)
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ code: 'DOWNLOAD_ERASED' }),
    )
    clean()
  })
  it('discards stale progress when a state callback triggers completion', async () => {
    vi.useFakeTimers()
    const { saver, downloads, onStateChange, change, clean } = setup({
      ...done,
      bytesReceived: 5,
      totalBytes: 5,
    })

    downloads.search.mockResolvedValueOnce([
      { ...active, bytesReceived: 1, totalBytes: 5 },
    ])
    const onProgress = vi.fn<(loaded: number, total: number) => void>()

    onStateChange.mockImplementationOnce(() => change('complete'))

    await expect(
      saver.saveBlob(blob, undefined, { onProgress }),
    ).resolves.toMatchObject({ status: 'completed' })
    expect(onProgress).toHaveBeenCalledExactlyOnceWith(5, 5)
    expect(vi.getTimerCount()).toBe(0)
    clean()
  })

  it('stops progress when a state callback cancels the save', async () => {
    vi.useFakeTimers()
    const { saver, downloads, onStateChange, clean } = setup({
      ...active,
      state: 'interrupted',
      error: 'USER_CANCELED',
    })

    downloads.search.mockResolvedValueOnce([
      { ...active, bytesReceived: 1, totalBytes: 5 },
    ])
    const controller = new AbortController()
    const onProgress = vi.fn<(loaded: number, total: number) => void>()

    onStateChange.mockImplementationOnce(() => controller.abort())

    await expect(
      saver.saveBlob(blob, undefined, {
        signal: controller.signal,
        onProgress,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(downloads.cancel).toHaveBeenCalledExactlyOnceWith(1)
    expect(onProgress).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    clean()
  })

  it('releases a transferred URL if validation rejects the filename', async () => {
    const { saver, clean, downloads } = setup()

    await expect(
      saver.saveBlobUrl(url, '../file', { revokeObjectURL: true }),
    ).rejects.toMatchObject({ code: 'INVALID_FILENAME' })
    expect(downloads.download).not.toHaveBeenCalled()
    clean()
  })

  it('polls serially, skips duplicates and stops sampling on completion', async () => {
    vi.useFakeTimers()
    const { saver, downloads, change, clean, onComplete } = setup({
      ...active,
      bytesReceived: 1,
      totalBytes: -1,
    })
    const onProgress = vi.fn<(loaded: number, total: number) => void>()

    await saver.saveBlob(blob, undefined, {
      waitForCompletion: false,
      onProgress,
      timeout: 5000,
    })
    await vi.advanceTimersByTimeAsync(500)
    expect(onProgress).toHaveBeenCalledExactlyOnceWith(1, 0)
    const pending = createDeferred<DownloadItem[]>()

    downloads.search
      .mockRejectedValueOnce(new Error('sample'))
      .mockReturnValueOnce(pending.promise)
    await vi.advanceTimersByTimeAsync(2000)
    expect(downloads.search).toHaveBeenCalledTimes(4)
    downloads.search.mockResolvedValueOnce([
      { ...done, bytesReceived: 3, totalBytes: 3 },
    ])
    change('complete')
    pending.resolve([active])
    await vi.advanceTimersByTimeAsync(5000)
    expect(onProgress).toHaveBeenLastCalledWith(3, 3)
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    clean()
  })
  it('isolates out-of-order completions and cancellation by download ID', async () => {
    vi.useFakeTimers()
    const { saver, downloads, change, objectURL, onComplete, onError } = setup()
    const controller = new AbortController()
    let next = 0

    downloads.download.mockImplementation(() => Promise.resolve(++next))
    downloads.search.mockImplementation(({ id }) =>
      Promise.resolve([{ ...active, id }]),
    )
    await Promise.all(
      [{ signal: controller.signal }, {}, {}].map(options =>
        saver.saveBlob(blob, undefined, {
          waitForCompletion: false,
          ...options,
        }),
      ),
    )
    expect(vi.getTimerCount()).toBe(0)
    change('complete', 3)
    controller.abort()
    change('interrupted', 1, 'USER_CANCELED')
    change('complete', 2)
    await vi.advanceTimersByTimeAsync(0)
    expect(downloads.cancel).toHaveBeenCalledExactlyOnceWith(1)
    expect(onComplete.mock.calls.map(([result]) => result)).toMatchObject([
      { downloadId: 3 },
      { downloadId: 2 },
    ])
    expect(onError).toHaveBeenCalledExactlyOnceWith(controller.signal.reason)
    expect(objectURL.revokeObjectURL).toHaveBeenCalledTimes(3)
    expect(downloads.onChanged.listeners.size).toBe(0)
  })
})

describe('cancellation', () => {
  it('distinguishes signal aborts from timeouts', () => {
    expect(CANCELLATION_SOURCE).toStrictEqual({
      abort: 'abort',
      timeout: 'timeout',
    })
    expectTypeOf<CancellationSource>().toEqualTypeOf<'abort' | 'timeout'>()
  })

  it.each([-1, NaN, Infinity, 2 ** 31])('rejects timeout %s', async timeout => {
    const { saver } = setup()

    await expect(
      saver.saveBlob(blob, undefined, { timeout }),
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
  })
  it('preserves a custom reason before and during URL creation', async () => {
    const { saver, objectURL, downloads, clean } = setup()
    const controller = new AbortController()
    const reason = { stop: true }
    const pending = createDeferred<string>()

    objectURL.createObjectURL.mockReturnValueOnce(pending.promise)
    const options = { signal: controller.signal }
    const result = saver.saveBlob(blob, undefined, options)

    controller.abort(reason)
    await expect(result).rejects.toBe(reason)
    await expect(saver.saveBlob(blob, undefined, options)).rejects.toBe(reason)
    pending.resolve(url)
    await vi.waitFor(clean)
    expect(objectURL.createObjectURL).toHaveBeenCalledTimes(1)
    expect(downloads.download).not.toHaveBeenCalled()
  })
  it.each([
    [0, { name: 'AbortError' }],
    [10, { code: 'TIMEOUT' }],
  ] as const)(
    'handles %s before the ID is assigned',
    async (delay, expected) => {
      vi.useFakeTimers()
      const { saver, downloads, clean, objectURL, onError, change } =
        setup(active)
      const pending = createDeferred<number>()

      downloads.download.mockReturnValueOnce(pending.promise)
      const controller = new AbortController()
      const result = saver.saveBlob(blob, undefined, {
        signal: controller.signal,
        timeout: 10,
      })
      const observed = result.catch((error: unknown) => error)

      await vi.advanceTimersByTimeAsync(delay)
      controller.abort()
      expect(await observed).toMatchObject(expected)
      expect(objectURL.revokeObjectURL).not.toHaveBeenCalled()
      pending.resolve(1)
      await vi.advanceTimersByTimeAsync(0)
      expect(downloads.cancel).toHaveBeenCalledExactlyOnceWith(1)
      expect(objectURL.revokeObjectURL).not.toHaveBeenCalled()
      change('interrupted', 1, 'USER_CANCELED')
      expect(onError).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      clean()
    },
  )
  it('accepts completion while cancellation is pending', async () => {
    const { saver, downloads, clean, change, onError } = setup(active)
    const controller = new AbortController()
    const pending = createDeferred<undefined>()

    downloads.cancel.mockReturnValueOnce(pending.promise)
    downloads.search
      .mockResolvedValueOnce([active])
      .mockResolvedValueOnce([done])
    const result = saver.saveBlob(blob, undefined, {
      signal: controller.signal,
      onDownloadStarted: () => controller.abort(),
    })

    await vi.waitFor(() => expect(downloads.cancel).toHaveBeenCalledTimes(1))
    change('complete')
    pending.resolve(undefined)
    await expect(result).resolves.toMatchObject({
      status: 'completed',
      filename: 'file (1).zip',
    })
    expect(onError).not.toHaveBeenCalled()
    clean()
  })

  it('preserves a local reason when cancel fires USER_CANCELED', async () => {
    const { saver, downloads, clean, change } = setup(active)
    const controller = new AbortController()
    const reason = { stop: true }

    downloads.cancel.mockImplementation(() => {
      change('interrupted', 1, 'USER_CANCELED')

      return Promise.resolve()
    })
    const result = saver.saveBlob(blob, undefined, {
      signal: controller.signal,
      onDownloadStarted: () => controller.abort(reason),
    })

    await expect(result).rejects.toBe(reason)
    clean()
  })
  it('honors a completed snapshot when native cancellation loses the race', async () => {
    const { saver, downloads, clean } = setup()

    downloads.search.mockResolvedValueOnce([active])
    downloads.cancel.mockRejectedValueOnce(new Error('already completed'))
    const controller = new AbortController()
    const result = saver.saveBlob(blob, undefined, {
      signal: controller.signal,
      onDownloadStarted: () => controller.abort(),
    })

    await expect(result).resolves.toMatchObject({ status: 'completed' })
    clean()
  })
  it('recovers a missed completion after late cancellation and search failures', async () => {
    vi.useFakeTimers()
    const { saver, downloads, clean, onComplete, onError, objectURL } = setup()
    const pending = createDeferred<number>()

    downloads.download.mockReturnValueOnce(pending.promise)
    downloads.cancel.mockRejectedValueOnce(new Error('already completed'))
    downloads.search.mockRejectedValueOnce(new Error('snapshot'))
    const observed = saver
      .saveBlob(blob, undefined, { timeout: 10 })
      .catch((error: unknown) => error)

    await vi.advanceTimersByTimeAsync(10)
    expect(await observed).toMatchObject({ code: 'TIMEOUT' })
    pending.resolve(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(objectURL.revokeObjectURL).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    expect(downloads.search).toHaveBeenCalledTimes(2)
    expect(onError).toHaveBeenCalledTimes(1)
    expect(onComplete).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    clean()
  })

  it('retains an in-use URL after timeout and a failed cancel', async () => {
    vi.useFakeTimers()
    const { saver, downloads, objectURL, clean, change, onError, onComplete } =
      setup(active)

    downloads.cancel.mockRejectedValueOnce(new Error('still active'))
    const observed = saver
      .saveBlob(blob, undefined, { timeout: 20 })
      .catch((error: unknown) => error)

    await vi.advanceTimersByTimeAsync(20)
    expect(await observed).toMatchObject({ code: 'TIMEOUT', downloadId: 1 })
    expect(objectURL.revokeObjectURL).not.toHaveBeenCalled()
    change('complete')
    expect(onComplete).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    clean()
  })
})

it('narrows the public results using literal and dynamic settings', async () => {
  const { downloads } = setup()

  vi.stubGlobal('browser', { downloads })
  const wait: boolean = Boolean(Date.now())

  expectTypeOf(
    await saveBlob(blob),
  ).toEqualTypeOf<WebExtensionCompletedResult>()
  expectTypeOf(
    await saveBlobUrl(url, undefined, { waitForCompletion: false }),
  ).toEqualTypeOf<WebExtensionStartedResult>()
  expectTypeOf(
    await saveBlob(blob, 'file', { waitForCompletion: wait }),
  ).toEqualTypeOf<WebExtensionSaveResult>()
  const saver = createWebExtensionSaver({ waitForCompletion: wait })

  expectTypeOf(
    await saver.saveBlobUrl(url),
  ).toEqualTypeOf<WebExtensionSaveResult>()
  // @ts-expect-error Only native conflict policies are supported.
  await saveBlob(blob, 'file', { conflictAction: 'replace' })
})

it('keeps native conflict and state values compatible with literal strings', async () => {
  expectTypeOf<DownloadConflictAction>().toEqualTypeOf<
    'uniquify' | 'overwrite' | 'prompt'
  >()
  expectTypeOf<DownloadState>().toEqualTypeOf<
    'in_progress' | 'complete' | 'interrupted'
  >()
  expect(DOWNLOAD_CONFLICT_ACTION).toStrictEqual({
    uniquify: 'uniquify',
    overwrite: 'overwrite',
    prompt: 'prompt',
  })
  expect(DOWNLOAD_STATE).toStrictEqual({
    inProgress: 'in_progress',
    complete: 'complete',
    interrupted: 'interrupted',
  })

  const { saver, downloads, onStateChange } = setup()

  await saver.saveBlob(blob, 'file.zip', {
    conflictAction: DOWNLOAD_CONFLICT_ACTION.overwrite,
  })
  expect(downloads.download).toHaveBeenCalledWith(
    expect.objectContaining({ conflictAction: 'overwrite' }),
  )
  expect(onStateChange).toHaveBeenCalledExactlyOnceWith('complete', 1)
})

it('narrows save results using the exported status constants', () => {
  expect(WEB_EXTENSION_SAVE_STATUS).toStrictEqual({
    started: 'started',
    completed: 'completed',
  })
  expectTypeOf<WebExtensionSaveStatus>().toEqualTypeOf<
    'started' | 'completed'
  >()
  expectTypeOf<
    WebExtensionSaveResult['status']
  >().toEqualTypeOf<WebExtensionSaveStatus>()
  expectTypeOf<WebExtensionSaveResult>()
    .extract<{ status: typeof WEB_EXTENSION_SAVE_STATUS.started }>()
    .toEqualTypeOf<WebExtensionStartedResult>()
  expectTypeOf<WebExtensionSaveResult>()
    .extract<{ status: typeof WEB_EXTENSION_SAVE_STATUS.completed }>()
    .toEqualTypeOf<WebExtensionCompletedResult>()
})

it('exports stable error values and derives the error type from them', () => {
  const codes = WEB_EXTENSION_SAVE_ERROR_CODE
  const expected = {
    unsupported: 'UNSUPPORTED',
    invalidArgument: 'INVALID_ARGUMENT',
    invalidFilename: 'INVALID_FILENAME',
    invalidBlobUrl: 'INVALID_BLOB_URL',
    objectUrlUnavailable: 'OBJECT_URL_UNAVAILABLE',
    permissionDenied: 'PERMISSION_DENIED',
    userCanceled: 'USER_CANCELED',
    downloadFailed: 'DOWNLOAD_FAILED',
    downloadInterrupted: 'DOWNLOAD_INTERRUPTED',
    downloadErased: 'DOWNLOAD_ERASED',
    timeout: 'TIMEOUT',
  } as const

  expect(codes).toStrictEqual(expected)
  expectTypeOf<WebExtensionSaveErrorCode>().toEqualTypeOf<
    ValueOf<typeof expected>
  >()
  expect(new WebExtensionSaveError(codes.invalidFilename).code).toBe(
    'INVALID_FILENAME',
  )
})

it('accepts named error details without positional placeholders', () => {
  const cause = new Error('adapter failed')
  const failure = new WebExtensionSaveError(
    WEB_EXTENSION_SAVE_ERROR_CODE.objectUrlUnavailable,
    { cause },
  )

  expect(failure.cause).toBe(cause)
  expect(failure.message).toBe('OBJECT_URL_UNAVAILABLE')
  const interrupted = new WebExtensionSaveError(
    WEB_EXTENSION_SAVE_ERROR_CODE.downloadInterrupted,
    {
      reason: 'NETWORK_FAILED',
      downloadId: 0,
    },
  )

  expect(interrupted.downloadId).toBe(0)
  expect(interrupted.message).toBe('NETWORK_FAILED')
})

it('uses a native code without stringifying the rejection', async () => {
  const { saver, downloads, onError, clean } = setup()
  const cause = {
    code: 'USER_CANCELED',
    toString() {
      throw new Error('unexpected conversion')
    },
  }

  downloads.download.mockRejectedValueOnce(cause)
  await expect(saver.saveBlob(blob)).rejects.toMatchObject({
    code: 'USER_CANCELED',
    cause,
  })
  expect(onError).toHaveBeenCalledTimes(1)
  clean()
})

describe('extension option and adapter boundaries', () => {
  it('ignores undefined overrides while preserving false and zero', async () => {
    vi.useFakeTimers()
    const { downloads, objectURL, onComplete, change, clean } = setup(active)
    const saver = createWebExtensionSaver({
      downloads,
      objectURL,
      onComplete,
      waitForCompletion: false,
      conflictAction: 'overwrite',
      saveAs: true,
      timeout: 10,
    })
    const overrides = Object.freeze({
      waitForCompletion: undefined,
      conflictAction: undefined,
      onComplete: undefined,
      timeout: 0,
      saveAs: false,
    })

    // @ts-expect-error Consumers without exactOptionalPropertyTypes can pass undefined.
    const result = saver.saveBlob(blob, 'file', overrides)

    await vi.advanceTimersByTimeAsync(20)
    expect(downloads.download).toHaveBeenCalledExactlyOnceWith({
      url,
      filename: 'file',
      conflictAction: 'overwrite',
      saveAs: false,
    })
    await expect(result).resolves.toMatchObject({ status: 'started' })
    change('complete')
    await vi.advanceTimersByTimeAsync(0)
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    clean()
  })

  it('retains an aborted instance signal when a URL override is undefined', async () => {
    const { downloads, objectURL, clean } = setup()
    const controller = new AbortController()

    controller.abort('stop')
    const saver = createWebExtensionSaver({
      downloads,
      objectURL,
      signal: controller.signal,
    })
    // @ts-expect-error JavaScript callers may supply undefined.
    const result = saver.saveBlobUrl(url, undefined, {
      signal: undefined,
      revokeObjectURL: true,
    })

    await expect(result).rejects.toBe('stop')
    expect(downloads.download).not.toHaveBeenCalled()
    clean()
  })

  it.each([new AbortController(), null, { aborted: false }])(
    'rejects an invalid signal %j and releases a transferred URL',
    async signal => {
      const { saver, onError, downloads, clean } = setup()
      const result = saver.saveBlobUrl(url, undefined, {
        // @ts-expect-error Simulate invalid JavaScript input.
        signal,
        revokeObjectURL: true,
      })

      await expect(result).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
      expect(onError).toHaveBeenCalledTimes(1)
      expect(downloads.download).not.toHaveBeenCalled()
      clean()
    },
  )

  it('continues cleanup when removing the abort listener throws', async () => {
    const { saver, clean } = setup()
    const { signal } = new AbortController()

    vi.spyOn(signal, 'removeEventListener').mockImplementation(() => {
      throw new Error('cleanup')
    })
    await expect(
      saver.saveBlob(blob, undefined, { signal }),
    ).resolves.toMatchObject({ status: 'completed' })
    clean()
  })

  it.each(['onChanged', 'onErased'] as const)(
    'does not submit a download after abort during %s registration',
    async eventName => {
      vi.useFakeTimers()
      const { saver, downloads, onError, clean } = setup()
      const controller = new AbortController()

      downloads[eventName].addListener.mockImplementationOnce(() =>
        controller.abort('stop'),
      )
      await expect(
        saver.saveBlob(blob, undefined, {
          signal: controller.signal,
          timeout: 100,
        }),
      ).rejects.toBe('stop')
      expect(downloads.download).not.toHaveBeenCalled()
      expect(downloads.cancel).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      clean()
    },
  )

  it.each([
    ['empty object', () => ({})],
    ['null', () => null],
    [
      'missing cancel',
      (api: WebExtensionDownloadApi) => ({
        ...api,
        cancel: undefined,
      }),
    ],
    [
      'missing onChanged methods',
      (api: WebExtensionDownloadApi) => ({
        ...api,
        onChanged: {},
      }),
    ],
    [
      'missing onErased methods',
      (api: WebExtensionDownloadApi) => ({
        ...api,
        onErased: {},
      }),
    ],
  ] as const)(
    'rejects an invalid injected API (%s) without using a global fallback',
    async (_, invalid) => {
      const { downloads, objectURL, clean } = setup()

      vi.stubGlobal('browser', { downloads })
      const saver = createWebExtensionSaver({
        // @ts-expect-error Simulate a partial or missing native API.
        downloads: invalid(downloads),
        objectURL,
      })

      await expect(
        saver.saveBlobUrl(url, undefined, { revokeObjectURL: true }),
      ).rejects.toMatchObject({ code: 'UNSUPPORTED' })
      expect(downloads.download).not.toHaveBeenCalled()
      clean()
    },
  )
})

describe('terminal metadata deadlines', () => {
  it.each([
    [
      'complete',
      10,
      10,
      { status: 'completed', downloadId: 1, suggestedFilename: 'download' },
    ],
    ['interrupted', 0, 1000, { code: 'DOWNLOAD_INTERRUPTED', downloadId: 1 }],
    [
      'complete',
      60000,
      1000,
      { status: 'completed', downloadId: 1, suggestedFilename: 'download' },
    ],
  ] as const)(
    'settles %s even if the final query stalls',
    async (state, timeout, limit, expected) => {
      vi.useFakeTimers()
      const { saver, downloads, onComplete, onError, clean, objectURL } =
        setup(active)
      const pending = createDeferred<DownloadItem[]>()
      const result = saver
        .saveBlob(blob, undefined, { timeout })
        .catch((error: unknown) => error)

      await vi.advanceTimersByTimeAsync(0)
      downloads.search.mockReturnValueOnce(pending.promise)
      downloads.onChanged.emit({ id: 1, state: { current: state } })
      expect(objectURL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(url)
      expect(downloads.onErased.listeners.size).toBe(0)
      expect(downloads.onChanged.listeners.size).toBe(
        { complete: 0, interrupted: 1 }[state],
      )
      await vi.advanceTimersByTimeAsync(limit - 1)
      expect(onComplete).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(onComplete.mock.calls.length + onError.mock.calls.length).toBe(1)
      await expect(result).resolves.toMatchObject(expected)
      pending.resolve([done])
      await vi.advanceTimersByTimeAsync(0)
      expect(onComplete.mock.calls.length + onError.mock.calls.length).toBe(1)
      expect(downloads.cancel).not.toHaveBeenCalled()
      expect(downloads.download).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      clean()
    },
  )
})

describe('native cancellation deadlines', () => {
  it.each([
    ['cancel', 0, 1000],
    ['search', 0, 1000],
    ['cancel', 30, 20],
    ['search', 30, 20],
  ] as const)(
    'bounds a stalled %s with timeout %i',
    async (phase, timeout, remaining) => {
      vi.useFakeTimers()
      const {
        saver,
        downloads,
        objectURL,
        onError,
        onComplete,
        clean,
        change,
      } = setup(active)
      const controller = new AbortController()
      const reason = { stop: true }
      const pending = createDeferred<never>()
      const result = saver
        .saveBlob(blob, undefined, { signal: controller.signal, timeout })
        .catch((error: unknown) => error)

      await vi.advanceTimersByTimeAsync(10)
      downloads[phase].mockReturnValueOnce(pending.promise)
      controller.abort(reason)
      await vi.advanceTimersByTimeAsync(remaining - 1)
      expect(onError).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(onError).toHaveBeenCalledExactlyOnceWith(reason)
      expect(await result).toBe(reason)
      expect(objectURL.revokeObjectURL).not.toHaveBeenCalled()
      expect(downloads.cancel).toHaveBeenCalledExactlyOnceWith(1)
      change('complete')
      pending.reject(new Error('late rejection'))
      await vi.advanceTimersByTimeAsync(0)
      expect(onComplete).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      clean()
    },
  )

  it.each(['cancel', 'search'] as const)(
    'recovers a missed terminal event when %s stalls after started',
    async phase => {
      vi.useFakeTimers()
      const { saver, downloads, clean, onError, onComplete } = setup(active)
      const controller = new AbortController()
      const pending = createDeferred<never>()

      await saver.saveBlob(blob, undefined, {
        signal: controller.signal,
        waitForCompletion: false,
      })
      await vi.advanceTimersByTimeAsync(0)
      downloads[phase].mockReturnValueOnce(pending.promise)
      downloads.search.mockResolvedValueOnce([done])
      controller.abort('stop')
      await vi.advanceTimersByTimeAsync(1000)
      expect(onError).toHaveBeenCalledExactlyOnceWith('stop')
      expect(vi.getTimerCount()).toBe(0)
      clean()

      pending.reject(new Error('late rejection'))
      await vi.advanceTimersByTimeAsync(0)
      expect(onComplete).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalledTimes(1)
      clean()
    },
  )
})

describe('separate native error changes', () => {
  it.each([
    ['before ID', ['error', 'state', 'id']],
    ['across ID', ['error', 'id', 'state']],
    ['after ID', ['id', 'error', 'state']],
  ] as const)(
    'retains a reason %s and ignores unrelated errors',
    async (_, order) => {
      vi.useFakeTimers()
      const { saver, downloads, clean, onError } = setup(active)
      const pending = createDeferred<number>()

      downloads.download.mockReturnValueOnce(pending.promise)
      downloads.search.mockRejectedValue(new Error('lookup failed'))
      const result = saver.saveBlob(blob).catch((error: unknown) => error)

      await vi.advanceTimersByTimeAsync(0)
      const steps = {
        id: () => pending.resolve(1),
        error() {
          downloads.onChanged.emit({
            id: 1,
            error: { current: 'USER_CANCELED' },
          })
          downloads.onChanged.emit({
            id: 2,
            error: { current: 'NETWORK_FAILED' },
          })
        },
        state() {
          return downloads.onChanged.emit({
            id: 1,
            state: { current: 'interrupted' },
          })
        },
      }

      steps[order[0]]()
      await vi.advanceTimersByTimeAsync(0)
      steps[order[1]]()
      await vi.advanceTimersByTimeAsync(0)
      steps[order[2]]()
      await vi.advanceTimersByTimeAsync(0)

      expect(await result).toMatchObject({
        code: 'USER_CANCELED',
        reason: 'USER_CANCELED',
        downloadId: 1,
      })
      expect(onError).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      clean()
    },
  )
})

it('keeps an owned URL when a stalled cancellation query rejects after an active snapshot', async () => {
  vi.useFakeTimers()
  const { saver, downloads, clean, objectURL, onError, change } = setup(active)
  const controller = new AbortController()
  const pending = createDeferred<never>()

  await saver.saveBlobUrl(url, 'owned.txt', {
    revokeObjectURL: true,
    signal: controller.signal,
    waitForCompletion: false,
  })
  await vi.advanceTimersByTimeAsync(0)
  downloads.search.mockReturnValueOnce(pending.promise)
  controller.abort('stop')
  await vi.advanceTimersByTimeAsync(1000)
  pending.reject(new Error('stale search'))
  await vi.advanceTimersByTimeAsync(0)
  expect(objectURL.revokeObjectURL).not.toHaveBeenCalled()
  expect(onError).toHaveBeenCalledExactlyOnceWith('stop')
  change('interrupted', 1, 'USER_CANCELED')
  expect(vi.getTimerCount()).toBe(0)
  clean()
})

it.each([undefined, 'NETWORK_FAILED'])(
  'uses the latest error change (%s) before interruption',
  async current => {
    vi.useFakeTimers()
    const { saver, downloads, clean } = setup(active)
    const result = saver.saveBlob(blob).catch((error: unknown) => error)

    await vi.advanceTimersByTimeAsync(0)
    downloads.onChanged.emit({ id: 1, error: { current: 'USER_CANCELED' } })
    downloads.onChanged.emit({ id: 1, error: { current } })
    downloads.onChanged.emit({ id: 1, state: { current: 'interrupted' } })
    await vi.advanceTimersByTimeAsync(1000)
    expect(await result).toMatchObject({
      code: 'DOWNLOAD_INTERRUPTED',
      reason: current,
    })
    clean()
  },
)

describe('native save dialog', () => {
  it('reports a user-selected path and extension separately from the suggestion', async () => {
    const { saver, downloads, clean } = setup({
      ...done,
      filename: '/tmp/归档/report.csv',
    })

    const result = await saver.saveBlob(blob, 'exports/report.txt', {
      saveAs: true,
    })

    expect(downloads.download).toHaveBeenCalledExactlyOnceWith({
      url,
      filename: 'exports/report.txt',
      conflictAction: 'uniquify',
      saveAs: true,
    })
    expect(result).toMatchObject({
      status: 'completed',
      suggestedFilename: 'exports/report.txt',
      filename: 'report.csv',
      path: '/tmp/归档/report.csv',
    })
    clean()
  })

  it('preserves the dialog rejection when the user dismisses Save As', async () => {
    const { saver, downloads, onError, clean } = setup()
    const cause = new Error('Download canceled by the user')

    downloads.download.mockRejectedValueOnce(cause)
    await expect(
      saver.saveBlob(blob, 'notes.txt', { saveAs: true }),
    ).rejects.toMatchObject({
      code: 'USER_CANCELED',
      cause,
    })
    expect(onError).toHaveBeenCalledTimes(1)
    expect(downloads.cancel).not.toHaveBeenCalled()
    expect(downloads.search).not.toHaveBeenCalled()
    clean()
  })
})

async function assignDownloadId(timing: string, resolve: (id: number) => void) {
  await vi.advanceTimersByTimeAsync(0)

  if (timing !== 'before ID') {
    resolve(1)
    await vi.advanceTimersByTimeAsync(0)
  }
}

describe('terminal event metadata', () => {
  it.each(['before ID', 'after ID'])(
    'keeps a confirmed destination %s when the final lookup fails',
    async timing => {
      vi.useFakeTimers()
      const { saver, downloads, clean } = setup(active)
      const pending = createDeferred<number>()
      const path = '/tmp/归档/final.csv'

      downloads.download.mockReturnValueOnce(pending.promise)
      const result = saver.saveBlob(blob, 'draft.txt')

      await assignDownloadId(timing, pending.resolve)
      downloads.search.mockRejectedValueOnce(new Error('metadata'))
      const delta = {
        id: 1,
        state: { current: 'complete' },
        filename: { current: path },
      }

      downloads.onChanged.emit(delta)
      pending.resolve(1)
      await expect(result).resolves.toStrictEqual({
        status: 'completed',
        downloadId: 1,
        suggestedFilename: 'draft.txt',
        filename: 'final.csv',
        path,
      })
      clean()
    },
  )

  it('ignores temporary paths and byte counts from a stale final lookup', async () => {
    vi.useFakeTimers()
    const { saver, downloads, clean, change } = setup(active)
    const onProgress = vi.fn<(loaded: number, total: number) => void>()
    const result = saver.saveBlob(blob, 'draft.txt', { onProgress })

    await vi.advanceTimersByTimeAsync(0)
    downloads.search.mockResolvedValueOnce([
      { ...active, filename: '/tmp/draft.part', fileSize: 1, bytesReceived: 1 },
    ])
    change('complete')
    await expect(result).resolves.toStrictEqual({
      status: 'completed',
      downloadId: 1,
      suggestedFilename: 'draft.txt',
    })
    expect(onProgress).not.toHaveBeenCalled()
    clean()
  })

  it.each<[string, () => Promise<DownloadItem[]>]>([
    ['fails', () => Promise.reject(new Error('metadata'))],
    ['returns no records', () => Promise.resolve([])],
    [
      'returns stale data',
      () => Promise.resolve([{ ...active, error: 'NETWORK_FAILED' }]),
    ],
    [
      'returns a null Firefox interruption reason',
      () => Promise.resolve([{ id: 1, state: 'interrupted', error: null }]),
    ],
    [
      'omits the reason',
      () => Promise.resolve([{ id: 1, state: 'interrupted' }]),
    ],
  ])(
    'waits for a delayed cancellation when the lookup %s',
    async (_, lookup) => {
      vi.useFakeTimers()
      const { saver, downloads, clean, onError } = setup(active)
      const result = saver.saveBlob(blob).catch((error: unknown) => error)

      await vi.advanceTimersByTimeAsync(0)
      downloads.search.mockImplementationOnce(lookup)
      downloads.onChanged.emit({ id: 1, state: { current: 'interrupted' } })
      downloads.onChanged.emit({ id: 1, error: { current: '' } })
      await vi.advanceTimersByTimeAsync(5)
      expect(onError).not.toHaveBeenCalled()
      expect(downloads.onChanged.listeners.size).toBe(1)
      downloads.onChanged.emit({ id: 1, error: { current: 'USER_CANCELED' } })
      await expect(result).resolves.toMatchObject({
        code: 'USER_CANCELED',
        reason: 'USER_CANCELED',
        downloadId: 1,
      })
      expect(onError).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      clean()
    },
  )

  it.each(['before ID', 'during lookup'])(
    'accepts a separate error after interruption %s',
    async timing => {
      vi.useFakeTimers()
      const { saver, downloads, clean, onError } = setup(active)
      const pending = createDeferred<number>()

      downloads.download.mockReturnValueOnce(pending.promise)
      const result = saver.saveBlob(blob).catch((error: unknown) => error)

      await assignDownloadId(timing, pending.resolve)
      downloads.search.mockRejectedValue(new Error('metadata'))
      downloads.onChanged.emit({ id: 1, state: { current: 'interrupted' } })
      downloads.onChanged.emit({ id: 2, error: { current: 'NETWORK_FAILED' } })
      downloads.onChanged.emit({ id: 1, error: { current: 'USER_CANCELED' } })
      pending.resolve(1)
      expect(await result).toMatchObject({
        code: 'USER_CANCELED',
        reason: 'USER_CANCELED',
        downloadId: 1,
      })
      expect(onError).toHaveBeenCalledTimes(1)
      expect(vi.getTimerCount()).toBe(0)
      clean()
    },
  )
})

it.each([
  ['abort', 0, 'stop'],
  ['timeout', 50, expect.objectContaining({ code: 'TIMEOUT' }) as unknown],
] as const)(
  'releases the URL after %s when the first record stays active and the terminal event is lost',
  async (_, delay, expected) => {
    vi.useFakeTimers()
    const { saver, downloads, clean, objectURL, onError, onComplete } =
      setup(active)
    const controller = new AbortController()
    const onProgress = vi.fn<(loaded: number, total: number) => void>()

    await saver.saveBlob(blob, undefined, {
      waitForCompletion: false,
      signal: controller.signal,
      timeout: 50,
      onProgress,
    })
    await vi.advanceTimersByTimeAsync(delay)
    controller.abort('stop')
    await vi.advanceTimersByTimeAsync(0)
    expect(objectURL.revokeObjectURL).not.toHaveBeenCalled()
    downloads.search.mockResolvedValueOnce([{ ...done, bytesReceived: 10 }])
    await vi.advanceTimersByTimeAsync(500)
    expect(downloads.cancel).toHaveBeenCalledExactlyOnceWith(1)
    expect(onError).toHaveBeenCalledExactlyOnceWith(expected)
    expect(onComplete).not.toHaveBeenCalled()
    expect(onProgress).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    clean()
  },
)
