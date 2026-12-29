import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'tsdown'

// Resolve the package exports from dist without the source aliases used by tsc.
const options = {
  config: false,
  dts: false,
  minify: true,
  platform: 'browser',
  tsconfig: false,
} as const

const main = await build({
  ...options,
  entry: ['tests/consumer.ts'],
  outDir: 'temp/consumer',
})

const errors = await build({
  ...options,
  clean: false,
  entry: ['tests/webext/errors.ts'],
  outDir: 'temp/webext-errors',
  write: false,
})

function javascript({ bundles }: Awaited<ReturnType<typeof build>>) {
  return bundles
    .flatMap(bundle => bundle.chunks)
    .map(chunk => (chunk.type === 'chunk' ? chunk.code : ''))
    .join('\n')
}

assert.doesNotMatch(
  javascript(main),
  /onChanged|onErased|onDownloadStarted|INVALID_BLOB_URL|WebExtensionSaveError/u,
)

const code = javascript(errors)

assert.match(code, /INVALID_BLOB_URL/u)
assert.match(code, /WebExtensionSaveError/u)
assert.doesNotMatch(
  code,
  /onChanged|onErased|createObjectURL|onDownloadStarted/u,
)

// Resolve all entries from an isolated consumer of the actual release archive.
const directory = await mkdtemp(join(tmpdir(), 'tinysaver-pack-'))

try {
  execFileSync('pnpm', ['pack', '--pack-destination', directory])
  const [archive] = await readdir(directory)

  assert.ok(archive !== undefined)
  execFileSync('tar', ['-xzf', archive], { cwd: directory })
  const files = await readdir(join(directory, 'package', 'dist'))

  for (const entry of ['index', 'stream', 'webext']) {
    assert.ok(files.includes(`${entry}.d.ts`))
  }

  const fixture = 'tests/webext/consumer.ts'
  const target = join(directory, 'package', 'consumer.ts')

  await copyFile(fixture, target)
  execFileSync(process.execPath, [target], { stdio: 'inherit' })
} finally {
  await rm(directory, { recursive: true, force: true })
}
