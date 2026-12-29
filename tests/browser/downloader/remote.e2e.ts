import { expect, test } from '@playwright/test'
import { APP_ORIGIN, clickAndDownload, loadPackage } from '../package'
import type { BrowserWindow } from '../package'

declare const window: BrowserWindow

test.beforeEach(loadPackage)

test('downloads a CORS URL without opening a file picker', async ({ page }) => {
  await page.route('https://files.example/**', async route => {
    await route.fulfill({
      body: route.request().method() === 'HEAD' ? '' : 'name\nAlice\n',
      contentType: 'text/csv',
      headers: {
        'access-control-allow-origin': '*',
      },
    })
  })
  await page.evaluate(() => {
    window.pickerCalls = 0
    Object.defineProperty(window, 'showSaveFilePicker', {
      configurable: true,
      value() {
        window.pickerCalls += 1

        return Promise.reject(new Error('Unexpected file picker'))
      },
    })
    document.querySelector('#save')?.addEventListener('click', () => {
      window.savePromise = window.tinysaver.saveAsAsync(
        'https://files.example/report.csv',
        'report.csv',
        { preferFileSystemAccess: true },
      )
    })
  })

  const download = await clickAndDownload(page)

  expect(download.suggestedFilename()).toBe('report.csv')
  expect(await page.evaluate(() => window.pickerCalls)).toBe(0)
})

test('skips HEAD for a server that only allows GET', async ({ page }) => {
  const methods: string[] = []

  await page.route('https://files.example/export', async route => {
    const method = route.request().method()

    methods.push(method)
    await route.fulfill({
      status: method === 'GET' ? 200 : 405,
      body: method === 'GET' ? 'hello' : '',
      headers: { 'access-control-allow-origin': '*' },
    })
  })

  const downloadPromise = page.waitForEvent('download')
  const result = await page.evaluate(async () => {
    const phases: string[] = []
    let received = 0
    const { tinysaver } = window

    await tinysaver.saveAsAsync('https://files.example/export', 'report.txt', {
      skipHead: true,
      onProgress(loaded) {
        received = loaded
      },
      onPhaseChange: phase => phases.push(phase),
    })

    return {
      phases,
      received,
    }
  })

  expect(methods).toEqual(['GET'])
  expect(result.phases).toEqual(['downloading', 'saving', 'completed'])
  expect(result.received).toBe(5)
  const download = await downloadPromise

  expect(download.suggestedFilename()).toBe('report.txt')
})

test('authenticates both the CORS probe and GET download', async ({ page }) => {
  const requests: Array<{
    method: string
    authorization: string | undefined
  }> = []

  await page.route('https://files.example/**', async route => {
    const request = route.request()
    const method = request.method()
    const headers = await request.allHeaders()
    const authorization = headers['authorization']

    if (method !== 'OPTIONS') {
      requests.push({ method, authorization })
    }

    await route.fulfill({
      status:
        method === 'OPTIONS' || authorization === 'Bearer test-token'
          ? 200
          : 401,
      body: method === 'GET' ? 'protected content' : '',
      contentType: 'text/plain',
      headers: {
        'access-control-allow-origin': APP_ORIGIN,
        'access-control-allow-credentials': 'true',
        'access-control-allow-headers': 'authorization',
        'access-control-allow-methods': 'HEAD, GET, OPTIONS',
      },
    })
  })

  await page.evaluate(async () => {
    await window.tinysaver.saveAsAsync(
      'https://files.example/protected.txt',
      'protected.txt',
      {
        disableClick: true,
        revokeTimeout: 0,
        fetchOptions: {
          credentials: 'include',
          headers: { Authorization: 'Bearer test-token' },
        },
      },
    )
  })

  expect(requests).toEqual([
    { method: 'HEAD', authorization: 'Bearer test-token' },
    { method: 'GET', authorization: 'Bearer test-token' },
  ])
})

test('cancels a delayed CORS download after its transfer completes', async ({
  page,
}) => {
  await page.route('https://files.example/**', async route => {
    await route.fulfill({
      body: route.request().method() === 'HEAD' ? '' : 'remote content',
      contentType: 'text/plain',
      headers: { 'access-control-allow-origin': '*' },
    })
  })
  let downloadCount = 0

  page.on('download', () => {
    downloadCount += 1
  })
  const result = await page.evaluate(async () => {
    const controller = new AbortController()

    return window.tinysaver
      .saveAsAsync('https://files.example/x.txt', 'x.txt', {
        clickDelay: 100,
        signal: controller.signal,
        timeout: 5_000,
        onPhaseChange(phase) {
          if (phase === 'saving') {
            setTimeout(() => controller.abort(), 5)
          }
        },
      })
      .then(
        () => 'completed',
        (error: unknown) =>
          error instanceof Error ? error.name : String(error),
      )
  })

  expect(result).toBe('AbortError')
  expect(downloadCount).toBe(0)
})

for (const direct of [false, true]) {
  test(
    direct
      ? 'navigates directly without probing'
      : 'opens a new tab after a failed CORS probe',
    async ({ page, context }) => {
      const url = 'https://files.example/manual'
      const methods: string[] = []

      await context.route(url, async route => {
        const method = route.request().method()

        methods.push(method)
        await route.fulfill({
          status: method === 'HEAD' ? 405 : 200,
          contentType: 'text/html',
          body: method === 'HEAD' ? '' : '<p>Manual</p>',
        })
      })
      await page.evaluate(
        input => {
          document.querySelector('#save')?.addEventListener('click', () => {
            window.savePromise = window.tinysaver.saveAsAsync(
              input.url,
              'manual',
              {
                navigateDirectly: input.direct,
              },
            )
          })
        },
        { url, direct },
      )

      const popupPromise = page.waitForEvent('popup')

      await page.click('#save')
      const popup = await popupPromise

      await page.evaluate(() => window.savePromise)
      await expect(popup.locator('p')).toHaveText('Manual')
      expect(await popup.evaluate(() => window.opener === null)).toBe(true)
      expect(methods).toEqual(direct ? ['GET'] : ['HEAD', 'GET'])
    },
  )
}
