/**
 * dsh-file-annotation — host half.
 *
 * One small job: given the absolute path of the file the user is previewing and
 * the passages they selected in the browser, find those passages in the file's
 * own bytes and answer with the *source form* of each passage plus its real line
 * numbers and enclosing heading.
 *
 * Why this exists at all: what the browser can select is the **rendered** text.
 * In Markdown that differs from the source (`**重点**` renders as `重点`), so a
 * quote taken from the DOM often cannot be matched literally by the agent. This
 * route hands back the exact source slice, which always can.
 *
 * The route is read-only, never lists directories, and refuses anything that is
 * not a regular text file of a sane size. Wire shapes are pinned in
 * ../CONTRACT.md.
 *
 * @module dsh-file-annotation
 */

import { readFile, stat } from 'node:fs/promises'
import { extname, isAbsolute, join } from 'node:path'

export const name = 'dsh-file-annotation'

const ROUTE_PREFIX = '/dsh-file-annotation'
const MAX_BODY_BYTES = 128 * 1024
const MAX_FILE_BYTES = 4 * 1024 * 1024
const MAX_QUOTES = 20
const MAX_QUOTE_CHARS = 4000
const MAX_HEADING_CHARS = 80
const SCAN_LINES_BACK = 400
const MAX_SOURCE_CHARS = 400_000

/** Extensions this route will read. Binary formats (pdf, docx, xlsx…) are refused. */
const TEXT_EXTENSIONS = new Set([
  '.md', '.markdown', '.mdx', '.txt', '.text', '.log', '.rst', '.org', '.adoc',
  '.json', '.jsonl', '.ndjson', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.env',
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.kts', '.swift', '.c', '.h', '.cc', '.cpp', '.hpp',
  '.cs', '.php', '.pl', '.lua', '.r', '.m', '.mm', '.scala', '.clj', '.ex', '.exs', '.dart',
  '.sh', '.bash', '.zsh', '.fish', '.ps1', '.bat', '.cmd', '.sql', '.graphql', '.gql',
  '.html', '.htm', '.xml', '.svg', '.css', '.scss', '.sass', '.less', '.csv', '.tsv',
  '.diff', '.patch', '.tex', '.bib', '.ipynb', '.dockerfile', '.gitignore', '.editorconfig',
])

const HEADING_PATTERNS = [
  /^#{1,6}\s+\S/,                        // Markdown ATX heading
  /^第[一二三四五六七八九十百零〇\d]+[章节条部分篇]/,
  /^[一二三四五六七八九十]+[、.．]\s*\S/,       // 一、 二、
  /^\d+(?:\.\d+)*[、.．]\s*\S/,                // 1.  1.2.
  /^[（(][一二三四五六七八九十\d]+[）)]\s*\S/, // （一）
]

/** Characters that Markdown makes disappear when rendering. */
const INLINE_MARKERS = new Set(['*', '`', '~'])

/**
 * Prepare a text for tolerant matching while remembering where every surviving
 * character came from. Whitespace collapses to one space (or disappears entirely
 * in `compact` mode) and inline Markdown markers are dropped, so a quote taken
 * from rendered text still lands on the source, and the answer can hand back the
 * source slice *including* the markers.
 * @param text - source or quoted text.
 * @param compact - drop whitespace instead of collapsing it.
 * @returns the normalized text and, per normalized character, its source index.
 */
export function normalize(text, compact = false) {
  const chars = []
  const map = []
  let pendingSpace = false
  let started = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '\u200b' || char === '\u200d' || char === '\ufeff') continue
    if (INLINE_MARKERS.has(char)) continue
    if (/\s/.test(char)) {
      if (!started || compact) continue
      pendingSpace = true
      continue
    }
    if (pendingSpace) {
      chars.push(' ')
      map.push(index - 1)
      pendingSpace = false
    }
    started = true
    chars.push(char)
    map.push(index)
  }
  return { text: chars.join(''), map }
}

/**
 * Count the 1-based line holding one source offset.
 * @param text - source text.
 * @param offset - source character offset.
 * @returns the 1-based line number.
 */
export function lineAt(text, offset) {
  let line = 1
  for (let index = 0; index < offset && index < text.length; index += 1) {
    if (text[index] === '\n') line += 1
  }
  return line
}

/**
 * Find the nearest preceding line that looks like a heading.
 * @param text - source text.
 * @param offset - source character offset to look back from.
 * @returns the cleaned heading text, or an empty string.
 */
