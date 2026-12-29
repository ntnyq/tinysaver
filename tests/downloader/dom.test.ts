import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { FileDownloader } from '../../src/downloader/file'
import { observeResult } from '../helpers/async'

describe('download links', () => {
  it('rejects JavaScript URLs before navigation', async () => {
    const click = vi
      .spyOn(HTMLElement.prototype, 'dispatchEvent')
      .mockReturnValue(true)
    const onError = vi.fn<(error: Error) => void>()

    await expect(
      new FileDownloader().saveAsync(' JavaScript:void(0)', 'file', {
        navigateDirectly: true,
        onError,
      }),
    ).rejects.toThrow('JavaScript URLs cannot be downloaded')
    expect(onError).toHaveBeenCalledExactlyOnceWith(expect.any(TypeError))
    expect(click).not.toHaveBeenCalled()
  })

  it('should open a Blob in a new tab without forcing a download', () => {
    const downloader = new FileDownloader()
    const createElement = vi.spyOn(document, 'createElement')

    downloader.save(new Blob(['content']), 'content.txt', {
      disableClick: true,
      openInNewTab: true,
    })

    const anchor: unknown = createElement.mock.results[0]?.value

    assert(anchor instanceof HTMLAnchorElement)

    expect(anchor.download).toBe('')
    expect(anchor.target).toBe('_blank')
    createElement.mockRestore()
  })

  it('revokes a Blob URL on the next timer turn with a zero revoke timeout', async () => {
    vi.useFakeTimers()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')

    await new FileDownloader().saveAsync(new Blob(['x']), 'x.txt', {
      disableClick: true,
      revokeTimeout: 0,
    })

    expect(revoke).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(0)
    expect(revoke).toHaveBeenCalledExactlyOnceWith(
      createObjectURL.mock.results[0]?.value,
    )
  })

  it('revokes a Blob URL when its delayed click is cancelled', async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const click = vi.spyOn(HTMLElement.prototype, 'dispatchEvent')
    const result = observeResult(
      new FileDownloader().saveAsync(new Blob(['x']), 'x.txt', {
        clickDelay: 50,
        revokeTimeout: 5,
        signal: controller.signal,
      }),
    )

    controller.abort()
    await vi.advanceTimersByTimeAsync(5)

    await expect(result).resolves.toBe('AbortError')
    expect(click).not.toHaveBeenCalled()
    expect(revoke).toHaveBeenCalledTimes(1)
  })

  it('keeps a Blob URL alive until the delayed click and revokes it afterward', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('MouseEvent', Event)
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const click = vi
      .spyOn(HTMLElement.prototype, 'dispatchEvent')
      .mockImplementation(() => {
        expect(revoke).not.toHaveBeenCalled()

        return true
      })
    const result = observeResult(
      new FileDownloader().saveAsync(new Blob(['x']), 'x.txt', {
        clickDelay: 50,
        revokeTimeout: 5,
      }),
    )

    await vi.advanceTimersByTimeAsync(50)

    await expect(result).resolves.toBe('completed')
    expect(click).toHaveBeenCalledTimes(1)
    expect(revoke).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5)
    expect(revoke).toHaveBeenCalledTimes(1)
  })
})

describe('caller-provided URLs', () => {
  beforeEach(() => {
    vi.stubGlobal('MouseEvent', Event)
  })

  it.each(['/report.csv', `blob:${location.origin}/report`])(
    'clicks %s before returning',
    async url => {
      const click = vi
        .spyOn(HTMLAnchorElement.prototype, 'dispatchEvent')
        .mockReturnValue(true)
      const revoke = vi.spyOn(URL, 'revokeObjectURL')
      const saved = new FileDownloader().saveAsync(url, 'report.csv')

      expect(click).toHaveBeenCalledTimes(1)
      await saved
      expect(revoke).not.toHaveBeenCalled()
    },
  )

  it('waits for an explicit delay before clicking a same-origin URL', async () => {
    vi.useFakeTimers()
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'dispatchEvent')
      .mockReturnValue(true)
    const saved = new FileDownloader().saveAsync('/report.csv', 'report.csv', {
      clickDelay: 50,
    })

    await vi.advanceTimersByTimeAsync(49)
    expect(click).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await saved
    expect(click).toHaveBeenCalledTimes(1)
  })

  it('navigates synchronously even when skipHead is also enabled', async () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'dispatchEvent')
      .mockReturnValue(true)
    const probe = vi.spyOn(globalThis, 'fetch')
    const get = vi.spyOn(XMLHttpRequest.prototype, 'send')
    const phases: string[] = []
    const saved = new FileDownloader().saveAsync(
      'https://files.example/report',
      'report',
      {
        navigateDirectly: true,
        skipHead: true,
        onPhaseChange: phase => phases.push(phase),
      },
    )

    expect(click).toHaveBeenCalledTimes(1)
    await saved
    expect(phases).toStrictEqual(['completed'])
    expect(probe).not.toHaveBeenCalled()
    expect(get).not.toHaveBeenCalled()
  })

  it('cancels delayed direct navigation before dispatch', async () => {
    const controller = new AbortController()
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'dispatchEvent')
      .mockReturnValue(true)
    const saved = new FileDownloader().saveAsync(
      'https://files.example/report',
      'report',
      {
        navigateDirectly: true,
        clickDelay: 50,
        signal: controller.signal,
      },
    )

    controller.abort()
    await expect(saved).rejects.toMatchObject({ name: 'AbortError' })
    expect(click).not.toHaveBeenCalled()
  })
})
