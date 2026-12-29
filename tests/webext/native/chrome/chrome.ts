import type { WebExtensionDownloadApi } from 'tinysaver/webext'

type Compatible<Api extends WebExtensionDownloadApi> = Api

export type ChromeDownloads = Compatible<typeof chrome.downloads>
