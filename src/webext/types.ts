import type { ValueOf } from '@ntnyq/utils'
import type {
  DOWNLOAD_CONFLICT_ACTION,
  DOWNLOAD_STATE,
  WEB_EXTENSION_SAVE_STATUS,
} from './constants'

/**
 * Conflict policies passed directly to the browser.
 */
export type DownloadConflictAction = ValueOf<typeof DOWNLOAD_CONFLICT_ACTION>

/**
 * Native download states observed through events and searches.
 */
export type DownloadState = ValueOf<typeof DOWNLOAD_STATE>

/**
 * Status values returned by the extension save methods.
 */
export type WebExtensionSaveStatus = ValueOf<typeof WEB_EXTENSION_SAVE_STATUS>

/**
 * Relevant fields of a native download record.
 */
export interface DownloadItem {
  /**
   * Browser-assigned identifier.
   */
  id: number
  /**
   * Current native state.
   */
  state: DownloadState
  /**
   * Native interruption reason. Firefox can return null before the error delta.
   */
  error?: string | null | undefined
  /**
   * Browser-reported destination path.
   */
  filename?: string
  /**
   * Bytes received so far.
   */
  bytesReceived?: number
  /**
   * Expected bytes, or -1 when unknown.
   */
  totalBytes?: number
  /**
   * Bytes on disk, or -1 when unknown.
   */
  fileSize?: number
}

/**
 * Both browsers expose state changes as string deltas.
 */
export interface DownloadDelta {
  /**
   * Identifier of the changed record.
   */
  id: number
  /**
   * State after the change, when reported.
   */
  state?: { current?: string | undefined } | undefined
  /**
   * Native destination path when reported with completion.
   */
  filename?: { current?: string | undefined } | undefined
  /**
   * Interruption reason after the change.
   */
  error?: { current?: string | undefined } | undefined
}

/**
 * Subscription methods used by one save operation.
 */
interface DownloadEvent<T> {
  /**
   * Subscribe to changes.
   */
  addListener(listener: (value: T) => void): void
  /**
   * Remove the same listener by identity.
   */
  removeListener(listener: (value: T) => void): void
}

/**
 * Promise-based subset of chrome.downloads and browser.downloads.
 */
export interface WebExtensionDownloadApi {
  /**
   * Start a download and return its native ID.
   */
  download(options: {
    url: string
    filename: string
    conflictAction: DownloadConflictAction
    saveAs?: boolean
  }): Promise<number>
  /**
   * Read the latest record by ID.
   */
  search(query: { id: number }): Promise<DownloadItem[]>
  /**
   * Request cancellation of a native download.
   */
  cancel(downloadId: number): Promise<void>
  /**
   * Native record updates.
   */
  onChanged: DownloadEvent<DownloadDelta>
  /**
   * Removal of download history entries.
   */
  onErased?: DownloadEvent<number>
}

/**
 * Object URL operations in the context that owns the Blob.
 */
export interface ObjectUrlAdapter {
  /**
   * Create a Blob URL accessible to the download context.
   */
  createObjectURL: (blob: Blob) => string | Promise<string>
  /**
   * Release an owned URL in its originating context.
   */
  revokeObjectURL: (url: string) => void | Promise<void>
}

/**
 * A native download with an assigned ID.
 */
interface DownloadResult {
  /**
   * Identifier for subsequent Downloads API calls.
   */
  downloadId: number
  /**
   * Requested name including any relative directories.
   */
  suggestedFilename: string
}

/**
 * The browser has accepted the request and may still be writing.
 */
export interface WebExtensionStartedResult extends DownloadResult {
  /**
   * Returned when completion waiting is disabled.
   */
  status: typeof WEB_EXTENSION_SAVE_STATUS.started
}

/**
 * The browser confirmed completion, even if metadata is unavailable.
 */
export interface WebExtensionCompletedResult extends DownloadResult {
  /**
   * Native completion confirmed.
   */
  status: typeof WEB_EXTENSION_SAVE_STATUS.completed
  /**
   * Final basename including browser or user edits.
   */
  filename?: string
  /**
   * Final path as reported by the browser, potentially absolute.
   */
  path?: string
  /**
   * Final file size in bytes when known.
   */
  size?: number
}

