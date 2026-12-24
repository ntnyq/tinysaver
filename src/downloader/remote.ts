import {
  createAbortError,
  throwIfAborted,
  toError,
  withTimeoutSignal,
} from '../shared/abort'
import type { DownloadOptions } from '../types'
import { clickAfterDelay } from './dom'
import { reportDownloadError } from './lifecycle'

/**
 * Saves a successful GET response within the existing download lifecycle.
 */
type SaveRemoteBlob = (
  blob: Blob,
  name: string,
  options: DownloadOptions,
) => Promise<void> | void

/**
 * Dependencies used to probe and transfer a remote URL.
 *
 * Keeping these operations injectable lets the downloader coordinate callbacks.
 */
export interface RemoteDownloadDependencies {
  /**
   * Probe whether the browser can read the cross-origin response.
   */
  checkCors: (url: string, options: DownloadOptions) => Promise<boolean>
  /**
   * Transfer the URL by GET, report progress, and save the resulting Blob.
   */
  downloadWithProgress: (
    url: string,
    name: string,
    options: DownloadOptions,
  ) => Promise<void>
}

/**
 * Checks whether a remote URL permits a CORS response.
 *
 * @param url - Remote URL to probe with a HEAD request.
 * @param options - Fetch, signal, and timeout-related download options.
 * @returns Whether the response is successful and explicitly CORS-enabled.
 */
export async function checkCors(
  url: string,
  options: DownloadOptions,
): Promise<boolean> {
  try {
    const response = await fetch(url, {
      ...options.fetchOptions,
      method: 'HEAD',
      mode: 'cors',
      signal: options.signal ?? null,
    })

    return response.ok && response.type === 'cors'
  } catch (error) {
    if (
      options.signal?.aborted === true ||
      (error instanceof Error && error.name === 'AbortError')
    ) {
      throw createAbortError()
    }

    return false
  }
}

/**
 * Validates the completed request before handing its content to the saver.
 *
 * @returns The response Blob for a successful HTTP status (200–299).
 * @throws An error for a non-2xx status or missing Blob content.
 */
function getResponseBlob(request: XMLHttpRequest): Blob {
  if (request.status < 200 || request.status >= 300) {
    throw new Error(`Failed to download: ${request.statusText}`)
  }

  if (!(request.response instanceof Blob)) {
    throw new Error('Remote download did not return Blob content')
  }

  return request.response
}

/**
 * Configures a Blob GET with the caller's headers and credential preference.
 *
 * @returns An unsent request so progress and abort handlers can be attached.
 */
function createRequest(url: string, options: DownloadOptions) {
  const headers = new Headers(options.fetchOptions?.headers)
  const request = new XMLHttpRequest()

  request.open('GET', url, true)
  request.responseType = 'blob'
  request.withCredentials = options.fetchOptions?.credentials === 'include'
  headers.forEach((value, headerName) =>
    request.setRequestHeader(headerName, value),
  )

  return request
}

/**
 * Downloads a remote URL through XMLHttpRequest with progress reporting.
 *
 * @param url - Remote URL to transfer.
 * @param name - Filename used when saving the received Blob.
 * @param options - Download progress, signal, and timeout options.
 * @param saveBlob - Callback that delegates the received Blob to the saver.
 * @returns A promise that settles after the received Blob has been saved.
 */
export function downloadWithProgress(
  url: string,
  name: string,
  options: DownloadOptions,
  saveBlob: SaveRemoteBlob,
) {
  return new Promise<void>((resolve, reject) => {
    const { signal, cleanup } = withTimeoutSignal(options)

    if (signal?.aborted === true) {
      cleanup()
      reject(createAbortError())

      return
    }

    const request = createRequest(url, options)
    const abortRequest = () => request.abort()
    const cleanupRequest = () => {
      cleanup()
      signal?.removeEventListener('abort', abortRequest)
    }

    signal?.addEventListener('abort', abortRequest, { once: true })

    function onProgress(event: ProgressEvent) {
      try {
        options.onProgress?.(
          event.loaded,
          event.lengthComputable ? event.total : 0,
        )
      } catch (error) {
        cleanupRequest()
        request.removeEventListener('load', onLoad)
        request.removeEventListener('progress', onProgress)
        // Preserve the callback failure before abort emits an AbortError.
        reject(toError(error))
        request.abort()
      }
    }

    function onLoad() {
      cleanupRequest()

      try {
        Promise.resolve(saveBlob(getResponseBlob(request), name, options)).then(
          resolve,
          reject,
        )
      } catch (error) {
        reject(toError(error))
      }
    }

    request.addEventListener('progress', onProgress)
    request.addEventListener('load', onLoad)
    request.addEventListener('error', () => {
      cleanupRequest()
      reject(new Error('Network error occurred during download'))
    })
    request.addEventListener('abort', () => {
      cleanupRequest()
      reject(createAbortError())
    })
    request.send()
  })
}

/**
 * Coordinates remote URL probing, progressive transfer, and browser fallback.
 *
 * @param url - Remote URL being saved.
 * @param name - Suggested filename for the download.
 * @param options - Download lifecycle and request options.
 * @param dependencies - Injectable remote transport operations.
 * @returns A promise that settles after saving the Blob or a fallback click,
 * and rejects when probing, transfer, callbacks, or cancellation fail.
 */
export async function downloadRemoteUrl(
  url: string,
  name: string,
  options: DownloadOptions,
  dependencies: RemoteDownloadDependencies,
) {
  const { signal, cleanup } = withTimeoutSignal(options)
  const requestOptions: DownloadOptions = {
    ...options,
    timeout: 0,
    ...(signal ? { signal } : {}),
  }

  try {
    throwIfAborted(signal)

    let useGet = requestOptions.skipHead

    if (useGet !== true) {
      requestOptions.onPhaseChange?.('probing')
      useGet = await dependencies.checkCors(url, requestOptions)
    }

    if (useGet) {
      requestOptions.onPhaseChange?.('downloading')
      await dependencies.downloadWithProgress(url, name, requestOptions)
    } else {
      await openRemoteUrl(url, requestOptions)
    }
  } catch (error) {
    throw reportDownloadError(error, requestOptions)
  } finally {
    cleanup()
  }
}

/**
 * Opens the URL in a new tab when the CORS probe fails.
 */
async function openRemoteUrl(url: string, requestOptions: DownloadOptions) {
  const anchor = document.createElement('a')

  anchor.href = url
  anchor.target = '_blank'
  anchor.rel = 'noopener'

  if (requestOptions.disableClick !== true) {
    await clickAfterDelay(anchor, requestOptions)
  }

  requestOptions.onPhaseChange?.('completed')
  requestOptions.onComplete?.()
}
