import { DOWNLOAD_PHASE } from '../constants'
import {
  createAbortError,
  throwIfAborted,
  toError,
  withTimeoutSignal,
} from '../shared/abort'
import type { DownloadOptions } from '../types'
import { clickUrlAnchor } from './dom'
import { reportDownloadError } from './lifecycle'

/**
 * Saves a successful GET response within the existing download lifecycle.
 *
 * @param blob - Validated response body.
 * @param name - Suggested filename for the Blob.
 * @param options - Settings for the active download.
 * @returns The pending save, or `undefined` for synchronous completion.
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
   *
   * @param url - Remote URL to probe.
   * @param options - Request settings and cancellation signal.
   * @returns Whether the browser can read the response.
   */
  checkCors: (url: string, options: DownloadOptions) => Promise<boolean>
  /**
   * Transfer the URL by GET, report progress, and save the resulting Blob.
   *
   * @param url - Remote URL to fetch.
   * @param name - Suggested filename for the Blob.
   * @param options - Request settings and download callbacks.
   * @returns A promise that settles after transfer and saving.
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
 * @returns A promise that resolves to `true` for a successful CORS response,
 * resolves to `false` for other responses or network failures, and rejects
 * with an `AbortError` on cancellation.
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
    // Returning false triggers navigation, so cancellation must reject even
    // when the signal carries a custom abort reason.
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
 * @param request - Completed GET request with a Blob response type.
 * @returns The response Blob for a successful HTTP status (200–299).
 * @throws An error for a non-2xx status or missing Blob content.
 */
function getResponseBlob(request: XMLHttpRequest): Blob {
  // XHR also fires load for HTTP error responses.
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
 * @param url - Remote URL to fetch.
 * @param options - Fetch headers and credentials to apply to the request.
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

    let request: XMLHttpRequest

    /**
     * Forwards cancellation from the effective signal to the GET request.
     */
    const abortRequest = () => request.abort()
    /**
     * Releases the request timeout and detaches the abort listener.
     */
    const cleanupRequest = () => {
      cleanup()
      signal?.removeEventListener('abort', abortRequest)
    }

    /**
     * Reports transferred bytes and aborts if the observer throws.
     *
     * @param event - GET progress with an optional total byte count.
     */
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

    /**
     * Validates the response and settles the transfer with the save result.
     */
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

    try {
      throwIfAborted(signal)
      request = createRequest(url, options)
      signal?.addEventListener('abort', abortRequest, { once: true })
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
    } catch (error) {
      // Synchronous setup and send failures bypass the XHR event handlers.
      cleanupRequest()
      reject(toError(error))
    }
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
    // Reuse the outer deadline across the probe, GET, and delayed click.
    timeout: 0,
    ...(signal ? { signal } : {}),
  }

  try {
    throwIfAborted(signal)

    // Handle direct navigation before skipHead so it bypasses both requests.
    if (requestOptions.navigateDirectly === true) {
      await openRemoteUrl(url, requestOptions)

      return
    }

    let useGet = requestOptions.skipHead

    if (useGet !== true) {
      requestOptions.onPhaseChange?.(DOWNLOAD_PHASE.probing)
      useGet = await dependencies.checkCors(url, requestOptions)
      throwIfAborted(signal)
    }

    if (useGet) {
      requestOptions.onPhaseChange?.(DOWNLOAD_PHASE.downloading)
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
 * Opens the URL in a new tab on request or after a failed CORS probe.
 * With `disableClick` enabled, completion callbacks still run without navigation.
 *
 * @param url - Remote URL to open.
 * @param requestOptions - Click settings, abort signal, and lifecycle callbacks.
 * @returns A promise that resolves after the completion callbacks run, without
 * waiting for the page to load. It rejects if the click is aborted or fails,
 * or if a callback throws.
 */
async function openRemoteUrl(url: string, requestOptions: DownloadOptions) {
  const anchor = document.createElement('a')

  anchor.href = url
  anchor.target = '_blank'
  anchor.rel = 'noopener'

  if (requestOptions.disableClick !== true) {
    await clickUrlAnchor(anchor, requestOptions)
  }

  requestOptions.onPhaseChange?.(DOWNLOAD_PHASE.completed)
  requestOptions.onComplete?.()
}