/**
 * Narrow by status before reading final file metadata.
 */
export type WebExtensionSaveResult =
  | WebExtensionStartedResult
  | WebExtensionCompletedResult

/**
 * Native download settings and best-effort observers.
 */
export interface WebExtensionSaveOptions {
  /**
   * Cancel a pending request or native download with the signal's reason.
   * After ID assignment, allow up to one second for completion to win the
   * race, capped by the remaining save timeout. URL ownership continues
   * until the browser confirms termination.
   */
  signal?: AbortSignal
  /**
   * Sample native byte counts every 500 ms. Unknown totals are zero.
   */
  onProgress?: (loaded: number, total: number) => void
  /**
   * Show the save dialog. Omit to respect browser preferences.
   */
  saveAs?: boolean
  /**
   * Policy for an existing destination.
   * @default 'uniquify'
   */
  conflictAction?: DownloadConflictAction
  /**
   * Resolve at completion. If false, observers remain active after creation.
   * @default true
   */
  waitForCompletion?: boolean
  /**
   * Milliseconds from validation through native completion. Zero disables it.
   * A subsequent metadata query waits up to one second or this positive
   * duration, whichever is shorter.
   * @default 0
   */
  timeout?: number
  /**
   * Observe the assigned native ID once.
   */
  onDownloadStarted?: (downloadId: number) => void
  /**
   * Observe distinct native states for this ID.
   */
  onStateChange?: (state: DownloadState, downloadId: number) => void
  /**
   * Receive final metadata even when the promise resolved at creation.
   */
  onComplete?: (result: WebExtensionCompletedResult) => void
  /**
   * Receive the save error or original abort reason, including after creation.
   */
  onError?: (error: unknown) => void
}

/**
 * Ownership of a caller-supplied Blob URL.
 */
export interface BlobUrlOptions {
  /**
   * Transfer responsibility for revocation to tinysaver.
   * @default false
   */
  revokeObjectURL?: boolean
}

/**
 * Instance defaults and optional adapters resolved at save time.
 */
export interface WebExtensionSaverOptions extends WebExtensionSaveOptions {
  /**
   * Native API override, ahead of global browser and chrome namespaces.
   */
  downloads?: WebExtensionDownloadApi
  /**
   * Override the current context's URL methods.
   */
  objectURL?: ObjectUrlAdapter
}

/**
 * Distribute over a dynamic boolean to retain both possible results.
 */
export type Result<Wait extends boolean> = Wait extends true
  ? WebExtensionCompletedResult
  : WebExtensionStartedResult

/**
 * A literal per-call setting overrides the instance default.
 */
interface Save<Source, Options, Wait extends boolean> {
  <W extends boolean>(
    source: Source,
    filename: string | undefined,
    options: Options & { waitForCompletion: W },
  ): Promise<Result<W>>
  (
    source: Source,
    filename?: string,
    options?: Options & { waitForCompletion?: never },
  ): Promise<Result<Wait>>
  (
    source: Source,
    filename?: string,
    options?: Options,
  ): Promise<WebExtensionSaveResult>
}

/**
 * Bound operations with the configured completion policy.
 * @template Wait - Default waitForCompletion setting.
 */
export interface WebExtensionSaver<Wait extends boolean = boolean> {
  /**
   * Save a Blob or File using the instance defaults.
   *
   * @example
   * ```typescript
   * import { createWebExtensionSaver } from 'tinysaver/webext'
   * const saver = createWebExtensionSaver()
   * const saved = await saver.saveBlob(new File(['hello'], 'hello.txt'))
   * console.log(saved.filename)
   * ```
   */
  saveBlob: Save<Blob, WebExtensionSaveOptions, Wait>
  /**
   * Save an existing Blob URL using the instance defaults.
   *
   * @example
   * ```typescript
   * import { createWebExtensionSaver } from 'tinysaver/webext'
   * const saver = createWebExtensionSaver()
   * const url = URL.createObjectURL(new Blob(['hello']))
   * const saved = await saver.saveBlobUrl(url, 'hello.txt', {
   *   revokeObjectURL: true,
   * })
   * console.log(saved.downloadId)
   * ```
   */
  saveBlobUrl: Save<string, WebExtensionSaveOptions & BlobUrlOptions, Wait>
}
