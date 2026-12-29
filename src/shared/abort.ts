import type { DownloadOptions } from '../types'

/**
 * Cancellation state shared across the stages of a single download.
 */
interface TimeoutSignal {
  /**
   * Clear the timeout and detach the listener from the caller's signal.
   */
  cleanup: () => void
  /**
   * Signal observed by each stage, or `undefined` without a signal or timeout.
   */
  signal: AbortSignal | undefined
}

/**
 * Creates the normalized abort error used by every download transport.
 *
 * @returns An error whose name is `AbortError`.
 */
export function createAbortError(): Error {
  const error = new Error('The operation was aborted')

  error.name = 'AbortError'

  return error
}

/**
 * Stops a transport at a cancellation boundary using the shared AbortError.
 *
 * @param signal - Effective signal for the active operation.
 * @throws An `AbortError` if the signal is already aborted.
 */
export function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted === true) {
    throw createAbortError()
  }
}

/**
 * Waits for one operation without retaining abort listeners after it settles.
 *
 * The underlying operation may finish later when cancellation wins the race.
 *
 * @template Value - Value resolved by the underlying operation.
 * @param promise - Operation to observe without cancelling it directly.
 * @param signal - Signal that rejects the wait with an `AbortError`.
 * @returns A promise that preserves the operation's result or rejects on abort.
 */
export function waitWithSignal<Value>(
  promise: Promise<Value>,
  signal?: AbortSignal,
): Promise<Value> {
  if (!signal) {
    return promise
  }

  return new Promise<Value>((resolve, reject) => {
    /**
     * Rejects the wait while leaving the underlying operation running.
     */
    const abort = () => {
      signal.removeEventListener('abort', abort)
      reject(createAbortError())
    }

    signal.addEventListener('abort', abort, { once: true })
    // Observe late rejections even if the signal has already aborted the wait.
    promise.then(
      value => {
        signal.removeEventListener('abort', abort)

        return resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort)
        reject(toError(error))
      },
    )

    // An already aborted signal will never replay its abort event.
    if (signal.aborted) {
      abort()
    }
  })
}

/**
 * Normalizes an unknown thrown value into an `Error` instance.
 *
 * @param error - Value caught at a browser or stream boundary.
 * @returns The original error or a safe description of the thrown value.
 */
export function toError(error: unknown): Error {
  try {
    if (error instanceof Error) {
      return error
    }

    // Errors from other windows can fail instanceof. Preserve their names so
    // AbortError still maps to the aborted phase.
    if (typeof error === 'object' && error !== null && 'message' in error) {
      const normalizedError = new Error(String(error.message))

      if ('name' in error && typeof error.name === 'string') {
        normalizedError.name = error.name
      }

      return normalizedError
    }

    return new Error(String(error))
  } catch {
    // Property access and string conversion can themselves throw.
    return new Error('Unknown download error')
  }
}

/**
 * Combines a caller-provided abort signal with an optional timeout.
 *
 * @param options - Options containing the source signal and timeout.
 * @returns The effective signal and a cleanup function for attached resources.
 */
export function withTimeoutSignal(
  options: Pick<DownloadOptions, 'signal' | 'timeout'>,
): TimeoutSignal {
  const timeout = options.timeout ?? 0

  if (timeout <= 0) {
    return {
      signal: options.signal,
      cleanup: () => null,
    }
  }

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeout)
  const sourceSignal = options.signal
  /**
   * Propagates caller cancellation to the timeout controller.
   */
  const relayAbort = () => controller.abort()

  if (sourceSignal?.aborted === true) {
    controller.abort()
  } else {
    sourceSignal?.addEventListener('abort', relayAbort, { once: true })
  }

  return {
    signal: controller.signal,
    /**
     * Clears the timer and stops forwarding caller cancellation.
     */
    cleanup() {
      clearTimeout(timeoutId)
      sourceSignal?.removeEventListener('abort', relayAbort)
    },
  }
}