export function headingAt(text, offset) {
  const lines = text.slice(0, offset).split('\n')
  const from = Math.max(0, lines.length - SCAN_LINES_BACK)
  for (let index = lines.length - 1; index >= from; index -= 1) {
    const line = lines[index].trim()
    if (line.length === 0 || line.length > 140) continue
    if (!HEADING_PATTERNS.some(pattern => pattern.test(line))) continue
    return line.replace(/^#{1,6}\s+/, '').replace(/[*_`~]/g, '').slice(0, MAX_HEADING_CHARS)
  }
  return ''
}

/**
 * Locate one passage in the source text.
 * @param text - source text.
 * @param quote - passage as the browser saw it (rendered, so whitespace and inline Markdown markers are not significant).
 * @param hint - optional 0..1 position the browser reported, used to pick between repeats.
 * @returns the source slice and its position, or `null` when the passage is absent.
 */
export function locateQuote(text, quote, hint) {
  const spaced = matchIn(text, quote, hint, false)
  if (spaced !== null) return spaced
  return matchIn(text, quote, hint, true)
}

/**
 * Run one matching pass.
 * @param text - source text.
 * @param quote - quoted passage.
 * @param hint - optional 0..1 position hint.
 * @param compact - compare without any whitespace.
 * @returns the located passage, or `null`.
 */
function matchIn(text, quote, hint, compact) {
  const needle = normalize(quote, compact).text
  if (needle.length === 0) return null
  const source = normalize(text, compact)
  if (source.text.length === 0) return null
  const hits = []
  let from = 0
  for (;;) {
    const at = source.text.indexOf(needle, from)
    if (at < 0) break
    hits.push(at)
    from = at + 1
    if (hits.length >= 400) break
  }
  if (hits.length === 0) return null
  let chosen = hits[0]
  if (hits.length > 1 && typeof hint === 'number' && hint >= 0 && hint <= 1) {
    const target = hint * Math.max(1, source.text.length - needle.length)
    chosen = hits.reduce((best, at) => (Math.abs(at - target) < Math.abs(best - target) ? at : best), hits[0])
  }
  const start = source.map[chosen]
  const end = source.map[chosen + needle.length - 1] + 1
  return {
    start,
    end,
    source: text.slice(start, end),
    line: lineAt(text, start),
    endLine: lineAt(text, Math.max(start, end - 1)),
    occurrences: hits.length,
  }
}

/**
 * Turn a path the client sent into a readable file path.
 *
 * Sidebars hand us whatever their tab carries, which for one of them is a
 * workspace-relative path (`docs/report.html`). Try the path as given, then the
 * same path under every registered workspace root, then the process directory.
 * @param ctx - plugin context (read lazily; the registry may mount late).
 * @param raw - path from the browser.
 * @returns the first candidate that is a regular file, else the raw path.
 */
export async function resolveReadablePath(ctx, raw) {
  const candidates = []
  if (isAbsolute(raw)) {
    candidates.push(raw)
  } else {
    candidates.push(raw)
    let registry
    try {
      registry = ctx.get('workspaceRegistry')
    } catch (error) {
      registry = undefined
    }
    let workspaces = []
    try {
      workspaces = registry?.list?.() ?? []
    } catch (error) {
      workspaces = []
    }
    for (const workspace of workspaces) {
      const root = [workspace?.path, workspace?.directory, workspace?.root]
        .find(value => typeof value === 'string' && value.length > 0)
      if (root !== undefined) candidates.push(join(root, raw))
    }
    candidates.push(join(process.cwd(), raw))
  }
  for (const candidate of candidates) {
    try {
      const info = await stat(candidate)
      if (info.isFile()) return candidate
    } catch (error) {
      /* try the next candidate */
    }
  }
  throw new Error(`file not found: ${raw}`)
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(body))
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('request body must be a JSON object')
  }
  return parsed
}

/**
 * Read one text file under the documented limits.
 * @param path - absolute path reported by the preview.
 * @returns the file's UTF-8 text without a byte-order mark.
 */
export async function readSource(path) {
  const info = await stat(path)
  if (!info.isFile()) throw new Error('not a regular file')
  if (info.size > MAX_FILE_BYTES) throw new Error('file is too large to locate in')
  const lower = path.toLowerCase()
  const extension = extname(lower)
  if (extension.length > 0 && !TEXT_EXTENSIONS.has(extension)) {
    throw new Error(`unsupported file type: ${extension}`)
  }
  const buffer = await readFile(path)
  if (buffer.includes(0)) throw new Error('binary file')
  return buffer.toString('utf8').replace(/^\ufeff/, '')
}

function createHandler(ctx) {
  return async function handler(req, res) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    try {
      if (url.pathname === `${ROUTE_PREFIX}/health`) {
        sendJson(res, 200, { ok: true, value: { ready: true } })
        return
      }
      if (url.pathname === `${ROUTE_PREFIX}/source`) {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'use POST' })
          return
        }
        const body = await readJsonBody(req)
        const path = typeof body.path === 'string' ? body.path : ''
        if (path.length === 0) throw new Error('path is required')
        const text = await readSource(await resolveReadablePath(ctx, path))
        const truncated = text.length > MAX_SOURCE_CHARS
        sendJson(res, 200, {
          ok: true,
          value: {
            text: truncated ? text.slice(0, MAX_SOURCE_CHARS) : text,
            truncated,
            characters: text.length,
          },
        })
        return
      }
      if (url.pathname !== `${ROUTE_PREFIX}/locate`) {
        sendJson(res, 404, { ok: false, error: 'not found' })
        return
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'use POST' })
        return
      }
      const body = await readJsonBody(req)
      const path = typeof body.path === 'string' ? body.path : ''
      if (path.length === 0) throw new Error('path is required')
      const quotes = Array.isArray(body.quotes)
        ? body.quotes.filter(quote => typeof quote === 'string' && quote.length > 0).slice(0, MAX_QUOTES)
        : []
      const hints = Array.isArray(body.hints) ? body.hints : []
      const text = await readSource(await resolveReadablePath(ctx, path))
      const items = quotes.map((quote, index) => {
        const found = locateQuote(text, quote.slice(0, MAX_QUOTE_CHARS), typeof hints[index] === 'number' ? hints[index] : undefined)
        if (found === null) return { found: false }
        return {
          found: true,
          source: found.source,
          line: found.line,
          endLine: found.endLine,
          heading: headingAt(text, found.start),
          occurrences: found.occurrences,
        }
      })
      sendJson(res, 200, { ok: true, value: { items } })
    } catch (error) {
      sendJson(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
}

/**
 * Register the source-location route on the shared web server.
 * @param ctx - owning plugin context.
 */
export function apply(ctx) {
  ctx.inject(['webServer'], (webCtx) => {
    const handler = createHandler(ctx)
    webCtx.effect(
      () => webCtx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler }),
      'dsh-file-annotation: locate route',
    )
  })
}
