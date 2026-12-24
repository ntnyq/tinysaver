import { assert, describe, expect, it, vi } from 'vitest'
import { FileDownloader } from '../../src/downloader/file'
import { observeResult } from '../helpers/async'

describe('download links', () => {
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
