import { expect, test } from '@playwright/test'
import { loadPackage } from '../package'
import type { BrowserWindow } from '../package'

declare const window: BrowserWindow

test.beforeEach(loadPackage)

test('reports canvas cancellation without an uncaught browser error', async ({
  page,
}) => {
  const pageErrors: string[] = []

  page.on('pageerror', error => pageErrors.push(error.message))

  const outcome = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')

    canvas.width = 1
    canvas.height = 1
    const controller = new AbortController()
    const errors: string[] = []
    let completed = false

    await new Promise<void>(resolve => {
      window.tinysaver.saveCanvas(canvas, 'cancelled.png', {
        disableClick: true,
        signal: controller.signal,
        onComplete() {
          completed = true
          resolve()
        },
        onError(error) {
          errors.push(error.name)
          // Let the conversion callback finish before inspecting page errors.
          setTimeout(resolve, 0)
        },
      })
      controller.abort()
    })

    return {
      completed,
      errors,
    }
  })

  expect(outcome).toEqual({ completed: false, errors: ['AbortError'] })
  expect(pageErrors).toEqual([])
})
