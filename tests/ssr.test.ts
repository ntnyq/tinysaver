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
