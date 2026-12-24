import { describe, expect, it, vi } from 'vitest'
import { downloader, saveAsAsync } from '../src'

describe('saveAsAsync', () => {
  it('forwards the download arguments and rejects with the original error', async () => {
    const error = new Error('remote failed')
    const save = vi.spyOn(downloader, 'saveAsync').mockRejectedValue(error)
    const url = 'https://example.com/fail.txt'
    const options = { skipHead: true }

    await expect(saveAsAsync(url, 'fail.txt', options)).rejects.toBe(error)
    expect(save).toHaveBeenCalledExactlyOnceWith(url, 'fail.txt', options)
  })
})
