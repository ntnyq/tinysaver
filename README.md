# 💾 tinysaver

[![CI](https://github.com/ntnyq/tinysaver/workflows/CI/badge.svg)](https://github.com/ntnyq/tinysaver/actions)
[![NPM VERSION](https://img.shields.io/npm/v/tinysaver.svg)](https://www.npmjs.com/package/tinysaver)
[![NPM DOWNLOADS](https://img.shields.io/npm/dy/tinysaver.svg)](https://www.npmjs.com/package/tinysaver)
[![LICENSE](https://img.shields.io/github/license/ntnyq/tinysaver.svg)](https://github.com/ntnyq/tinysaver/blob/main/LICENSE)

A TypeScript-first alternative to FileSaver.js for modern browsers, with
progress tracking, cancellation, streaming, and File System Access support.

## 📦 Install

```shell
npm install tinysaver
```

```shell
yarn add tinysaver
```

```shell
pnpm add tinysaver
```

## Migrating from FileSaver.js

Replace the package name in named imports. For a default import,
`require('file-saver')`, or `window.saveAs`, switch to the named ESM export.
Tinysaver ships ESM only and leaves browser globals unchanged.

```ts
import { saveAs } from 'tinysaver'

const file = new File(['hello'], 'hello.txt', { type: 'text/plain' })
saveAs(file)
```

- Keep the `saveAs(blobOrUrl, filename?, options?)` call. Use
  `{ autoBom: true }` for UTF-8 text or XML with an explicit UTF-8 charset.
- Same-origin strings (including Blob URLs) and data URLs dispatch the click
  before `saveAs` returns by default. You can revoke your own Blob URL
  immediately afterward. With a positive `clickDelay`, wait for
  `saveAsAsync` to settle before revoking it. Passing a Blob directly lets
  tinysaver schedule the click and manage the URL lifetime.
- Both entry points can be imported during server-side rendering. Call save
  functions from client-side event handlers. Without a browser window and
  document, `saveAs` throws and `saveAsAsync` rejects. Both notify `onError`
  before any `onStart` callback runs.

### Cross-origin URLs

By default, tinysaver sends an asynchronous HEAD request. A successful CORS
probe leads to a GET with progress reporting. A failed probe triggers a new
tab, which browsers may block if user activation expires during the request.

If the server expects browser navigation, call `saveAs` directly from a user
gesture with the default zero delay.

```ts
import { saveAs } from 'tinysaver'

document.querySelector('#save')?.addEventListener('click', () => {
  saveAs('https://files.example/report', undefined, { navigateDirectly: true })
})
```

`navigateDirectly` takes precedence over `skipHead` for cross-origin URLs.
It opens the original URL in a new tab without a probe or XHR. The browser
and server determine whether to display or download the response and which
filename to use. Navigation ignores `fetchOptions` and emits no byte progress.
Use `skipHead` for CORS GET requests that need headers or progress.
`openInNewTab` alone still allows the default probe and transfer.

## 🚀 Usage

### ✨ Basic Usage

```ts
import { saveAs, saveAsAsync, saveText, saveJSON, saveCanvas } from 'tinysaver'
import { saveStream } from 'tinysaver/stream'

// Save a Blob
saveAs(new Blob(['hello world'], { type: 'text/plain' }), 'hello-world.txt')

// Save text content
saveText('Hello World', 'greeting.txt')

// Save JSON data
saveJSON({ name: 'John', age: 30 }, 'data.json', { space: 2 })

// Save canvas as image
const canvas = document.querySelector('canvas')
saveCanvas(canvas, 'image.png', { quality: 0.95 })

// Promise-based save
await saveAsAsync(new Blob(['hello async']), 'async.txt')

// Save from stream/response
const response = await fetch('/api/export')
await saveStream(response, 'export.bin')
```

### Browser extension downloads

The same `tinysaver` package includes a separate ESM entry for extension pages
and background contexts with the Promise-based [Chrome Downloads API](https://developer.chrome.com/docs/extensions/reference/api/downloads)
(Chrome 96+ with Manifest V3) or [Firefox Downloads API](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/downloads/download).
Add the following permission to the extension manifest.

```json
{
  "permissions": ["downloads"]
}
```

```ts
import { saveBlob } from 'tinysaver/webext'

await saveBlob(new File(['hello'], 'hello.txt'))
```

By default, `saveBlob` and `saveBlobUrl` resolve when the browser confirms
that the download has completed.

<details>
<summary>Web page and extension download APIs</summary>

| Import                                | Environment | When the operation finishes                              |
| ------------------------------------- | ----------- | -------------------------------------------------------- |
| `saveAs`                              | Web page    | Starts a save                                            |
| `saveAsAsync`                         | Web page    | Dispatches a click or closes a File System Access writer |
| `saveJSON`                            | Web page    | Serializes JSON and starts a save                        |
| `saveCanvas`                          | Web page    | Converts a canvas and starts a save                      |
| `saveBlob` from `tinysaver/webext`    | Extension   | Confirms native completion by default                    |
| `saveBlobUrl` from `tinysaver/webext` | Extension   | Confirms native completion by default                    |

</details>

<details>
<summary>Saving a Blob with progress, cancellation, and error handling</summary>

```ts
import {
  saveBlob,
  DOWNLOAD_CONFLICT_ACTION,
  DOWNLOAD_STATE,
  WEB_EXTENSION_SAVE_ERROR_CODE,
  WebExtensionSaveError,
} from 'tinysaver/webext'

const blob = new Blob(['{"ok":true}'], { type: 'application/json' })
const controller = new AbortController()
// Call controller.abort(reason) from your cancel action.
try {
  const saved = await saveBlob(blob, 'exports/2026/data.json', {
    conflictAction: DOWNLOAD_CONFLICT_ACTION.uniquify,
    saveAs: true,
    signal: controller.signal,
    timeout: 60_000,
    onDownloadStarted: id => console.log('Native ID', id),
    onStateChange(state, id) {
      if (state === DOWNLOAD_STATE.complete) console.log('Saved', id)
    },
    onProgress: (loaded, total) => console.log(loaded, total),
  })
  console.log(saved.downloadId, saved.filename, saved.path, saved.size)
} catch (error) {
  if (controller.signal.aborted && error === controller.signal.reason) {
    console.log('Canceled by the application')
  } else if (error instanceof WebExtensionSaveError) {
    if (error.code === WEB_EXTENSION_SAVE_ERROR_CODE.userCanceled) {
      console.log('Canceled in the browser')
    } else {
      console.error(error.code, error.downloadId, error.reason, error.cause)
    }
  } else {
    throw error
  }
}
```

</details>

<details>
<summary>Filenames, save dialogs, and conflicts</summary>

Use forward slashes for directories relative to the downloads folder. The
suggested name defaults to `File.name` or `download`. Empty names or segments,
absolute paths, backslashes, control characters and `.` or `..` segments cause
`INVALID_FILENAME`. The browser applies platform-specific naming rules.
Omit `saveAs` to follow user preferences, set it to `true` to request a dialog,
or use `false` to request a direct download. The default `uniquify` handles
collisions by renaming. `overwrite` can replace files. Chrome also supports
`prompt`, which Firefox may reject. Native failures preserve their cause.

</details>

<details>
<summary>Download results, early resolution, and progress polling</summary>

The default result is a `WebExtensionCompletedResult` with `status: 'completed'`,
`downloadId` and `suggestedFilename`. Only the browser can report the actual
basename (`filename`), potentially absolute `path` and byte `size`. These fields
are optional. If the final query fails or returns a stale in-progress record,
the save still succeeds. A path reported with the completion event remains
available even when the query fails.
After a terminal event, a lookup for final metadata or an interruption reason
waits up to one second, or the configured positive `timeout` if shorter.
The native outcome stands even if that lookup never responds.

```ts
import { saveBlobUrl } from 'tinysaver/webext'

const url = URL.createObjectURL(new Blob(['notes']))
const started = await saveBlobUrl(url, 'notes.txt', {
  waitForCompletion: false,
  revokeObjectURL: true,
  onComplete: file => console.log(file.path),
  onError: error => console.error(error),
})
console.log(started.status, started.downloadId)
```

With `waitForCompletion: false`, the promise resolves to a
`WebExtensionStartedResult` when the browser assigns the ID. Callbacks, the
signal and the timeout stay active. Later errors reach `onError`. For a dynamic
boolean, compare `result.status` with `WEB_EXTENSION_SAVE_STATUS.completed`
before reading `result.path`. Import `WEB_EXTENSION_SAVE_STATUS` and its
`WebExtensionSaveStatus` type from `tinysaver/webext`. Observer exceptions are
ignored. Both browsers omit byte updates from [change events](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/downloads/onChanged).
Only `onProgress` enables progress polling, with 500 ms between queries.
Identical byte counts are skipped and an unknown total is reported as zero.

</details>

<details>
<summary>API detection, timeouts, and errors</summary>

The entry checks injected `downloads`, then `globalThis.browser.downloads`, then
`globalThis.chrome.downloads` at call time. Callback-only APIs are unsupported.
A missing API, including one hidden by missing permissions, produces
`UNSUPPORTED`. An invalid injected API also produces `UNSUPPORTED` without
falling back to a global API. The library never requests permissions or falls
back to a click. Pass an `AbortSignal` such as `controller.signal`. An invalid
signal produces `INVALID_ARGUMENT`.

The timeout starts after validation, before URL creation, and covers the save
dialog and download. Use zero (default) to disable it. The maximum is
2,147,483,647 ms. Invalid durations produce `INVALID_ARGUMENT`. Timeout
(`TIMEOUT`) and signal cancellation (the original reason) request native
cancellation, including when the ID arrives late. The browser controls the
dialog and may finish a download before cancellation takes effect.
After the browser assigns an ID, an abort waits up to one second or the
remaining timeout, whichever is shorter, for confirmation of completion.
If cancellation or its status query stalls, tinysaver reports the abort
reason and checks again. After cancellation, a failed query or an active
record triggers another status check after 500 ms. These checks stop when
the browser reports a terminal state or erases the record. The URL remains
valid while the download is active. Progress callbacks stop at cancellation.

`USER_CANCELED` identifies a browser-reported user cancellation. Other failures
include `PERMISSION_DENIED` for explicit permission errors, `DOWNLOAD_FAILED`
for startup failures, `DOWNLOAD_INTERRUPTED` with a native reason, and
`DOWNLOAD_ERASED` for a removed download record.

</details>

<details>
<summary>Blob URLs and Manifest V3</summary>

`saveBlob` owns its generated URL until the native download settles or startup
fails. `saveBlobUrl` accepts only `blob:` URLs (`INVALID_BLOB_URL` otherwise).
The caller retains ownership unless `revokeObjectURL: true` transfers it to
tinysaver. Keep caller-owned URLs valid until native termination, including
after an early result or timeout. Transfer ownership only once for a shared URL.

In a Chrome MV3 service worker, pass an accessible URL created by a live
extension page to `saveBlobUrl`. Without URL creation support, `saveBlob` rejects
with `OBJECT_URL_UNAVAILABLE`. An extension can supply its own asynchronous
adapter backed by an extension page or offscreen document.

```ts
import { createWebExtensionSaver } from 'tinysaver/webext'

const saver = createWebExtensionSaver({
  downloads: browser.downloads, // Optional, e.g. WXT or webextension-polyfill
  objectURL: {
    createObjectURL: blob => extensionPage.createUrl(blob),
    revokeObjectURL: url => extensionPage.revokeUrl(url),
  },
  waitForCompletion: false,
})
await saver.saveBlob(blob, 'report.json', { waitForCompletion: true })
```

Here `extensionPage` represents your own bridge to the URL owner. Arrange
access to the bytes in that context. Keep both contexts alive and ensure
the URL is accessible across them. The library does not create an offscreen
document or restore promises and observers across worker restarts. The saver
copies the top-level options at creation. Per-call options override those
defaults. An explicit `undefined` retains the instance default. Values such as
`false` and `0` override it.

</details>

### 🌊 Stream Entry

Stream support is published from a separate entry so applications that only
use Blob, URL, text, JSON, or canvas downloads do not bundle the stream
implementation.

```ts
import {
  saveStream,
  StreamDownloader,
  type DownloadStreamSource,
  type SaveStreamOptions,
} from 'tinysaver/stream'

await saveStream(await fetch('/api/export'), 'export.bin')

const downloader = new StreamDownloader()
await downloader.saveStream(source, 'export.bin', options)
```

<details>
<summary>Migrating stream imports and class usage</summary>

`saveStream` is not exported from `tinysaver`, and `FileDownloader` no longer
has a `saveStream` method. Migrate root imports and class usage as follows:

```ts
// Before
import { FileDownloader, saveStream } from 'tinysaver'
// After
import { saveStream, StreamDownloader } from 'tinysaver/stream'
```

</details>

### ⚙️ With Options

```ts
import { saveAs } from 'tinysaver'

const abortController = new AbortController()

saveAs(
  new Blob(['hello world'], { type: 'text/plain;charset=utf-8' }),
  'hello-world.txt',
  {
    autoBom: true, // Add UTF-8 BOM for text files
    clickDelay: 100, // Delay before triggering download
    openInNewTab: false, // Open in new tab instead of downloading
    disableClick: false, // Disable automatic click simulation
    onStart() {
      console.log('Download started')
    },
    onComplete() {
      console.log('Save workflow completed')
    },
    onError(err) {
      console.error('Download failed', err)
    },
    onProgress(loaded, total) {
      console.log(`${loaded}/${total}`) // total is 0 when size is unknown
    },
    timeout: 10_000, // Applies to remote URL and stream workflows
    signal: abortController.signal, // Manual cancellation
    fetchOptions: { credentials: 'include' }, // For CORS probing and GET download
    preferFileSystemAccess: true, // Use showSaveFilePicker for Blob/stream sources
    onPhaseChange(phase) {
      console.log(phase) // probing/downloading/saving/completed/error/aborted
    },
  },
)
```

<details>
<summary>Remote request options and timeout scope</summary>

If a cross-origin server allows CORS GET requests but rejects HEAD (for example,
with HTTP 405), pass `{ skipHead: true }` to download directly with GET. This
skips the `probing` phase and preserves the requested filename and progress
callbacks. GET failures follow the download error path without opening a new tab.
By default, a failed HEAD probe opens the URL in a new tab.

For cross-origin URL downloads, `fetchOptions.headers` and
`fetchOptions.credentials: 'include'` apply to both the HEAD probe and the GET
transfer. Other fetch options only affect the probe. If CORS is unavailable,
the browser navigation fallback cannot apply custom headers.

`timeout` covers remote URL and stream workflows, including delayed download
clicks and, for streams, file target creation and writes. It does not apply to
direct Blob, text, JSON, or canvas saves; use `signal` to cancel those workflows.
An in-progress File System Access commit is allowed to settle, as described below.

</details>

### 👏 Callbacks

All download methods support lifecycle callbacks:

```ts
saveText('content', 'file.txt', {
  onStart() {
    // Called when download process starts
  },
  onProgress(loaded, total) {
    // Called during download progress
    console.log(`Downloaded ${loaded}/${total} bytes`)
  },
  onComplete() {
    // Browser download triggered, or File System Access writer closed
  },
  onError(error) {
    // Called when download fails
    console.error(error)
  },
})
```

`onProgress` runs during cross-origin URL transfers and stream consumption.
Direct Blob, text, JSON, and canvas saves do not emit byte progress. Handle a
total of `0` as unknown size rather than calculating a percentage from it.

### Completion Semantics

`onComplete`, the `completed` phase, and fulfillment of `saveAsAsync`,
`FileDownloader.saveAsync`, or `saveStream` describe completion of tinysaver's
workflow. For browser downloads, this means the click was dispatched, without
confirming a file was written to disk. File System Access completes after the
writer closes.

<details>
<summary>Completion boundaries and cancellation</summary>

- **Browser download (`<a download>`):** the download click has been dispatched.
  This does not confirm that the browser accepted the download or that the file
  was fully downloaded or written to disk. Later cancellation or failure in the
  browser's download manager cannot be observed through these callbacks or
  promises. Stream fallback follows this contract after buffering the source
  into a Blob.
- **File System Access:** all writes and the writable stream's `close()` have
  fulfilled. This confirms completion of the browser API's write workflow,
  without guaranteeing a physical disk flush. Cancellation is checked before
  `close()` starts. Once closing starts, neither an abort signal nor a timeout
  interrupts the commit; the workflow waits for its actual success or failure.

In anchor workflows, `openInNewTab` or the remote URL fallback means completion
after dispatching a navigation click; a download is not guaranteed. With
`disableClick`, the anchor workflow completes without dispatching a click.
These options do not change File System Access writes or their completion
boundary.

</details>

<details>
<summary>Callback exceptions and canvas errors</summary>

Exceptions from `onStart`, `onProgress`, or a nonterminal `onPhaseChange` stop
the active workflow and are reported through `onError`. If the
`onPhaseChange('completed')` observer throws, that error is also reported, but
the transport has already completed and the save cannot be undone. Error
notifications are best-effort: if an error observer also throws, the original
failure is preserved.

For promise-based saves (`saveAsAsync`, `FileDownloader.saveAsync`, and
`saveStream`), a throwing `onComplete` callback rejects the promise after the
save workflow has completed, without changing the `completed` phase or calling
`onError`. Callback-based saves report a throwing `onComplete` through the error
lifecycle instead; this also cannot undo a completed save.

`saveCanvas` reports failures after asynchronous conversion through `onError`;
synchronous conversion errors are also reported and rethrown to the caller.

</details>

## 🌐 Browser Support

tinysaver targets the following browser versions and newer:

- Chrome 87
- Edge 88
- Firefox 78
- Safari 14

Internet Explorer and embedded WebViews are outside the supported targets.
In particular, tinysaver has no macOS WebView fallback. Embedded apps should
verify anchor downloads and new-tab handling in their host environment.

## 📚 API

### 💾 `saveAs(blob, filename?, options?)`

Save any Blob or URL as a file. Compatible with FileSaver.js `saveAs` API.

### ⏳ `saveAsAsync(blob, filename?, options?)`

Promise-based version of `saveAs`, suitable for async workflows and explicit error handling.

Promise fulfillment follows [Completion Semantics](#completion-semantics);
browser downloads resolve after dispatching the download click, without waiting
for the file to be written to disk.

**Parameters:**

- `blob` - Blob object or URL string
- `filename` - Name of the file to save (optional)
- `options` - Download options (optional)

### 📝 `saveText(text, filename, options?)`

Save text content as a file.

**Parameters:**

- `text` - Text content to save
- `filename` - Name of the text file
- `options` - Download options with optional `mimeType` property

### 📄 `saveJSON(data, filename, options?)`

Save JSON data as a file.

**Parameters:**

- `data` - JavaScript object or value to save
- `filename` - Name of the JSON file
- `options` - Download options with optional `space` property for formatting

### 🎨 `saveCanvas(canvas, filename, options?)`

Save HTML canvas as an image file.

**Parameters:**

- `canvas` - HTMLCanvasElement to save
- `filename` - Name of the image file
- `options` - Download options with optional `type` and `quality` properties

### 🌊 `saveStream(source, filename, options?)`

Save stream data (`ReadableStream`, `Response`, `AsyncIterable`) as a file.
Pass an unused, unlocked response body. To save only the remaining bytes after
a partial read, release the reader and pass the stream directly.
Import it from `tinysaver/stream`. The Blob fallback buffer is limited to
256 MiB by default.

<details>
<summary>Saving, cancellation, and completion</summary>

When `preferFileSystemAccess` is enabled and supported, chunks are written
directly to the selected file. Other browsers materialize the stream as a
browser-managed `Blob` before starting the download. Abort signals and timeouts
cancel the active stream and propagate cancellation to its source.
Rejection does not wait for source cancellation or writer cleanup to finish.

The returned promise follows [Completion Semantics](#completion-semantics): it
resolves after the File System Access writer closes, or after the buffered Blob's
download click is dispatched when using the browser download fallback.

URL sources always use the browser download transport. File pickers require a
transient user gesture and therefore cannot be opened after an asynchronous URL
probe or transfer.

</details>

<details>
<summary>Buffer limits, progress, and scheduling</summary>

The Blob fallback buffer limit protects the browser from unbounded memory
growth. Set `maxBufferBytes` to a positive byte limit when another bound is
appropriate for the application.

Stream progress and buffer limits count decoded bytes. Progress reports a total
of `0` for encoded responses and CORS responses that do not expose
`Content-Encoding`, because `Content-Length` may describe compressed content.
Continuously ready sources periodically yield to browser tasks so timeouts,
cancellation, and rendering can run while they are consumed.

</details>

## ✅ Testing

The library includes comprehensive unit tests covering:

- 📥 FileDownloader core functionality and error handling
- 🏷️ BOM (Byte Order Mark) insertion for text files
- 📝 Default filename handling
- 💾 saveText, saveJSON, and saveCanvas implementations
- ⚠️ Canvas conversion error handling
- 🔔 Callback invocation during download lifecycle
- ⏱️ Timeout/abort behavior and phase callbacks
- 🌊 Stream-based save flow
- 📂 File System Access API preferred path

### Compatibility Matrix

- Unit tests use `jsdom` for browser APIs and Node for SSR imports and errors.
- Browser tests run in Chromium, Firefox, and WebKit through Playwright.
- Production builds target Chrome 87, Edge 88, Firefox 78, and Safari 14.
- Web page downloads use the standard anchor `download` attribute and `URL` API.
- IE-only and pre-modern browser fallbacks are intentionally excluded.

Run tests with:

```bash
pnpm test
pnpm test:browser
```

`pnpm typecheck` includes `pnpm typecheck:webext`, which checks the Downloads
API types from Chrome, Firefox, WXT and webextension-polyfill. Chrome declares
its own global `browser` alias, so its types are checked separately from Firefox.

For native extension integration tests, install Playwright Chromium and Firefox,
then run the same commands as CI.

```sh
pnpm build
npm exec --yes --package=web-ext@10.10.0 -- node --test tests/browser/webext/run.ts
```

These tests load temporary extensions and verify saved bytes, conflict
renaming, concurrent downloads, cancellation and URL ownership.
The Chromium test also passes an existing URL to an MV3 service worker.

Run `pnpm test:bundle` to rebuild the package and report the minified and
gzip sizes of a browser ESM bundle importing only `saveAs`. The test checks
that this bundle and an extension error-only bundle exclude the native
download implementation. It also loads all three entry points from a fresh
package archive and checks their declaration files.

## 🧪 Playground

The Vue playground contains interactive examples for saving text, JSON,
canvas artwork, and generated streams directly in the browser.

```bash
pnpm playground
```

Run `pnpm playground:build` to verify its production bundle.

## 🙏 Credits

- [eligrey/FileSaver.js](https://github.com/eligrey/FileSaver.js)

## 📄 License

[MIT](./LICENSE) License © 2025-PRESENT [ntnyq](https://github.com/ntnyq)
