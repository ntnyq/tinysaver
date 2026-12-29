import { createWebExtensionSaver, saveBlobUrl } from 'tinysaver/webext'
import type { WebExtensionSaveResult } from 'tinysaver/webext'

interface ExtensionApi {
  downloads: {
    download(options: {
      url: string
      filename: string
      saveAs: boolean
    }): Promise<number>
  }
}

declare const browser: ExtensionApi | undefined
declare const chrome: ExtensionApi & {
  runtime: {
    sendMessage(
      url: string,
    ): Promise<WebExtensionSaveResult | { error: string }>
  }
}

function checkFiles(
  first: WebExtensionSaveResult,
  second: WebExtensionSaveResult,
  file: File,
) {
  if (
    first.status !== 'completed' ||
    first.filename !== file.name ||
    first.size !== file.size ||
    second.status !== 'completed' ||
    second.filename === file.name ||
    second.filename === undefined ||
    second.filename === '' ||
    second.path?.endsWith(second.filename) !== true
  ) {
    throw new Error(JSON.stringify({ first, second }))
  }
}

async function check() {
  const revoked: string[] = []
  const saver = createWebExtensionSaver({
    objectURL: {
      createObjectURL: blob => URL.createObjectURL(blob),
      revokeObjectURL(url) {
        revoked.push(url)
        URL.revokeObjectURL(url)
      },
    },
    saveAs: false,
    timeout: 10000,
  })
  const file = new File(['hello'], 'hello.txt', { type: 'text/plain' })
  const first = await saver.saveBlob(file)
  const url = URL.createObjectURL(file)
  const second =
    location.protocol === 'chrome-extension:'
      ? await chrome.runtime.sendMessage(url)
      : await saveBlobUrl(url, file.name, {
          saveAs: false,
          timeout: 10000,
        })
  const text = await (await fetch(url)).text()

  URL.revokeObjectURL(url)
  const controller = new AbortController()
  const cancellation = saver
    .saveBlob(new Blob([new Uint8Array(16 * 1024 * 1024)]), 'cancel.bin', {
      signal: controller.signal,
      onDownloadStarted: () => controller.abort('local'),
    })
    .catch((reason: unknown) => reason)

  const [canceled, concurrent] = await Promise.all([
    cancellation,
    saver.saveBlobUrl(URL.createObjectURL(file), 'concurrent.txt', {
      revokeObjectURL: true,
    }),
  ])

  if ('error' in second) {
    throw new Error(second.error)
  }

  checkFiles(first, second, file)

  if (
    first.downloadId === second.downloadId ||
    text !== 'hello' ||
    canceled !== 'local' ||
    concurrent.filename !== 'concurrent.txt' ||
    revoked.length !== 3 ||
    new Set(revoked).size !== 3
  ) {
    throw new Error(JSON.stringify({ first, second, text, canceled, revoked }))
  }

  return 'ok'
}

const result = await check().catch((error: unknown) => ({
  error: String(error),
  code: error instanceof Error && 'code' in error ? error.code : undefined,
}))
const api = typeof browser === 'undefined' ? chrome : browser

await api.downloads.download({
  url: URL.createObjectURL(
    new Blob([JSON.stringify(result)], { type: 'application/json' }),
  ),
  filename: 'report.json',
  saveAs: false,
})
