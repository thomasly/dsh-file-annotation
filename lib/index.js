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
import { dirname, extname, isAbsolute, join, resolve } from 'node:path'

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

/* ----------------------------------------------------- html resources -- */

/** Assets the plugin-rendered view may inline, with their content types. */
const ASSET_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.bmp', 'image/bmp'],
  ['.ico', 'image/x-icon'],
  ['.svg', 'image/svg+xml'],
])

/**
 * Packing limits. Everything happens in memory: the packed document is a string
 * handed straight back to the browser, nothing is written anywhere. The caps exist
 * to keep the string (and the DOM built from it) from getting silly, not to keep
 * a disk clean.
 */
export const PACK_DEFAULTS = {
  budget: 12 * 1024 * 1024,
  maxBudget: 48 * 1024 * 1024,
  maxAssetBytes: 2 * 1024 * 1024,
  maxTextAssetBytes: 1024 * 1024,
  maxItems: 200,
}

/** One grey pixel, so a skipped image keeps its box instead of showing a broken icon. */
const PLACEHOLDER_IMAGE = `data:image/svg+xml;base64,${Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1" fill="#d8dbe0"/></svg>',
).toString('base64')}`

/**
 * Read one attribute out of a tag.
 * @param tag - the tag's text.
 * @param name - attribute name.
 * @returns the value, or null.
 */
export function attrValue(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag)
  if (match === null) return null
  return match[1] ?? match[2] ?? match[3] ?? null
}

/**
 * Is a reference something this machine can read from the document's directory?
 * @param reference - the attribute value.
 * @returns true for ordinary relative paths.
 */
export function isLocalReference(reference) {
  if (typeof reference !== 'string' || reference.length === 0) return false
  if (reference.startsWith('#') || reference.startsWith('//')) return false
  // data:, http:, https:, file:, mailto: … all carry their own scheme.
  return !/^[a-z][a-z0-9+.-]*:/i.test(reference)
}

/**
 * Inline the local images and stylesheets a document references, so the
 * plugin-rendered view can show them without the harness resource pipeline.
 * Fonts, `url()` inside CSS, media elements and remote URLs are deliberately left
 * alone: they are the biggest bloat for the least gain.
 * @param html - document text.
 * @param options - `baseDir`, `readAsset(path, limit)`, and the caps in {@link PACK_DEFAULTS}.
 * @returns the rewritten document plus counts, all in memory.
 */
