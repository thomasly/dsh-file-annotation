import { test } from 'node:test'
import assert from 'node:assert/strict'
import { headingAt, lineAt, locateQuote, normalize } from '../lib/index.js'

test('lineAt counts 1-based lines', () => {
  const text = 'one\ntwo\nthree'
  assert.equal(lineAt(text, 0), 1)
  assert.equal(lineAt(text, 4), 2)
  assert.equal(lineAt(text, 8), 3)
})

test('normalize drops inline markdown markers but keeps their source positions', () => {
  const { text, map } = normalize('a**b** c')
  assert.equal(text, 'ab c')
  assert.equal(map.length, text.length)
  // The normalized "b" comes from source index 3.
  assert.equal(map[1], 3)
})

test('locateQuote works when the selection came from rendered markdown', () => {
  const source = '# 标题\n\n这里是**重点**，注意。\n\n下一段'
  const found = locateQuote(source, '这里是重点，注意。')
  assert.ok(found)
  assert.equal(found.line, 3)
  // The answer hands back the source form, markers included.
  assert.equal(found.source, '这里是**重点**，注意。')
})

test('locateQuote matches across a blank line the browser never rendered', () => {
  const source = '第一段内容\n\n第二段内容'
  const found = locateQuote(source, '第一段内容第二段内容')
  assert.ok(found)
  assert.equal(found.line, 1)
  assert.equal(found.endLine, 3)
})

test('locateQuote picks the occurrence nearest the position hint', () => {
  const source = '重复句子。\n'.repeat(1) + '中间内容\n'.repeat(20) + '重复句子。\n'
  const early = locateQuote(source, '重复句子。', 0)
  const late = locateQuote(source, '重复句子。', 1)
  assert.ok(early && late)
  assert.equal(early.occurrences, 2)
  assert.ok(late.line > early.line)
})

test('locateQuote returns null for a passage that is absent', () => {
  assert.equal(locateQuote('# 标题\n\n正文', '完全不存在的段落'), null)
  assert.equal(locateQuote('# 标题', ''), null)
})

test('headingAt finds the nearest preceding heading', () => {
  const source = '# 一、总览\n\n正文一\n\n## 二、风险\n\n正文二\n\n### 2.1 细节\n\n正文三'
  const at = source.indexOf('正文三')
  assert.equal(headingAt(source, at), '2.1 细节')
  assert.equal(headingAt(source, 0), '')
})
