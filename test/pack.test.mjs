import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { attrValue, isLocalReference, packHtmlResources, PACK_DEFAULTS } from '../lib/index.js'

const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
/** The packer resolves against the document directory, so keys must use the platform separator. */
const base = join(tmpdir(), 'fa-pack-fixture')
const at = name => join(base, name)

function assetReader(files) {
  return async (path, limit) => {
    const file = files[path]
    if (file === undefined) return { ok: false, reason: 'missing' }
    const bytes = Buffer.isBuffer(file) ? file : Buffer.from(file)
    if (bytes.length > limit) return { ok: false, reason: 'size' }
    return { ok: true, data: bytes }
  }
}

test('attrValue reads quoted, single-quoted and bare attributes', () => {
  assert.equal(attrValue('<img src="a.png">', 'src'), 'a.png')
  assert.equal(attrValue("<img src='a.png'>", 'src'), 'a.png')
  assert.equal(attrValue('<img src=a.png>', 'src'), 'a.png')
  assert.equal(attrValue('<img>', 'src'), null)
})

test('isLocalReference accepts relative paths and rejects schemes', () => {
  assert.equal(isLocalReference('images/a.png'), true)
  assert.equal(isLocalReference('../assets/a.png'), true)
  assert.equal(isLocalReference('data:image/png;base64,AAAA'), false)
  assert.equal(isLocalReference('https://example.com/a.png'), false)
  assert.equal(isLocalReference('//cdn.example.com/a.png'), false)
  assert.equal(isLocalReference('#anchor'), false)
})

test('pack inlines a local image and a local stylesheet', async () => {
  const html = '<link rel="stylesheet" href="style.css"><img src="a.png">'
  const packed = await packHtmlResources(html, {
    baseDir: base,
    readAsset: assetReader({
      [at('style.css')]: 'body { color: red }',
      [at('a.png')]: png,
    }),
  })
  assert.equal(packed.inlined, 2)
  assert.equal(packed.skipped, 0)
  assert.match(packed.html, /<style>body \{ color: red \}<\/style>/)
  assert.match(packed.html, /src="data:image\/png;base64,/)
})

test('pack leaves remote, data and anchor references untouched', async () => {
  const html = '<img src="https://example.com/a.png"><img src="data:image/png;base64,AAAA"><img src="#x">'
  const packed = await packHtmlResources(html, { baseDir: base, readAsset: assetReader({}) })
  assert.equal(packed.inlined, 0)
  assert.equal(packed.skipped, 0)
  assert.equal(packed.html, html)
})

test('an asset the reader refuses becomes a placeholder and counts as skipped', async () => {
  const html = '<img src="huge.png">'
  const packed = await packHtmlResources(html, {
    baseDir: base,
    readAsset: assetReader({ [at('huge.png')]: Buffer.alloc(4 * 1024 * 1024) }),
  })
  assert.equal(packed.inlined, 0)
  assert.equal(packed.skipped, 1)
  assert.equal(packed.skippedSize, 1)
  assert.match(packed.html, /data:image\/svg\+xml;base64,/)
})

test('raising maxAssetBytes inlines what the default cap refused', async () => {
  const big = Buffer.alloc(3 * 1024 * 1024, 7)
  const files = { [at('big.png')]: big }
  const strict = await packHtmlResources('<img src="big.png">', { baseDir: base, readAsset: assetReader(files) })
  assert.equal(strict.inlined, 0)
  assert.equal(strict.skippedSize, 1)
  const raised = await packHtmlResources('<img src="big.png">', {
    baseDir: base,
    maxAssetBytes: 8 * 1024 * 1024,
    readAsset: assetReader(files),
  })
  assert.equal(raised.inlined, 1)
  assert.equal(raised.skippedSize, 0)
  assert.match(raised.html, /src="data:image\/png;base64,/)
})

test('the budget stops inlining once it would be exceeded', async () => {
  const html = '<img src="a.png"><img src="b.png">'
  const packed = await packHtmlResources(html, {
    baseDir: base,
    budget: 60,
    readAsset: assetReader({ [at('a.png')]: png, [at('b.png')]: png }),
  })
  assert.equal(packed.inlined, 1)
  assert.equal(packed.skipped, 1)
  assert.equal(packed.skippedBudget, 1)
  assert.equal(packed.budget, 60)
})

test('a stylesheet bigger than the text limit is skipped without a placeholder', async () => {
  const html = '<link rel="stylesheet" href="big.css">'
  const packed = await packHtmlResources(html, {
    baseDir: base,
    readAsset: assetReader({ [at('big.css')]: 'x'.repeat(PACK_DEFAULTS.maxTextAssetBytes + 1) }),
  })
  assert.equal(packed.inlined, 0)
  assert.equal(packed.skipped, 1)
  assert.equal(packed.html, html)
})

test('packing reads real files through the same reader the route builds', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-fa-pack-'))
  try {
    await writeFile(join(dir, 'a.png'), png)
    await writeFile(join(dir, 'style.css'), 'h1 { color: blue }')
    await writeFile(join(dir, 'index.html'), '<link rel="stylesheet" href="style.css"><img src="a.png">')
    const html = await readFile(join(dir, 'index.html'), 'utf8')
    const reader = async (assetPath, limit) => {
      try {
        const info = await stat(assetPath)
        if (!info.isFile()) return { ok: false, reason: 'missing' }
        if (info.size > limit) return { ok: false, reason: 'size' }
        return { ok: true, data: await readFile(assetPath) }
      } catch (error) {
        return { ok: false, reason: 'missing' }
      }
    }
    const packed = await packHtmlResources(html, { baseDir: dir, readAsset: reader })
    assert.equal(packed.inlined, 2)
    assert.equal(packed.skipped, 0)
    assert.match(packed.html, /h1 \{ color: blue \}/)
    assert.match(packed.html, /data:image\/png;base64,/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
