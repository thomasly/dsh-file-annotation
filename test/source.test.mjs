import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readSource, resolveReadablePath } from '../lib/index.js'

async function withTemp(extension, payload) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-fa-'))
  const file = join(dir, `sample${extension}`)
  await writeFile(file, payload)
  return { dir, file }
}

test('readSource returns the UTF-8 text of an HTML file without a BOM', async () => {
  const { dir, file } = await withTemp('.html', '\ufeff<!doctype html>\n<h1>标题</h1>\n')
  try {
    const text = await readSource(file)
    assert.equal(text, '<!doctype html>\n<h1>标题</h1>\n')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('readSource refuses a binary extension', async () => {
  const { dir, file } = await withTemp('.png', 'not really a png')
  try {
    await assert.rejects(() => readSource(file), /unsupported file type/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('readSource refuses content with NUL bytes', async () => {
  const { dir, file } = await withTemp('.txt', Buffer.from([0x61, 0x00, 0x62]))
  try {
    await assert.rejects(() => readSource(file), /binary file/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('readSource refuses a directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-fa-'))
  try {
    await assert.rejects(() => readSource(dir), /not a regular file/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('resolveReadablePath keeps an absolute path that exists', async () => {
  const { dir, file } = await withTemp('.html', '<p>x</p>')
  try {
    assert.equal(await resolveReadablePath(fakeContext([]), file), file)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('resolveReadablePath resolves a workspace-relative path', async () => {
  const { dir } = await withTemp('.html', '<p>x</p>')
  try {
    const resolved = await resolveReadablePath(fakeContext([{ path: dir }]), 'sample.html')
    assert.equal(resolved, join(dir, 'sample.html'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('resolveReadablePath reports the path it could not find', async () => {
  await assert.rejects(
    () => resolveReadablePath(fakeContext([]), 'definitely-not-here.html'),
    /file not found: definitely-not-here\.html/,
  )
})

/** Minimal stand-in for the Cordis context the resolver reads lazily. */
function fakeContext(workspaces) {
  return {
    get(key) {
      if (key !== 'workspaceRegistry') return undefined
      return { list: () => workspaces }
    },
  }
}
