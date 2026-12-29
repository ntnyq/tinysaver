import { isString } from '@ntnyq/utils'
import { DEFAULT_DOWNLOAD_OPTIONS, DOWNLOAD_PHASE } from '../constants'
import { createAbortError, throwIfAborted } from '../shared/abort'
import type { DownloadOptions } from '../types'

/**
 * Dispatches a bubbling, cancelable click on the download element.
 *
 * @param element - Target of the synthetic click.
 */
function clickElement(element: HTMLElement) {
  const event = new MouseEvent('click', {
    view: window,
    bubbles: true,
    cancelable: true,
  })

  element.dispatchEvent(event)
}

/**
 * Clicks an element after an abort-aware delay and always removes it afterward.
 *
 * @param element - Element receiving the synthetic click.
 * @param options - Download options containing delay and cancellation settings.
 * @returns A promise that rejects when the effective signal is aborted.
 */
function clickAfterDelay(element: HTMLElement, options: DownloadOptions) {
  const signal = options.signal

  if (signal?.aborted === true) {
    element.remove()

    return Promise.reject(createAbortError())
  }

  let abortHandler: (() => void) | null = null
  const delay = new Promise<void>((resolve, reject) => {
    const timeoutId = setTimeout(
      resolve,
      options.clickDelay ?? DEFAULT_DOWNLOAD_OPTIONS.clickDelay,
    )

    abortHandler = () => {
      clearTimeout(timeoutId)
      reject(createAbortError())
    }
    signal?.addEventListener('abort', abortHandler, { once: true })
  })

  return delay
    .then(() => {
      // Cancellation can occur between timer resolution and click dispatch.
      throwIfAborted(signal)

      return clickElement(element)
    })
    .finally(() => {
      if (abortHandler) {
        signal?.removeEventListener('abort', abortHandler)
      }

      element.remove()
    })
}

/**
 * Handles cross-origin URLs that require a CORS check or navigation.
 *
 * @param url - Cross-origin URL to save.
 * @param name - Suggested filename for a downloaded Blob.
 * @param options - Request settings and lifecycle callbacks.
 * @returns A promise that settles after the remote workflow finishes.
 */
type RemoteUrlDownload = (
  url: string,
  name: string,
  options: DownloadOptions,
) => Promise<void>

/**
 * Creates an anchor for navigation or a named download.
 *
 * @param name - Suggested filename when downloading in the current tab.
 * @param options - Settings that select a new tab or a named download.
 * @returns An anchor without an href, ready for a URL or Blob object URL.
 */
function createDownloadAnchor(
  name: string,
  options: DownloadOptions,
): HTMLAnchorElement {
  const anchor = document.createElement('a')

  anchor.rel = 'noopener'

  if (options.openInNewTab === true) {
    anchor.target = '_blank'
  } else {
    anchor.download = name
  }

  return anchor
}

/**
 * Dispatches a URL click in the caller's task unless a delay is requested.
 * Callers using a delay must keep the URL valid until the click.
 *
 * @param anchor - Link to a caller-provided URL.
 * @param options - Click delay and cancellation settings.
 * @returns A promise that resolves after dispatch and anchor removal, or
 * rejects on cancellation or dispatch failure.
 */
export async function clickUrlAnchor(
  anchor: HTMLAnchorElement,
  options: DownloadOptions,
) {
  if ((options.clickDelay ?? 0) > 0) {
    return clickAfterDelay(anchor, options)
  }

  try {
    throwIfAborted(options.signal)

    return clickElement(anchor)
  } finally {
    anchor.remove()
  }
}

/**
 * Saves a Blob or URL through an HTML anchor download workflow.
 *
 * @param source - Blob or URL to assign to the download anchor.
 * @param name - Filename exposed through the anchor download attribute.
 * @param options - Download lifecycle and browser behavior options.
 * @param downloadRemoteUrl - Remote URL workflow used for cross-origin sources.
 * @returns The pending save, or `undefined` for synchronous completion.
 * Remote failures are reported through the remote workflow's callbacks.
 * @throws A TypeError for JavaScript URLs.
 * @throws An `AbortError` if the signal is already aborted.
 */
export function saveWithDownloadAttribute(
  source: string | Blob,
  name: string,
  options: DownloadOptions,
  downloadRemoteUrl: RemoteUrlDownload,
) {
  throwIfAborted(options.signal)

  const anchor = createDownloadAnchor(name, options)

  if (isString(source)) {
    anchor.href = source

    // Check the browser-normalized scheme before any navigation fallback.
    if (anchor.protocol === 'javascript:') {
      throw new TypeError('JavaScript URLs cannot be downloaded')
    }

    // Data URLs have opaque origins but already contain the download bytes.
    if (anchor.protocol !== 'data:' && anchor.origin !== location.origin) {
      return downloadRemoteUrl(source, name, options).catch(() => {
        // The remote workflow already reported this lifecycle error.
      })
    }

    if (options.disableClick === true) {
      options.onPhaseChange?.(DOWNLOAD_PHASE.completed)
      options.onComplete?.()

      return undefined
    }

    return clickUrlAnchor(anchor, options).then(() => {
      options.onPhaseChange?.(DOWNLOAD_PHASE.completed)
      options.onComplete?.()

      return undefined
    })
  }

  options.onPhaseChange?.(DOWNLOAD_PHASE.saving)
  const objectUrl = URL.createObjectURL(source)

  anchor.href = objectUrl

  return saveObjectUrl(anchor, objectUrl, options)
}

/**
 * Schedules object URL cleanup even if the click fails or is cancelled.
 *
 * @param anchor - Download link whose href is the object URL.
 * @param objectUrl - Blob URL to revoke after the configured delay.
 * @param options - Click, cancellation, cleanup, and lifecycle settings.
 * @returns The click promise, or `undefined` when clicks are disabled.
 */
function saveObjectUrl(
  anchor: HTMLAnchorElement,
  objectUrl: string,
  options: DownloadOptions,
) {
  /**
   * Delays revocation so the browser can start reading the Blob.
   */
  const scheduleRevoke = () => {
    setTimeout(
      () => URL.revokeObjectURL(objectUrl),
      options.revokeTimeout ?? DEFAULT_DOWNLOAD_OPTIONS.revokeTimeout,
    )
  }

  if (options.disableClick === true) {
    // With no click promise, schedule cleanup before any callback can throw.
    scheduleRevoke()

    throwIfAborted(options.signal)

    options.onPhaseChange?.(DOWNLOAD_PHASE.completed)
    options.onComplete?.()

    return undefined
  }

  return clickAfterDelay(anchor, options)
    .then(() => {
      options.onPhaseChange?.(DOWNLOAD_PHASE.completed)
      options.onComplete?.()

      return undefined
    })
    .finally(scheduleRevoke)
}
