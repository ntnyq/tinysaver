import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { chromium, expect, firefox } from '@playwright/test'
import { build } from 'tsdown'

async function prepare(ext: string, gecko: boolean) {
  await build({
    config: false,
    dts: false,
    entry: ['tests/browser/webext/fixtures/*.ts'],
    outDir: ext,
    platform: 'browser',
    target: 'esnext',
    tsconfig: false,
  })
  const manifest = {
    name: 'tinysaver test',
    version: '1.0',
    manifest_version: 3,
    permissions: ['downloads'],
    background: gecko
      ? { scripts: ['check.js'], type: 'module' }
      : { service_worker: 'worker.js', type: 'module' },
  }

  await writeFile(join(ext, 'manifest.json'), JSON.stringify(manifest))
  await writeFile(
    join(ext, 'check.html'),
    '<script src="check.js" type="module"></script>',
  )
}

function argumentsFor(gecko: boolean, out: string) {
  return gecko
    ? [
        '--firefox',
        firefox.executablePath(),
        '--firefox-profile',
        join(out, '..', 'profile'),
        '--profile-create-if-missing',
        '--keep-profile-changes',
        '--args=-headless',
        '--pref=browser.download.folderList=2',
        `--pref=browser.download.dir=${out}`,
        '--pref=browser.download.useDownloadDir=true',
      ]
    : [
        '-t',
        'chromium',
        '--chromium-binary',
        chromium.executablePath(),
        `--chromium-pref=download.default_directory=${out}`,
        '--args=--headless=new',
        '--args=--no-first-run',
        // Match Playwright's Chromium launch on GitHub's Ubuntu runners.
        ...(process.env['RUNNER_OS'] === 'Linux'
          ? ['--args=--no-sandbox']
          : []),
      ]
}

await Promise.all(
  ['chromium', 'firefox'].map(name =>
    test(`${name} saves, renames and cancels native extension downloads`, async t => {
      const dir = await mkdtemp(join(tmpdir(), 'tinysaver-'))
      const ext = join(dir, 'extension')
      const out = join(dir, 'out')
      const gecko = name === 'firefox'

      await mkdir(out)
      await prepare(ext, gecko)
      const child = spawn(
        'web-ext',
        ['run', '--no-reload', '-s', ext, ...argumentsFor(gecko, out)],
        { stdio: 'inherit', env: { ...process.env, TMPDIR: dir } },
      )

      t.after(async () => {
        if (child.exitCode === null && child.pid !== undefined) {
          const exit = once(child, 'exit')

          child.kill('SIGINT')
          await exit
        }

        await rm(dir, { recursive: true, force: true, maxRetries: 5 })
      })
      await once(child, 'spawn')

      // Firefox can create an empty destination before writing the report.
      await expect
        .poll(
          async () => {
            const files = await readdir(out)

            return files.includes('report.json')
              ? readFile(join(out, 'report.json'), 'utf8')
              : ''
          },
          { timeout: 25000 },
        )
        .toBe('"ok"')

      assert.equal(await readFile(join(out, 'hello.txt'), 'utf8'), 'hello')
      assert.equal(await readFile(join(out, 'concurrent.txt'), 'utf8'), 'hello')
      const files = await readdir(out)
      const renamed = files.find(file => /^hello ?\(1\)\.txt$/u.test(file))

      if (gecko) {
        assert.ok(!files.some(file => file.startsWith('native-cancel')))
      }

      assert.ok(renamed !== undefined)
      assert.equal(await readFile(join(out, renamed), 'utf8'), 'hello')
    }),
  ),
)
