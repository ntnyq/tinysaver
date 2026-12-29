import {
  createWebExtensionSaver,
  saveBlob,
  saveBlobUrl,
} from 'tinysaver/webext'
import type {
  WebExtensionCompletedResult,
  WebExtensionSaveResult,
  WebExtensionStartedResult,
} from 'tinysaver/webext'

/**
 * Compile the consumer calls against emitted declarations without running them.
 * @param blob - Source bytes.
 * @param file - Named source.
 * @param url - Existing Blob URL.
 * @param wait - Dynamic completion policy.
 * @returns Calls checked against the public result types.
 */
export async function checkDeclarations(
  blob: Blob,
  file: File,
  url: string,
  wait: boolean,
) {
  const saver = createWebExtensionSaver({ waitForCompletion: false })
  const completed: Promise<WebExtensionCompletedResult> = saveBlob(blob)
  const started: Promise<WebExtensionStartedResult> = saver.saveBlob(file)
  const overridden: Promise<WebExtensionCompletedResult> = saver.saveBlobUrl(
    url,
    undefined,
    {
      waitForCompletion: true,
    },
  )
  const dynamic = saveBlobUrl(url, undefined, {
    waitForCompletion: wait,
  })

  // @ts-expect-error A URL cannot be used as a Blob.
  await saveBlob(url)
  // @ts-expect-error Only strings are accepted by the URL entry point.
  await saver.saveBlobUrl(file)
  // @ts-expect-error Invalid native conflict policy.
  await saveBlobUrl(url, undefined, { conflictAction: 'replace' })
  // @ts-expect-error Dynamic settings require status narrowing.
  const premature: Promise<WebExtensionCompletedResult> = dynamic

  const result: Promise<WebExtensionSaveResult> = dynamic

  return [completed, started, overridden, result, premature]
}
