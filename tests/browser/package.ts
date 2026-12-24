import type { Page } from '@playwright/test'
import type * as tinysaver from '../../src/index'
import type * as tinysaverStream from '../../src/stream'

export interface BrowserWindow extends Window {
  pickerCalls: number
  savePromise?: Promise<void>
  tinysaver: typeof tinysaver
  tinysaverStream: typeof tinysaverStream
}

export const APP_ORIGIN = 'https://tinysaver.test'

export async function loadPackage({ page }: { page: Page }) {
  await page.route(`${APP_ORIGIN}/**`, async route => {
    const url = new URL(route.request().url())

    if (url.pathname === '/') {
      await route.fulfill({
        contentType: 'text/html',
        body: `
          <button id="save" type="button">Save</button>
          <script type="module">
            import * as tinysaver from '/dist/index.js'
            import * as tinysaverStream from '/dist/stream.js'
            window.tinysaver = tinysaver
            window.tinysaverStream = tinysaverStream
          </script>
        `,
      })

      return
    }

    const filename = url.pathname.slice('/dist/'.length)

    if (!/^[\w-]+\.js$/u.test(filename)) {
      await route.abort()

      return
    }

    await route.fulfill({
      contentType: 'text/javascript',
      path: decodeURIComponent(
        new URL(`../../dist/${filename}`, import.meta.url).pathname,
      ),
    })
  })

  await page.goto(APP_ORIGIN)
  await page.waitForFunction(
    () => 'tinysaver' in window && 'tinysaverStream' in window,
  )
}

declare const window: BrowserWindow

export async function clickAndDownload(page: Page) {
  const downloadPromise = page.waitForEvent('download')

  await page.click('#save')
  const download = await downloadPromise

  await page.evaluate(() => window.savePromise)

  return download
}
