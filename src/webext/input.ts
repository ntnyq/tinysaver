import {
  isBlob,
  isBoolean,
  isUndefined,
  isFile,
  isRecord,
  isFunction,
  isString,
  isURLString,
  isUUID,
  isWhitespaceString,
} from '@ntnyq/utils'
import { resolveFilename } from '../shared/blob'
import { WEB_EXTENSION_SAVE_ERROR_CODE as ERROR_CODE } from './constants'
import { WebExtensionSaveError } from './error'
import type { ObjectUrlAdapter, WebExtensionDownloadApi } from './types'

/**
 * Resolve the API lazily so importing this entry is safe during SSR.
 * @param injected - Explicit extension API, if supplied.
 * @returns The Promise-based download surface.
 */
export function resolveDownloadsApi(injected?: WebExtensionDownloadApi) {
  if (!isUndefined(injected)) {
    if (!isDownloadsApi(injected)) {
      throw new WebExtensionSaveError(ERROR_CODE.unsupported)
    }

    return injected
  }

  const api =
    getDownloadsApi(Reflect.get(globalThis, 'browser')) ??
    getDownloadsApi(Reflect.get(globalThis, 'chrome'))

  if (!api) {
    throw new WebExtensionSaveError(ERROR_CODE.unsupported)
  }

  return api
}

/**
 * Check the runtime surface without ambient browser declarations.
 * @param namespace - Global browser or chrome object.
 * @returns A usable API if the extension has downloads access.
 */
function getDownloadsApi(namespace: unknown) {
  const downloads = isRecord(namespace) ? namespace['downloads'] : undefined

  return isDownloadsApi(downloads) ? downloads : undefined
}

/**
 * Require both subscription and cleanup methods for each native event.
 * @param event - Required or optional download event supplied by the host.
 * @returns Whether the task can attach and remove its listener.
 */
function isDownloadEvent(event: unknown) {
  return (
    isRecord(event) &&
    isFunction(event['addListener']) &&
    isFunction(event['removeListener'])
  )
}

/**
 * Accept signals from other realms without relying on instanceof.
 * @param signal - Optional signal supplied by a caller.
 */
export function validateSignal(signal: unknown) {
  if (isUndefined(signal)) {
    return
  }

  if (
    !isRecord(signal) ||
    !isBoolean(signal['aborted']) ||
    !isFunction(signal['addEventListener']) ||
    !isFunction(signal['removeEventListener'])
  ) {
    throw new WebExtensionSaveError(ERROR_CODE.invalidArgument)
  }
}

/**
 * Check methods required for startup, observation and cancellation.
 * @param api - Candidate extension namespace.
 * @returns Whether the expected methods exist.
 */
function isDownloadsApi(api: unknown): api is WebExtensionDownloadApi {
  return (
    isRecord(api) &&
    isFunction(api['download']) &&
    isFunction(api['search']) &&
    isFunction(api['cancel']) &&
    isDownloadEvent(api['onChanged']) &&
    (isUndefined(api['onErased']) || isDownloadEvent(api['onErased']))
  )
}

/**
 * Check the serialized creator origin and opaque identifier without fetching
 * the resource. Only the browser can check whether the URL is still live.
 * @param url - Candidate object URL.
 * @returns Whether the URL has a supported object URL structure.
 */
function isBlobUrl(url: string) {
  if (!isURLString(url) || !/^blob:[^\s\\\p{Cc}]+$/iu.test(url)) {
    return false
  }

  const { pathname } = new URL(url)

  // Node uses a registry key in place of a serialized browser origin.
  if (pathname.startsWith('nodedata:')) {
    return isUUID(pathname.slice('nodedata:'.length))
  }

  const separator = pathname.lastIndexOf('/')
  const origin = pathname.slice(0, separator)
  const id = pathname.slice(separator + 1)

  if (separator < 1 || !id || /^\.{1,2}$/u.test(id)) {
    return false
  }

  // Opaque origins serialize as null. Local files can use file:///id.
  return (
    origin === 'null' ||
    origin === 'file://' ||
    (/^[a-z][\w+.-]*:\/\/[^/@]+$/iu.test(origin) && isURLString(origin))
  )
}

/**
 * Reject malformed URLs from callers and custom adapters before submission.
 * @param url - Candidate object URL.
 */
export function validateBlobUrl(url: string) {
  if (!isBlobUrl(url)) {
    throw new WebExtensionSaveError(ERROR_CODE.invalidBlobUrl)
  }
}

/**
 * Preserve relative paths and let the browser apply platform rules.
 * @param source - Blob, File or validated URL.
 * @param filename - Explicit relative destination.
 * @returns Suggested download path.
 */
export function resolveDownloadFilename(
  source: Blob | string,
  filename?: string,
) {
  const name = filename ?? resolveFilename(source, '')

  if (
    !isString(name) ||
    /^[a-z]:|\\|\p{Cc}/iu.test(name) ||
    name
      .split('/')
      .some(part => isWhitespaceString(part) || part === '.' || part === '..')
  ) {
    throw new WebExtensionSaveError(ERROR_CODE.invalidFilename)
  }

  return name
}

/**
 * Keep the selected entry point explicit for untyped callers.
 */
export type SaveInput = { blob: Blob } | { url: string }

/**
 * Validate the input before acquiring an object URL or submitting a download.
 * @param input - Source passed by the public entry point.
 * @returns A validated Blob, File or existing object URL.
 */
export function resolveSaveSource(input: SaveInput) {
  if ('url' in input) {
    if (!isString(input.url)) {
      throw new WebExtensionSaveError(ERROR_CODE.invalidArgument)
    }

    validateBlobUrl(input.url)

    return input.url
  }

  if (!isBlob(input.blob) && !isFile(input.blob)) {
    throw new WebExtensionSaveError(ERROR_CODE.invalidArgument)
  }

  return input.blob
}

/**
 * Require revocation support only when the library owns the URL.
 * @param injected - Optional adapter from the extension.
 * @returns The adapter responsible for the URL's lifetime.
 */
export function resolveObjectUrlAdapter(injected?: ObjectUrlAdapter) {
  const adapter: ObjectUrlAdapter = injected ?? URL

  if (!isFunction(adapter.revokeObjectURL)) {
    throw new WebExtensionSaveError(ERROR_CODE.objectUrlUnavailable)
  }

  return adapter
}

/**
 * Preserve synchronous and asynchronous URL creation errors as the cause.
 * @param adapter - URL owner.
 * @param blob - Bytes to expose to the browser.
 * @returns A candidate URL to validate after taking ownership.
 */
export async function createBlobUrl(adapter: ObjectUrlAdapter, blob: Blob) {
  try {
    return await adapter.createObjectURL(blob)
  } catch (cause) {
    throw new WebExtensionSaveError(ERROR_CODE.objectUrlUnavailable, { cause })
  }
}
