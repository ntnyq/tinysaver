import type { Page } from '@playwright/test'

export function prepareDestination(page: Page, abortDuringClose: boolean) {
  return page.evaluateHandle(async cancelOnClose => {
    const directory = await navigator.storage.getDirectory()
    const filename = cancelOnClose
      ? 'abort-during-close.bin'
      : 'abort-at-eof.bin'
    const handle = await directory.getFileHandle(filename, { create: true })
    const initialWriter = await handle.createWritable()

    await initialWriter.write('original')
    await initialWriter.close()

    const controller = new AbortController()
    let pendingClose: Promise<void> | undefined
    let pendingAbort: Promise<void> | undefined

    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value() {
        return Promise.resolve({
          async createWritable() {
            const writer = await handle.createWritable()

            return {
              abort(reason?: unknown) {
                pendingAbort = writer.abort(reason)

                return pendingAbort
              },
              close() {
                pendingClose = writer.close()

                if (cancelOnClose) {
                  controller.abort()
                }

                return pendingClose
              },
              write(data: Blob | Uint8Array<ArrayBuffer>) {
                return writer.write(data)
              },
            }
          },
        })
      },
    })

    async function finish(result: string) {
      try {
        await Promise.allSettled([pendingClose, pendingAbort])
        const file = await handle.getFile()

        return {
          abortCalled: Boolean(pendingAbort),
          closeCalled: Boolean(pendingClose),
          contents: await file.text(),
          result,
        }
      } finally {
        delete window.showSaveFilePicker
        await directory.removeEntry(filename)
      }
    }

    return {
      controller,
      finish,
    }
  }, abortDuringClose)
}
