// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { saveAs, saveAsAsync } from '../src'
import { saveStream } from '../src/stream'

it('imports both ESM entries without browser globals', () => {
  expect(typeof window).toBe('undefined')
  expect(saveAs).toBeTypeOf('function')
  expect(saveStream).toBeTypeOf('function')
})

it('reports missing browser APIs before starting a save', async () => {
  const message = 'tinysaver requires a browser window and document'
  const onError = vi.fn<(error: Error) => void>()
  const onStart = vi.fn<() => void>()
  const options = { onError, onStart }

  expect(() => saveAs(new Blob(['hello']), 'hello.txt', options)).toThrow(
    message,
  )
  expect(onError).toHaveBeenCalledExactlyOnceWith(new Error(message))
  onError.mockClear()
  await expect(saveAsAsync('/file', 'file', options)).rejects.toThrow(message)
  expect(onError).toHaveBeenCalledExactlyOnceWith(new Error(message))
  expect(onStart).not.toHaveBeenCalled()
})

it('imports the extension entry and saves existing URLs without a DOM', async () => {
  const { saveBlobUrl } = await import('../src/webext')

  vi.stubGlobal('browser', {
    downloads: {
      download: () => Promise.resolve(1),
      search: () => Promise.resolve([{ id: 1, state: 'complete' }]),
      cancel: () => Promise.resolve(),
      onChanged: {
        addListener: () => undefined,
        removeListener: () => undefined,
      },
    },
  })
  await expect(saveBlobUrl('blob:null/id')).resolves.toMatchObject({
    status: 'completed',
  })
})
