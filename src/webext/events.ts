import { createDeferred, isNonEmptyString } from '@ntnyq/utils'
import { DOWNLOAD_STATE, FINAL_LOOKUP_TIMEOUT } from './constants'
import { runSafely } from './notifications'
import type {
  DownloadDelta,
  DownloadItem,
  WebExtensionDownloadApi,
} from './types'

/**
 * Native changes received before download() returns its ID.
 */
export interface EarlyChange {
  /**
   * Latest error, which the browser may send separately from the state.
   */
  reason?: string | undefined
  /**
   * First terminal event, with null denoting an erased record.
   */
  terminal?: DownloadDelta | null
}

/**
 * Retain only errors and the first terminal event for each candidate ID.
 * @param events - Changes buffered by this save while awaiting its ID.
 * @param id - Browser download ID associated with the event.
 * @param delta - Changed fields, or null for an erased record.
 */
export function recordEarlyChange(
  events: Map<number, EarlyChange>,
  id: number,
  delta: DownloadDelta | null,
) {
  const entry = events.get(id) ?? {}

  if (entry.terminal !== undefined) {
    entry.reason = resolveLateReason(entry, delta)

    return
  }

  if (delta?.error) {
    entry.reason = delta.error.current
  }

  const state = delta?.state?.current

  if (delta === null || isTerminal(state)) {
    entry.terminal = delta
  } else if (entry.reason === undefined) {
    return
  }

  events.set(id, entry)
}

/**
 * Fill a missing interruption reason without changing the first outcome.
 * @param entry - First terminal change for this ID.
 * @param delta - A subsequent change received before ID assignment.
 */
function resolveLateReason(entry: EarlyChange, delta: DownloadDelta | null) {
  if (entry.terminal?.state?.current === DOWNLOAD_STATE.interrupted) {
    return entry.reason ?? delta?.error?.current
  }

  return entry.reason
}

/**
 * Check whether later events can still change the outcome.
 * @param state - Browser state from a change event.
 * @returns Whether the download has ended.
 */
function isTerminal(state?: string) {
  return (
    state === DOWNLOAD_STATE.interrupted || state === DOWNLOAD_STATE.complete
  )
}

/**
 * Use one deadline for the metadata lookup and any delayed error delta.
 * @param id - ID of the confirmed terminal download.
 * @param lookup - Read the native record after observation starts.
 * @param timeout - Configured save timeout in milliseconds, or zero to disable.
 * @param changes - Listen only when the interruption has no known reason.
 * @returns The final record or interruption reason, or undefined on timeout.
 */
export async function findFinalDownload(
  id: number,
  lookup: () => Promise<DownloadItem | null | undefined>,
  timeout = 0,
  changes?: WebExtensionDownloadApi['onChanged'],
) {
  const limit =
    timeout > 0 ? Math.min(timeout, FINAL_LOOKUP_TIMEOUT) : FINAL_LOOKUP_TIMEOUT
  const { promise, resolve } = createDeferred<DownloadItem | undefined>()
  const timer = setTimeout(() => resolve(undefined), limit)

  function onChange(delta: DownloadDelta) {
    const error = delta.error?.current

    if (delta.id === id && isNonEmptyString(error)) {
      resolve({ id, state: DOWNLOAD_STATE.interrupted, error })
    }
  }

  try {
    runSafely(() => changes?.addListener(onChange))

    const item = await Promise.race([lookup(), promise])

    // Firefox can report an interrupted state with a null error before
    // sending USER_CANCELED in a separate change. Keep the original deadline.
    if (
      changes &&
      (item?.state !== DOWNLOAD_STATE.interrupted ||
        !isNonEmptyString(item.error))
    ) {
      return await promise
    }

    return item
  } finally {
    clearTimeout(timer)
    runSafely(() => changes?.removeListener(onChange))
  }
}
