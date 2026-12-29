import { saveAs } from 'tinysaver'
import { saveStream } from 'tinysaver/stream'

for (const name of ['window', 'document', 'browser', 'chrome']) {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    get() {
      throw new Error(`Unexpected access to ${name} during import`)
    },
  })
}

const { createWebExtensionSaver, saveBlob, saveBlobUrl } =
  await import('tinysaver/webext')

for (const entry of [
  saveAs,
  saveStream,
  createWebExtensionSaver,
  saveBlob,
  saveBlobUrl,
]) {
  if (typeof entry !== 'function') {
    throw new TypeError('Missing public save function')
  }
}
