import { createDeferred } from '@ntnyq/utils'
import {
  createWebExtensionSaver,
  saveBlobUrl,
  WebExtensionSaveError,
} from 'tinysaver/webext'
import type {
  WebExtensionDownloadApi,
  WebExtensionSaveResult,
} from 'tinysaver/webext'

interface ExtensionApi {
  downloads: {
    download(options: {
      url: string
      filename: string
      saveAs: boolean
    }): Promise<number>
  }
}

declare const browser:
  | (ExtensionApi & { downloads: WebExtensionDownloadApi })
  | undefined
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

async function checkFirefoxCancellation() {
  if (
    location.protocol !== 'moz-extension:' ||
    typeof browser === 'undefined'
  ) {
    return
  }

  const { downloads } = browser
  const saver = createWebExtensionSaver({
    downloads,
    saveAs: false,
    timeout: 10000,
  })
  const file = new Blob([new Uint8Array(64 * 1024 * 1024)])
  const started = createDeferred<number>()

  async function cancelAfterProgress(id: number): Promise<number> {
    const [item] = await downloads.search({ id })

    if (item?.state !== 'in_progress') {
      throw new Error('Download ended before native cancellation')
    }

    const received = item.bytesReceived ?? 0

    if (received <= 0) {
      return cancelAfterProgress(id)
    }

    await downloads.cancel(id)

    return received
  }

  const save = saver.saveBlob(file, 'native-cancel.bin', {
    onDownloadStarted: started.resolve,
  })
  const id = await Promise.race([started.promise, save])

  if (typeof id !== 'number') {
    throw new Error('Download completed before ID assignment')
  }

  const [received, result] = await Promise.all([
    cancelAfterProgress(id),
    save.catch((error: unknown) => error),
  ])

  if (
    !(result instanceof WebExtensionSaveError) ||
    result.code !== 'USER_CANCELED'
  ) {
    throw new Error(JSON.stringify({ received, result }))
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

  await checkFirefoxCancellation()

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
