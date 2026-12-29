import { isRecord, isNonEmptyString, isUndefined } from '@ntnyq/utils'
import { toError } from '../shared/abort'
import {
  NATIVE_ERROR_MESSAGE,
  WEB_EXTENSION_SAVE_ERROR_CODE as ERROR_CODE,
} from './constants'
import type { WebExtensionSaveErrorCode } from './constants'

/**
 * Native details available when a save fails.
 */
export interface WebExtensionSaveErrorOptions {
  /**
   * ID assigned by the browser before the failure.
   */
  downloadId?: number | undefined
  /**
   * Native interruption reason or diagnostic message.
   */
  reason?: string | undefined
  /**
   * Original value rejected by the browser or adapter.
   */
  cause?: unknown
}

/**
 * Native save failure with the original browser details when available.
 *
 * @example
 * ```typescript
 * import {
 *   WEB_EXTENSION_SAVE_ERROR_CODE,
 *   WebExtensionSaveError,
 * } from 'tinysaver/webext'
 *
 * const failure = new WebExtensionSaveError(
 *   WEB_EXTENSION_SAVE_ERROR_CODE.timeout,
 *   { downloadId: 42 },
 * )
 * console.log(failure.downloadId) // 42
 * ```
 */
export class WebExtensionSaveError extends Error {
  /**
   * Stable failure category.
   */
  declare readonly code: WebExtensionSaveErrorCode
  /**
   * Native ID when available.
   */
  declare readonly downloadId?: number
  /**
   * Native diagnostic or interruption reason.
   */
  declare readonly reason?: string
  /**
   * Original rejection.
   */
  declare readonly cause?: unknown

  /**
   * @param code - Stable failure category.
   * @param options - Optional native ID, reason and original rejection.
   */
  constructor(
    code: WebExtensionSaveErrorCode,
    { downloadId, reason, cause }: WebExtensionSaveErrorOptions = {},
  ) {
    super(reason ?? code)
    Object.assign(this, { code, downloadId, reason, cause })
    this.name = 'WebExtensionSaveError'
  }
}

/**
 * Read structured rejection details before considering browser messages.
 * @param cause - Native API rejection.
 * @returns A browser code or interruption reason when available.
 */
function getNativeErrorCode(cause: unknown) {
  if (!isRecord(cause)) {
    return undefined
  }

  const code = cause['code']

  if (isNonEmptyString(code)) {
    return code
  }

  const reason = cause['reason']

  return isNonEmptyString(reason) ? reason : undefined
}

/**
 * Match browser messages only when a structured code is unavailable.
 */
function classifyDownloadFailure(reason: string, isMessage: boolean) {
  if (
    reason === ERROR_CODE.userCanceled ||
    (isMessage && reason === NATIVE_ERROR_MESSAGE.userCanceled)
  ) {
    return ERROR_CODE.userCanceled
  }

  if (
    reason === ERROR_CODE.permissionDenied ||
    (isMessage &&
      (reason === NATIVE_ERROR_MESSAGE.permissionDenied ||
        reason === NATIVE_ERROR_MESSAGE.missingDownloadsPermission))
  ) {
    return ERROR_CODE.permissionDenied
  }

  return ERROR_CODE.downloadFailed
}

/**
 * Convert a rejected API call without replacing an existing save error.
 * @param cause - Native rejection or a failure raised during setup.
 * @returns Categorized error retaining the original rejection.
 */
export function toWebExtensionSaveError(cause: unknown) {
  try {
    if (cause instanceof WebExtensionSaveError) {
      return cause
    }

    const code = getNativeErrorCode(cause)
    const reason = code ?? toError(cause).message

    return new WebExtensionSaveError(
      classifyDownloadFailure(reason, isUndefined(code)),
      { reason, cause },
    )
  } catch {
    // A rejection can throw during property access or string conversion.
    return new WebExtensionSaveError(ERROR_CODE.downloadFailed, { cause })
  }
}
