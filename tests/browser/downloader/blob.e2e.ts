import { expect, test } from '@playwright/test'
import { clickAndDownload, loadPackage } from '../package'
import type { BrowserWindow } from '../package'

declare const window: BrowserWindow

test.beforeEach(loadPackage)

test('downloads a Blob with the requested filename', async ({ page }) => {
  await page.evaluate(() => {
    document.querySelector('#save')?.addEventListener('click', () => {
      window.savePromise = window.tinysaver.saveAsAsync(
        new Blob(['browser content'], { type: 'text/plain' }),
        'browser.txt',
      )
    })
  })

  const download = await clickAndDownload(page)

  expect(download.suggestedFilename()).toBe('browser.txt')
})

for (const { filename } of [{}, { filename: 'renamed.csv' }]) {
  test(`downloads a same-origin iframe File with ${filename ?? 'its original name'}`, async ({
    page,
  }) => {
    const isCurrentBlob = await page.evaluate(requestedName => {
      const iframe = document.createElement('iframe')

      document.body.append(iframe)
      const frameWindow = iframe.contentDocument?.defaultView

      if (!frameWindow) {
        throw new Error('Missing iframe window')
      }

      const file = new frameWindow.File(['name\nAlice\n'], 'report.csv', {
        type: 'text/csv',
      })

      document.querySelector('#save')?.addEventListener('click', () => {
        window.savePromise = window.tinysaver
          .saveAsAsync(file, requestedName)
          .finally(iframe.remove.bind(iframe))
      })

      return file instanceof Blob
    }, filename)

    expect(isCurrentBlob).toBe(false)
    const download = await clickAndDownload(page)

    expect(download.suggestedFilename()).toBe(filename ?? 'report.csv')
    expect(await download.failure()).toBeNull()
  })
}
