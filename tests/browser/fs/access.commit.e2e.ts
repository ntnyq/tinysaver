import { expect, test } from '@playwright/test'
import { loadPackage } from '../package'
import type { BrowserWindow } from '../package'
import { prepareDestination } from './destination'

declare const window: BrowserWindow

test.beforeEach(loadPackage)

for (const source of ['Blob', 'stream'] as const) {
  test(`reports the ${source} commit result when cancelled during close`, async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      'Verifies the native Chromium file writer',
    )

    const destination = await prepareDestination(page, true)
    const outcome = await destination.evaluate(
      async ({ controller, finish }, sourceKind) => {
        const errors: string[] = []
        const phases: string[] = []
        const options = {
          preferFileSystemAccess: true,
          signal: controller.signal,
          onError(error: Error) {
            errors.push(error.name)
          },
          onPhaseChange(phase: string) {
            phases.push(phase)
          },
        }
        const savePromise =
          sourceKind === 'Blob'
            ? window.tinysaver.saveAsAsync(
                new Blob(['replacement']),
                'abort-during-close.bin',
                options,
              )
            : window.tinysaverStream.saveStream(
                new Response('replacement'),
                'abort-during-close.bin',
                options,
              )
        const result = await savePromise.then(
          () => 'completed',
          (error: unknown) =>
            error instanceof Error ? error.name : String(error),
        )

        return {
          ...(await finish(result)),
          errors,
          phases,
        }
      },
      source,
    )

    expect(outcome).toEqual({
      abortCalled: false,
      closeCalled: true,
      contents: 'replacement',
      errors: [],
      phases:
        source === 'Blob'
          ? ['saving', 'completed']
          : ['downloading', 'saving', 'completed'],
      result: 'completed',
    })
  })
}
