import { describe, expect, it } from 'vitest'
import * as rootApi from '../src'
import { saveStream, StreamDownloader } from '../src/stream'

describe('api exports', () => {
  it.each([
    'saveAs',
    'saveAsAsync',
    'saveText',
    'saveJSON',
    'saveCanvas',
  ] satisfies (keyof typeof rootApi)[])(
    'should export %s from the default entry',
    name => {
      expect(rootApi).toHaveProperty(name, expect.any(Function))
    },
  )

  it('should keep stream APIs out of the default entry', () => {
    expect(rootApi).not.toHaveProperty('saveStream')
    expect(rootApi).not.toHaveProperty('StreamDownloader')
    expect(rootApi.FileDownloader.prototype).not.toHaveProperty('saveStream')
  })

  it('should export stream APIs from the stream entry', () => {
    expect(saveStream).toBeInstanceOf(Function)
    expect(StreamDownloader).toBeInstanceOf(Function)
  })
})
