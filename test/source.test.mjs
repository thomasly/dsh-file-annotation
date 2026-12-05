import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readSource } from '../lib/index.js'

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