export async function packHtmlResources(html, options) {
  const settings = { ...PACK_DEFAULTS, ...options }
  const baseDir = typeof settings.baseDir === 'string' ? settings.baseDir : '.'
  const readAsset = settings.readAsset
  const budget = Math.min(Math.max(Number(settings.budget) || PACK_DEFAULTS.budget, 1), settings.maxBudget)
  if (typeof readAsset !== 'function') throw new Error('readAsset is required')

  const matches = []
  const tagPattern = /<img\b[^>]*>|<link\b[^>]*>/gi
  for (let match = tagPattern.exec(html); match !== null; match = tagPattern.exec(html)) {
    matches.push({ start: match.index, end: match.index + match[0].length, text: match[0] })
  }

  const edits = []
  const stats = { inlined: 0, skipped: 0, skippedSize: 0, skippedMissing: 0, skippedBudget: 0, bytes: 0, items: matches.length }
  const maxAsset = Math.min(Math.max(Number(settings.maxAssetBytes) || PACK_DEFAULTS.maxAssetBytes, 1024), settings.maxBudget)
  const maxTextAsset = Math.min(Math.max(Number(settings.maxTextAssetBytes) || PACK_DEFAULTS.maxTextAssetBytes, 1024), maxAsset)

  for (const match of matches) {
    const isImage = /^<img/i.test(match.text)
    const rel = isImage ? null : attrValue(match.text, 'rel')
    const isStyle = !isImage && rel !== null && /\bstylesheet\b/i.test(rel)
    if (!isImage && !isStyle) continue
    const reference = attrValue(match.text, isImage ? 'src' : 'href')
    if (reference === null || !isLocalReference(reference)) continue

    const clean = decodeURI(reference.split('#')[0].split('?')[0])
    if (clean.length === 0) continue
    const target = isAbsolute(clean) ? clean : resolve(baseDir, clean)
    const extension = extname(target).toLowerCase()
    if (isImage && !ASSET_TYPES.has(extension)) continue
    if (isStyle && extension !== '.css') continue
    if (stats.inlined >= settings.maxItems) {
      stats.skipped += 1
      stats.skippedBudget += 1
      continue
    }

    const limit = isStyle ? maxTextAsset : maxAsset
    const result = await readAsset(target, limit)
    if (result === null || result === undefined || result.ok !== true) {
      stats.skipped += 1
      if (result !== null && result !== undefined && result.reason === 'size') stats.skippedSize += 1
      else stats.skippedMissing += 1
      if (isImage) {
        edits.push({ match, text: match.text.replace(/(\bsrc\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `$1"${PLACEHOLDER_IMAGE}"`) })
      }
      continue
    }
    const data = result.data

    if (isStyle) {
      const css = data.toString('utf8').replace(/<\/style/gi, '<\\/style')
      const cost = css.length
      if (stats.bytes + cost > budget) {
        stats.skipped += 1
        stats.skippedBudget += 1
        continue
      }
      stats.bytes += cost
      stats.inlined += 1
      const media = attrValue(match.text, 'media')
      edits.push({ match, text: `<style${media === null ? '' : ` media="${media}"`}>${css}</style>` })
      continue
    }

    const uri = `data:${ASSET_TYPES.get(extension)};base64,${data.toString('base64')}`
    const cost = uri.length
    if (stats.bytes + cost > budget) {
      stats.skipped += 1
      stats.skippedBudget += 1
      edits.push({ match, text: match.text.replace(/(\bsrc\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `$1"${PLACEHOLDER_IMAGE}"`) })
      continue
    }
    stats.bytes += cost
    stats.inlined += 1
    edits.push({ match, text: match.text.replace(/(\bsrc\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s>]+)/i, `$1"${uri}"`) })
  }

  let packed = html
  for (const edit of edits.slice().sort((left, right) => right.match.start - left.match.start)) {
    packed = `${packed.slice(0, edit.match.start)}${edit.text}${packed.slice(edit.match.end)}`
  }
  return { html: packed, ...stats, budget }
}

function sendJson(res, status, body) {  res.writeHead(status, {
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
      if (url.pathname === `${ROUTE_PREFIX}/pack`) {
        if (req.method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'use POST' })
          return
        }
        const body = await readJsonBody(req)
        const path = typeof body.path === 'string' ? body.path : ''
        if (path.length === 0) throw new Error('path is required')
        const target = await resolveReadablePath(ctx, path)
        const text = await readSource(target)
        const packed = await packHtmlResources(text, {
          baseDir: dirname(target),
          budget: typeof body.budget === 'number' ? body.budget : PACK_DEFAULTS.budget,
          maxAssetBytes: typeof body.maxAsset === 'number' ? body.maxAsset : PACK_DEFAULTS.maxAssetBytes,
          readAsset: async (assetPath, limit) => {
            try {
              const info = await stat(assetPath)
              if (!info.isFile()) return { ok: false, reason: 'missing' }
              if (info.size > limit) return { ok: false, reason: 'size' }
              return { ok: true, data: await readFile(assetPath) }
            } catch (error) {
              return { ok: false, reason: 'missing' }
            }
          },
        })
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-fa-inlined': String(packed.inlined),
          'x-fa-skipped': String(packed.skipped),
          'x-fa-skip-size': String(packed.skippedSize),
          'x-fa-skip-missing': String(packed.skippedMissing),
          'x-fa-skip-budget': String(packed.skippedBudget),
          'x-fa-bytes': String(packed.bytes),
          'x-content-type-options': 'nosniff',
        })
        res.end(packed.html)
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
