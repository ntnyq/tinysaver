import { expect, test } from '@playwright/test'
import { clickAndDownload, loadPackage } from '../package'
import type { BrowserWindow } from '../package'

declare const window: BrowserWindow

test.beforeEach(loadPackage)

test('downloads a data URL with the requested filename', async ({ page }) => {
  await page.evaluate(() => {
    document.querySelector('#save')?.addEventListener('click', () => {
      window.savePromise = window.tinysaver.saveAsAsync(
        'data:text/plain;charset=utf-8,hello%20world',
        'data-url.txt',
      )
    })
  })

  const download = await clickAndDownload(page)

  expect(download.suggestedFilename()).toBe('data-url.txt')
  expect(await download.failure()).toBeNull()
  expect(page.context().pages()).toHaveLength(1)
})

test('keeps a Blob URL alive through a delayed download click', async ({
  page,
}) => {
  await page.evaluate(() => {
    document.querySelector('#save')?.addEventListener('click', () => {
      window.savePromise = window.tinysaver.saveAsAsync(
        new Blob(['delayed content'], { type: 'text/plain' }),
        'delayed.txt',
        { clickDelay: 100, revokeTimeout: 5 },
      )
    })
  })

  const download = await clickAndDownload(page)

  expect(download.suggestedFilename()).toBe('delayed.txt')
  expect(await download.failure()).toBeNull()
})

test('opens a Blob in a new tab when requested', async ({ page }) => {
  await page.evaluate(() => {
    document.querySelector('#save')?.addEventListener('click', () => {
      window.savePromise = window.tinysaver.saveAsAsync(
        new Blob(['browser content'], { type: 'text/plain' }),
        'browser.txt',
        { openInNewTab: true },
      )
    })
  })

  const popupPromise = page.waitForEvent('popup')

  await page.click('#save')
  const popup = await popupPromise

  await page.evaluate(() => window.savePromise)

  expect(popup.url()).toMatch(/^blob:/u)
})

test('downloads a caller-owned Blob URL revoked immediately after saveAs', async ({
  page,
}) => {
  await page.evaluate(() => {
    document.querySelector('#save')?.addEventListener('click', () => {
      const url = URL.createObjectURL(
        new Blob(['hello'], { type: 'text/plain' }),
      )

      window.tinysaver.saveAs(url, 'hello.txt')
      URL.revokeObjectURL(url)
    })
  })
  const download = await clickAndDownload(page)

  expect(download.suggestedFilename()).toBe('hello.txt')
  expect(await download.failure()).toBeNull()
})
