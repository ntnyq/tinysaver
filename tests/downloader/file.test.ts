import { assert, describe, expect, it, vi } from 'vitest'
import { FileDownloader } from '../../src/downloader/file'

describe('FileDownloader', () => {
  it('should create instance', () => {
    const downloader = new FileDownloader()

    expect(downloader).toBeInstanceOf(FileDownloader)
  })

  it.each(['save', 'saveAsync', 'saveText', 'saveJSON', 'saveCanvas'])(
    'should have a %s method',
    method => {
      expect(new FileDownloader()).toHaveProperty(method, expect.any(Function))
    },
  )

  it.each(['save', 'saveText', 'saveJSON'] as const)(
    '%s should call onStart exactly once',
    method => {
      const downloader = new FileDownloader()
      const onStart = vi.fn<() => void>()
      const options = { onStart, disableClick: true }
      const actions = {
        save: () => downloader.save(new Blob(['test']), 'test.txt', options),
        saveText: () => downloader.saveText('hello', 'test.txt', options),
        saveJSON: () => downloader.saveJSON({ a: 1 }, 'data.json', options),
      }

      actions[method]()
      expect(onStart).toHaveBeenCalledExactlyOnceWith()
    },
  )

  it('saveText should forward blob with correct mime type and content', async () => {
    const downloader = new FileDownloader()
    const spy = vi.spyOn(downloader, 'save').mockReturnValue(undefined)

    downloader.saveText('hello', 'greeting.txt')

    expect(spy).toHaveBeenCalledTimes(1)
    const call = spy.mock.calls[0]

    assert(call)
    const [blob, filename, options] = call

    assert(blob instanceof Blob)

    expect(filename).toBe('greeting.txt')
    expect(options?.autoBom).toBe(true)
    expect(blob.type).toBe('text/plain;charset=utf-8')
    const text = await blob.text()

    expect(text).toBe('hello')
  })

  it.each([
    { kind: 'numeric', space: 2, expected: '{\n  "a": 1\n}' },
    { kind: 'string', space: '\t', expected: '{\n\t"a": 1\n}' },
  ])(
    'saveJSON should use $kind indentation and enable autoBom',
    async ({ space, expected }) => {
      const downloader = new FileDownloader()
      const spy = vi.spyOn(downloader, 'save').mockReturnValue(undefined)

      downloader.saveJSON({ a: 1 }, 'data.json', { space })

      expect(spy).toHaveBeenCalledTimes(1)
      const call = spy.mock.calls[0]

      assert(call)
      const [blob, filename, options] = call

      assert(blob instanceof Blob)
      expect(filename).toBe('data.json')
      expect(options?.autoBom).toBe(true)
      expect(blob.type).toBe('application/json;charset=utf-8')
      await expect(blob.text()).resolves.toBe(expected)
    },
  )

  it('saveJSON should reject values that do not serialize to JSON', () => {
    const downloader = new FileDownloader()
    const onError = vi.fn<(error: Error) => void>()

    expect(() =>
      downloader.saveJSON(undefined, 'invalid.json', {
        disableClick: true,
        onError,
      }),
    ).toThrow('Failed to serialize data as JSON')

    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('saveJSON should report serialization exceptions', () => {
    const downloader = new FileDownloader()
    const onError = vi.fn<(error: Error) => void>()
    const data: { self?: unknown } = {}

    data.self = data

    expect(() =>
      downloader.saveJSON(data, 'circular.json', {
        disableClick: true,
        onError,
      }),
    ).toThrow('circular')

    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('saveCanvas should pass defaults into toBlob and save result', () => {
    const downloader = new FileDownloader()
    const blob = new Blob(['image'], { type: 'image/png' })
    const toBlob = vi.fn<HTMLCanvasElement['toBlob']>(
      (cb: BlobCallback, type?: string, quality?: number) => {
        cb(blob)
        expect(type).toBe('image/png')
        expect(quality).toBeCloseTo(0.92)
      },
    )
    const canvas = document.createElement('canvas')

    canvas.toBlob = toBlob
    const saveSpy = vi.spyOn(downloader, 'save').mockReturnValue(undefined)

    downloader.saveCanvas(canvas, 'image.png')

    expect(toBlob).toHaveBeenCalledTimes(1)
    expect(saveSpy).toHaveBeenCalledWith(blob, 'image.png', undefined)
  })

  it('should emit phase callbacks in blob save flow', () => {
    const downloader = new FileDownloader()
    const phases: string[] = []

    downloader.save(new Blob(['x']), 'x.txt', {
      disableClick: true,
      onPhaseChange: phase => phases.push(phase),
    })
    expect(phases).toStrictEqual(['saving', 'completed'])
  })
})
