import assert from 'node:assert/strict'
import { build } from 'tsdown'

// Resolve the package exports from dist without the source aliases used by tsc.
const options = {
  config: false,
  dts: false,
  minify: true,
  platform: 'browser',
  tsconfig: false,
} as const

await build({
  ...options,
  entry: ['tests/consumer.ts'],
  outDir: 'temp/consumer',
})

const { bundles } = await build({
  ...options,
  clean: false,
  entry: ['tests/webext/errors.ts'],
  outDir: 'temp/webext-errors',
  write: false,
})

const code = bundles
  .flatMap(bundle => bundle.chunks)
  .map(chunk => (chunk.type === 'chunk' ? chunk.code : ''))
  .join('\n')

assert.match(code, /INVALID_BLOB_URL/u)
assert.match(code, /WebExtensionSaveError/u)
assert.doesNotMatch(
  code,
  /onChanged|onErased|createObjectURL|onDownloadStarted/u,
)
