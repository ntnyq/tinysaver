import { saveBlobUrl } from 'tinysaver/webext'
import type { WebExtensionCompletedResult } from 'tinysaver/webext'

declare const chrome: {
  tabs: { create(options: { url: string }): void }
  runtime: {
    onInstalled: { addListener(listener: () => void): void }
    onMessage: {
      addListener(
        listener: (
          url: string,
          sender: unknown,
          respond: (
            result: WebExtensionCompletedResult | { error: string },
          ) => void,
        ) => boolean,
      ): void
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.tabs.create({ url: 'check.html' })
})
chrome.runtime.onMessage.addListener((url, sender, respond) => {
  saveBlobUrl(url, 'hello.txt', { saveAs: false, timeout: 10000 }).then(
    respond,
    (error: unknown) => respond({ error: String(error) }),
  )

  return true
})
