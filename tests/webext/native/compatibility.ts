import type { browser as wxt } from '@wxt-dev/browser'
import type { WebExtensionDownloadApi } from 'tinysaver/webext'
import type polyfill from 'webextension-polyfill'

type Compatible<Api extends WebExtensionDownloadApi> = Api

export type NativeDownloads = [
  Compatible<typeof browser.downloads>,
  Compatible<typeof wxt.downloads>,
  Compatible<typeof polyfill.downloads>,
]
