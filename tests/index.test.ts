import { describe, expect, expectTypeOf, it } from 'vitest'
import * as rootApi from '../src'
import { saveStream, StreamDownloader } from '../src/stream'

describe('api exports', () => {
  it('should export the phases reported by onPhaseChange', () => {
    expect(rootApi.DOWNLOAD_PHASE).toStrictEqual({
      probing: 'probing',
      downloading: 'downloading',
      saving: 'saving',
      completed: 'completed',
      error: 'error',
      aborted: 'aborted',
    })
    expectTypeOf<rootApi.DownloadPhase>().toEqualTypeOf<
      'probing' | 'downloading' | 'saving' | 'completed' | 'error' | 'aborted'
    >()
  })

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
