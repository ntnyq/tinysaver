// Vitest cannot extract Blob bytes from jsdom 31. Use Node's matching Blob,
// File and URL implementations so object URLs retain the actual file data.
import { Blob, File } from 'node:buffer'
import { URL } from 'node:url'
import { afterEach, vi } from 'vitest'

Object.assign(globalThis, { Blob, File, URL })

afterEach(() => {
  delete window.showSaveFilePicker
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
