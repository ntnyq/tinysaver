import { expect, test } from '@playwright/test'
import { loadPackage } from '../package'
import type { BrowserWindow } from '../package'
import { prepareDestination } from './destination'

declare const window: BrowserWindow

test.beforeEach(loadPackage)

test('preserves the existing file when aborted after the final stream read', async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== 'chromium',
    'Verifies the native Chromium file writer',
  )

  const destination = await prepareDestination(page, false)
  const outcome = await destination.evaluate(async ({ controller, finish }) => {
    const scheduleAbort = () =>
      queueMicrotask(controller.abort.bind(controller))
    const source = new ReadableStream<Uint8Array>(
      {
        start(sourceController) {
          sourceController.enqueue(new TextEncoder().encode('replacement'))
        },
        pull(sourceController) {
          sourceController.close()
          // Abort after the final read settles but before saving resumes.
          queueMicrotask(() => queueMicrotask(scheduleAbort))
        },
      },
      { highWaterMark: 0 },
    )
    const result = await window.tinysaverStream
      .saveStream(source, 'abort-at-eof.bin', {
        preferFileSystemAccess: true,
        signal: controller.signal,
      })
      .then(
        () => 'completed',
        (error: unknown) =>
          error instanceof Error ? error.name : String(error),
      )

    return finish(result)
  })

  expect(outcome).toEqual({
    closeCalled: false,
    abortCalled: true,
    contents: 'original',
    result: 'AbortError',
  })
})
