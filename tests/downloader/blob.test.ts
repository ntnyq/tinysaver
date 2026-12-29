import { assert, describe, expect, it, vi } from 'vitest'
import { FileDownloader } from '../../src/downloader/file'
import { addBom } from '../../src/shared/blob'
import { mockSaveFilePicker } from '../helpers/fs'

describe('Blob normalization', () => {
  it.each([
    ['text/plain; charset="UTF-8"', 4],
    ['image/svg+xml; title="a;b"; charset=utf-8', 4],
    ['text/plain; charset=utf-8x', 1],
    ['text/plain; x-charset=utf-8', 1],
    ['text/plain; title="a;charset=utf-8;b"', 1],
    ['application/json; charset=utf-8', 1],
  ] as const)('checks the charset parameter of %s', (type, size) => {
    const blob = new Blob(['a'], { type })

    expect(addBom(blob, { autoBom: true }).size).toBe(size)
  })

  it('should add BOM only when requested', async () => {
    const blob = new Blob(['hello'], { type: 'text/plain;charset=utf-8' })
    const withBom = addBom(blob, { autoBom: true })
    const withoutBom = addBom(blob, {
      autoBom: false,
    })

    expect(withBom).toBeInstanceOf(Blob)
    const bomBytes = new Uint8Array(await withBom.arrayBuffer())

    expect(bomBytes.slice(0, 3)).toStrictEqual(
      new Uint8Array([0xef, 0xbb, 0xbf]),
    )
    const noBomBytes = await withoutBom.arrayBuffer()

    expect(noBomBytes.byteLength).toBe(blob.size)
  })

  it('should use default filename when not provided', () => {
    const downloader = new FileDownloader()
    const createElement = vi.spyOn(document, 'createElement')

    downloader.save(new Blob(['x']), undefined, { disableClick: true })

    const anchor: unknown = createElement.mock.results[0]?.value

    assert(anchor instanceof HTMLAnchorElement)

    expect(anchor).toBeInstanceOf(HTMLAnchorElement)
    expect(anchor.download).toBe('download')
    createElement.mockRestore()
  })

  it('should use a File name when no filename is provided', async () => {
    const downloader = new FileDownloader()
    const showSaveFilePicker = mockSaveFilePicker()

    await new Promise<void>((resolve, reject) => {
      downloader.save(new File(['content'], 'original.txt'), undefined, {
        onComplete: resolve,
        onError: reject,
        preferFileSystemAccess: true,
      })
    })

    expect(showSaveFilePicker).toHaveBeenCalledWith({
      suggestedName: 'original.txt',
    })
  })
})
