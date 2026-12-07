/**
 * dsh-file-annotation — browser half.
 *
 * One toolbar entry in the document preview's header, three things behind it:
 *   1. select text in the preview → a floating 「加批注」 button → a small editor,
 *      repeated as often as you like; each saved annotation is highlighted in
 *      place and numbered 1, 2, 3…
 *   2. the entry's popover lists every annotation on the current file (jump,
 *      edit, delete, clear all) and reports what the last selection looked like,
 *      so a renderer that swallows selections is diagnosable without DevTools.
 *   3. 「发送到对话」 composes the file path, the source form of each passage and
 *      your comments, then appends it to the current session's composer through
 *      the conversation input facade — never over your existing draft.
 *
 * The host half's `/dsh-file-annotation/locate` route is asked for the source
 * form and real line numbers, because what the browser can select is rendered
 * text (Markdown syntax is gone) — see ../CONTRACT.md.
 *
 * Selection is read from `window.getSelection()` and traced back through the
 * selection's own anchor, never through this entry's DOM: the header is a
 * sibling of the body, PDF bodies carry their own layout, and split panes exist.
 */
window.__ModuleLoader__.load({
  id: 'dsh-file-annotation',
  factory(require) {
    const React = require('react')
    const { Fragment, useCallback, useEffect, useRef, useState } = React
    const h = React.createElement
    let ReactDOM = null
    try {
      ReactDOM = require('react-dom')
    } catch (error) {
      console.warn('[dsh-file-annotation] react-dom unavailable; overlays render inline', error)
    }
    let ReactDOMClient = null
    try {
      ReactDOMClient = require('react-dom/client')
    } catch (error) {
      console.warn('[dsh-file-annotation] react-dom/client unavailable; markdown entry disabled', error)
    }

    const NS = 'dsh-file-annotation'
    const SLOT = 'sidebar.right.tab.document.actions'
    const ROUTE = '/dsh-file-annotation'
    const STORAGE_PREFIX = 'dsh-file-annotation:v1:'
    const CONTENT_SELECTOR = '[data-textpreview-content]'
    const STYLE_ID = 'dsh-file-annotation-style'
    const MAX_QUOTE = 1500
    const MAX_QUOTE_IN_MESSAGE = 1000
    const PANEL_WIDTH = 340

    /* -------------------------------------------------------------- i18n -- */

    const ZH = {
      'entry.label': '批注',
      'entry.tooltip': '在预览里选中文字，就能给它加批注',
      'action.add': '加批注',
      'editor.placeholder': '写你要 Agent 怎么改，或你想说明什么（可以留空，只标位置）',
      'editor.save': '保存',
      'editor.cancel': '取消',
      'editor.hint': 'Ctrl+Enter 保存，Esc 取消',
      'panel.title': '文件批注',
      'panel.count': '{n} 处',
      'panel.empty': '还没有批注。在预览里选中一段文字，点浮出的「加批注」。',
      'panel.fromSelection': '用当前选区加批注',
      'panel.diag.none': '还没监听到选区',
      'panel.diag.empty': '选区是空的',
      'panel.diag.ownui': '选区落在批注界面自己身上',
      'panel.diag.editable': '选区在输入框里',
      'panel.diag.norect': '拿不到选区位置',
      'panel.diag.toolong': '选区太长（超过 {max} 字）',
      'panel.diag.ok': '已识别选区 {n} 字{nearby}',
      'panel.diag.okInside': '（已定位）',
      'panel.diag.okOutside': '（没落在预览容器里，仍可批注）',
      'panel.standaloneNote': '这个查看器里暂时不叠高亮，但批注会照常发进对话。',
      'panel.sourceTitle': '源码批注',
      'panel.sourceLines': '{n} 行',
      'panel.sourceLoading': '正在读取源码…',
      'panel.sourceFailed': '读不到源码：{message}',
      'panel.sourceRouteMissing': '宿主半身还是旧代码——重启一次 dsh web，这个面板就能读到源码（前端刷新不管用）。',
      'panel.renderTitle': '渲染预览',
      'panel.showSource': '显示源码',
      'panel.showRendered': '显示渲染',
      'panel.renderHint': '这个渲染由插件自己完成（禁脚本的同源 iframe）：外链资源与字体不内联，选中文字照样能加批注。',
      'panel.packStats': '已内联 {n} 个本地资源（{mb} MB），跳过 {m} 个',
      'panel.packSkipSize': '其中 {n} 个超过单片上限',
      'panel.packSkipBudget': '其中 {n} 个超出总量预算',
      'panel.packSkipMissing': '其中 {n} 个读不到',
      'panel.packRaise': '提高上限重载（单片 2→8 MB，总量 12→40 MB）',
      'panel.scriptsOff': '脚本：关',
      'panel.scriptsOn': '脚本：开',
      'panel.scriptsHint': '启用后页面脚本会运行；它与 DSH 同源，能读写本页的同源数据，只对可信文件开启。',
      'panel.scriptsWarn': '脚本已启用：这份页面与 DSH 同源，脚本可以读写当前页面的同源数据（包括 localStorage 里的批注）。只在你信任的 HTML 上使用。',
      'panel.fullscreen': '全屏',
      'panel.exitFullscreen': '退出全屏',
      'panel.webFullscreen': '网页全屏（只铺满浏览器页面）',
      'panel.exitWebFullscreen': '退出网页全屏',
      'panel.screenFullscreen': '全屏（铺满整块屏幕）',
      'panel.exitScreenFullscreen': '退出全屏',
      'panel.sourceTruncated': '文件较大，只显示前 40 万个字符',
      'panel.sourceHint': '在源码里选中文字就能写批注——HTML 预览是隔离的 iframe，页外选不到渲染后的文字。',
      'panel.send': '发送到对话',
      'panel.sending': '发送中…',
      'panel.clear': '清空',
      'panel.clearConfirm': '确定清空？',
      'panel.remove': '删除',
      'panel.edit': '编辑',
      'panel.line': '第 {line} 行',
      'panel.lineRange': '第 {from}–{to} 行',
      'panel.page': '第 {page} 页',
      'panel.pageRange': '第 {from}–{to} 页',
      'panel.commentEmpty': '（只标了位置）',
      'send.done': '已放进输入框，补一句话再发送',
      'send.copied': '输入框没接上，内容已复制，粘贴即可',
      'send.empty': '还没有批注',
      'send.failed': '没能放进输入框',
      'send.badSelection': '先选中文字再加批注',
      'block.head': '我在文件「{name}」上标了 {n} 处批注：',
      'block.path': '文件：{path}',
      'block.quote': '   原文：「{quote}」',
      'block.comment': '   我的批注：{comment}',
    }

    const EN = {
      'entry.label': 'Annotate',
      'entry.tooltip': 'Select text in the preview to leave an annotation',
      'action.add': 'Annotate',
      'editor.placeholder': 'What should the agent change, or what do you mean? (Leave empty to just mark the spot.)',
      'editor.save': 'Save',
      'editor.cancel': 'Cancel',
      'editor.hint': 'Ctrl+Enter saves, Esc cancels',
      'panel.title': 'Annotations',
      'panel.count': '{n}',
      'panel.empty': 'No annotations yet. Select a passage in the preview and click Annotate.',
      'panel.fromSelection': 'Annotate the current selection',
      'panel.diag.none': 'No selection seen yet',
      'panel.diag.empty': 'The selection is empty',
      'panel.diag.ownui': 'The selection is on the annotation UI itself',
      'panel.diag.editable': 'The selection is inside an input',
      'panel.diag.norect': 'The selection has no measurable rects',
      'panel.diag.toolong': 'The selection is too long (over {max} characters)',
      'panel.diag.ok': 'Selection seen: {n} characters{nearby}',
      'panel.diag.okInside': ' (located)',
      'panel.diag.okOutside': ' (outside the preview container, still annotatable)',
      'panel.standaloneNote': 'This viewer cannot take highlights yet, but annotations still reach the chat.',
      'panel.sourceTitle': 'Source annotations',
      'panel.sourceLines': '{n} lines',
      'panel.sourceLoading': 'Reading the source…',
      'panel.sourceFailed': 'Could not read the source: {message}',
      'panel.sourceRouteMissing': 'The host half is still the old build: restart dsh web once and this pane can read the source.',
      'panel.renderTitle': 'Rendered preview',
      'panel.showSource': 'Show source',
      'panel.showRendered': 'Show rendered',
      'panel.renderHint': 'Rendered by the plugin itself (same-origin iframe, scripts off): remote resources and fonts are not inlined, but text can still be annotated.',
      'panel.packStats': 'Inlined {n} local assets ({mb} MB), skipped {m}',
      'panel.packSkipSize': '{n} over the per-item limit',
      'panel.packSkipBudget': '{n} over the total budget',
      'panel.packSkipMissing': '{n} unreadable',
      'panel.packRaise': 'Raise the limits and reload (2→8 MB per item, 12→40 MB total)',
      'panel.scriptsOff': 'Scripts: off',
      'panel.scriptsOn': 'Scripts: on',
      'panel.scriptsHint': 'Runs the page scripts. Same-origin with DSH, so they can read and write this origin’s data — only for files you trust.',
      'panel.scriptsWarn': 'Scripts are on: this page shares the DSH origin, so its scripts can read and write same-origin data (including the annotations in localStorage). Only use this on HTML you trust.',
      'panel.fullscreen': 'Full screen',
      'panel.exitFullscreen': 'Exit full screen',
      'panel.webFullscreen': 'Fill the browser page',
      'panel.exitWebFullscreen': 'Stop filling the page',
      'panel.screenFullscreen': 'Full screen (whole monitor)',
      'panel.exitScreenFullscreen': 'Exit full screen',
      'panel.sourceTruncated': 'Large file: only the first 400,000 characters are shown',
      'panel.sourceHint': 'Select text in the source to annotate it — the HTML preview runs in an isolated iframe, so its rendered text cannot be selected from outside.',
      'panel.send': 'Send to chat',
      'panel.sending': 'Sending…',
      'panel.clear': 'Clear',
      'panel.clearConfirm': 'Clear all?',
      'panel.remove': 'Delete',
      'panel.edit': 'Edit',
      'panel.line': 'line {line}',
      'panel.lineRange': 'lines {from}–{to}',
      'panel.page': 'page {page}',
      'panel.pageRange': 'pages {from}–{to}',
      'panel.commentEmpty': '(marked only)',
      'send.done': 'Written into the composer — add a line, then send',
      'send.copied': 'Composer unavailable; the block is on your clipboard',
      'send.empty': 'No annotations yet',
      'send.failed': 'Could not reach the composer',
      'send.badSelection': 'Select some text first',
      'block.head': 'I annotated {n} passage(s) in "{name}":',
      'block.path': 'File: {path}',
      'block.quote': '   Source: "{quote}"',
      'block.comment': '   Comment: {comment}',
    }

    const DICTS = { zh: ZH, en: EN }

    function format(template, vars) {
      if (vars === undefined) return template
      return template.replace(/\{(\w+)\}/g, (whole, key) => (key in vars ? String(vars[key]) : whole))
    }

    function createTranslator(ctx) {
      const listeners = new Set()
      let localeService
      try {
        localeService = ctx.get('locale')
      } catch (error) {
        localeService = undefined
      }
      const compute = () => {
        try {
          const snapshot = localeService?.getSnapshot?.() ?? localeService?.getLocale?.()
          const id = String(snapshot?.locale ?? snapshot?.id ?? snapshot?.current ?? snapshot?.preference ?? '')
          const lower = id.toLowerCase()
          if (lower.startsWith('zh')) return 'zh'
          if (lower.startsWith('en')) return 'en'
        } catch (error) {
          /* keep the fallback */
        }
        return 'zh'
      }
      if (localeService !== undefined && typeof localeService.register === 'function') {
        try {
          localeService.register(NS, 'zh', ZH)
          localeService.register(NS, 'en', EN)
        } catch (error) {
          console.warn('[dsh-file-annotation] locale registration failed', error)
        }
      }
      let current = compute()
      if (localeService !== undefined && typeof localeService.subscribe === 'function') {
        try {
          localeService.subscribe(() => {
            const next = compute()
            if (next === current) return
            current = next
            for (const listener of listeners) {
              try {
                listener()
              } catch (error) {
                console.warn('[dsh-file-annotation] locale listener failed', error)
              }
            }
          })
        } catch (error) {
          /* no live locale updates */
        }
      }
      const t = (key, vars) => format((DICTS[current] ?? EN)[key] ?? EN[key] ?? key, vars)
      return {
        t,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
    }

    function useLocaleVersion(translator) {
      const [, force] = useState(0)
      useEffect(() => translator.subscribe(() => force(value => value + 1)), [translator])
    }

    /* ----------------------------------------------------------- storage -- */

    function isAnnotation(value) {
      return value !== null && typeof value === 'object'
        && typeof value.id === 'string'
        && typeof value.quote === 'string'
        && value.quote.length > 0
    }

    function loadAnnotations(path) {
      if (path.length === 0) return []
      try {
        const raw = window.localStorage.getItem(STORAGE_PREFIX + path)
        if (raw === null) return []
        const parsed = JSON.parse(raw)
        return Array.isArray(parsed) ? parsed.filter(isAnnotation) : []
      } catch (error) {
        return []
      }
    }

    function saveAnnotations(path, items) {
      if (path.length === 0) return
      try {
        window.localStorage.setItem(STORAGE_PREFIX + path, JSON.stringify(items))
      } catch (error) {
        console.warn('[dsh-file-annotation] could not persist annotations', error)
      }
    }

    /* ------------------------------------------------------- text index -- */

    function nodeElement(node) {
      if (node === null || node === undefined) return null
      return node.nodeType === 1 ? node : node.parentElement ?? null
    }

    /** Concatenate the text nodes of one root (in any document), keeping node offsets. */
    function buildIndex(root) {
      const doc = root.ownerDocument ?? document
      const nodes = []
      const parts = []
      let total = 0
      const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (node.nodeValue === null || node.nodeValue.length === 0) return NodeFilter.FILTER_REJECT
          const element = node.parentElement
          if (element === null) return NodeFilter.FILTER_REJECT
          if (element.closest('[data-fa-ui]') !== null) return NodeFilter.FILTER_REJECT
          const tag = element.tagName
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return NodeFilter.FILTER_REJECT
          return NodeFilter.FILTER_ACCEPT
        },
      })
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node.nodeValue
        nodes.push({ node, start: total, end: total + text.length })
        parts.push(text)
        total += text.length
      }
      return { text: parts.join(''), nodes, doc, root }
    }

    /** Character offset of one DOM boundary measured from the content root. */
    function absoluteOffset(root, node, offset) {
      try {
        const probe = (root.ownerDocument ?? document).createRange()
        probe.selectNodeContents(root)
        probe.setEnd(node, offset)
        return probe.toString().length
      } catch (error) {
        return -1
      }
    }

    function locateOffset(index, offset) {
      let low = 0
      let high = index.nodes.length - 1
      while (low <= high) {
        const mid = (low + high) >> 1
        const entry = index.nodes[mid]
        if (offset < entry.start) high = mid - 1
        else if (offset > entry.end) low = mid + 1
        else {
          const length = entry.node.nodeValue.length
          return { node: entry.node, offset: Math.max(0, Math.min(offset - entry.start, length)) }
        }
      }
      return null
    }

    function rangeForOffsets(index, start, end) {
      const from = locateOffset(index, start)
      const to = locateOffset(index, end)
      if (from === null || to === null) return null
      const range = index.doc.createRange()
      range.setStart(from.node, from.offset)
      range.setEnd(to.node, to.offset)
      return range
    }

    function looseIndex(index) {
      if (index.loose !== undefined) return index.loose
      const chars = []
      const map = []
      for (let position = 0; position < index.text.length; position += 1) {
        const char = index.text[position]
        if (/\s/.test(char)) continue
        chars.push(char)
        map.push(position)
      }
      index.loose = { text: chars.join(''), map }
      return index.loose
    }

    function looseFind(index, quote, from) {
      const loose = looseIndex(index)
      const needle = quote.replace(/\s+/g, '')
      if (needle.length === 0) return null
      let at = -1
      if (from > 0) {
        let startAt = 0
        while (startAt < loose.map.length && loose.map[startAt] < from) startAt += 1
        at = loose.text.indexOf(needle, Math.max(0, startAt - 40))
        if (at < 0) at = loose.text.indexOf(needle)
      } else {
        at = loose.text.indexOf(needle)
      }
      if (at < 0) return null
      const start = loose.map[at]
      const last = loose.map[at + needle.length - 1]
      if (start === undefined || last === undefined) return null
      return { start, end: last + 1 }
    }

    function findQuote(index, item, from) {
      const quote = typeof item.quote === 'string' ? item.quote : ''
      if (quote.length === 0) return null
      const stored = typeof item.start === 'number' ? item.start : -1
      if (stored >= 0) {
        const at = index.text.indexOf(quote, Math.max(0, stored - 400))
        if (at >= 0 && Math.abs(at - stored) <= 400) return { start: at, end: at + quote.length }
      }
      const first = index.text.indexOf(quote)
      if (first >= 0) {
        if (first >= from) return { start: first, end: first + quote.length }
        const later = index.text.indexOf(quote, from)
        if (later >= 0) return { start: later, end: later + quote.length }
        return { start: first, end: first + quote.length }
      }
      return looseFind(index, quote, from)
    }

    /* ---------------------------------------------------------- geometry -- */

    function locationOf(range, content) {
      const startElement = nodeElement(range.startContainer)
      if (startElement === null) return { kind: 'text' }
      const lineNode = startElement.closest('[data-textpreview-line]')
      if (lineNode !== null && content.contains(lineNode)) {
        const line = Number(lineNode.getAttribute('data-textpreview-line'))
        const endElement = nodeElement(range.endContainer)
        const endNode = endElement === null ? null : endElement.closest('[data-textpreview-line]')
        const endLine = endNode === null ? line : Number(endNode.getAttribute('data-textpreview-line'))
        if (Number.isFinite(line)) {
          return { kind: 'line', line: line + 1, endLine: (Number.isFinite(endLine) ? endLine : line) + 1 }
        }
      }
      const pageNode = startElement.closest('[data-pdf-page]')
      if (pageNode !== null && content.contains(pageNode)) {
        const page = Number(pageNode.getAttribute('data-pdf-page'))
        const endElement = nodeElement(range.endContainer)
        const endNode = endElement === null ? null : endElement.closest('[data-pdf-page]')
        const endPage = endNode === null ? page : Number(endNode.getAttribute('data-pdf-page'))
        if (Number.isFinite(page)) return { kind: 'page', page, endPage: Number.isFinite(endPage) ? endPage : page }
      }
      return { kind: 'text' }
    }

    function headingOf(node, content) {
      const element = nodeElement(node)
      if (element === null || content === null) return ''
      let found = ''
      const headings = content.querySelectorAll('h1, h2, h3, h4, h5, h6')
      for (const heading of headings) {
        if ((heading.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
          found = (heading.textContent ?? '').trim()
        }
      }
      return found.slice(0, 80)
    }

    function placeAddButton(rects) {
      const last = rects[rects.length - 1]
      const width = 92
      return {
        left: Math.max(8, Math.min(window.innerWidth - width - 8, last.right - width)),
        top: Math.min(window.innerHeight - 44, last.bottom + 8),
      }
    }

    function sameMarks(left, right) {
      if (left.length !== right.length) return false
      return JSON.stringify(left) === JSON.stringify(right)
    }

    /**
     * Highlight rectangles for every annotation that can still be found.
     * @param content - root element (the preview body, our source pane, or the
     *   rendered iframe's body).
     * @param items - annotations.
     * @param offset - viewport offset of the iframe hosting `content`, or null.
     */
    function computeMarks(content, items, offset) {
      const index = buildIndex(content)
      const shiftX = offset === null || offset === undefined ? 0 : offset.left
      const shiftY = offset === null || offset === undefined ? 0 : offset.top
      const marks = []
      const ranges = new Map()
      let cursor = 0
      items.forEach((item, position) => {
        const found = findQuote(index, item, cursor)
        if (found === null) return
        const range = rangeForOffsets(index, found.start, found.end)
        if (range === null) return
        const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 1.5 && rect.height > 1)
        if (rects.length === 0) return
        cursor = Math.max(cursor, found.start + 1)
        ranges.set(item.id, range)
        const mapped = rects.map(rect => ({
          left: rect.left + shiftX,
          top: rect.top + shiftY,
          width: rect.width,
          height: rect.height,
        }))
        const last = mapped[mapped.length - 1]
        marks.push({
          id: item.id,
          order: position + 1,
          rects: mapped,
          badge: { left: last.left + last.width - 1, top: last.top + 1 },
        })
      })
      return { marks, ranges }
    }

    /* ----------------------------------------------------------- compose -- */

    function pathName(path) {
      const parts = path.split(/[\\/]/)
      return parts[parts.length - 1] || path
    }

    function whereLabel(item, t) {
      const parts = []
      if (item.kind === 'line' && Number.isFinite(item.line)) {
        parts.push(item.endLine !== undefined && item.endLine !== item.line
          ? t('panel.lineRange', { from: item.line, to: item.endLine })
          : t('panel.line', { line: item.line }))
      } else if (item.kind === 'page' && Number.isFinite(item.page)) {
        parts.push(item.endPage !== undefined && item.endPage !== item.page
          ? t('panel.pageRange', { from: item.page, to: item.endPage })
          : t('panel.page', { page: item.page }))
      }
      if (typeof item.heading === 'string' && item.heading.length > 0) parts.push(`「${item.heading}」`)
      return parts.join(' / ')
    }

    function buildBlock(path, items, t) {
      const lines = []
      lines.push(t('block.head', { name: pathName(path), n: items.length }))
      lines.push('')
      lines.push(t('block.path', { path }))
      items.forEach((item, position) => {
        const where = whereLabel(item, t)
        const quote = typeof item.source === 'string' && item.source.length > 0 ? item.source : item.quote
        lines.push('')
        lines.push(`${position + 1}.${where.length > 0 ? ' ' + where : ''}`)
        lines.push(t('block.quote', { quote: quote.length > MAX_QUOTE_IN_MESSAGE ? `${quote.slice(0, MAX_QUOTE_IN_MESSAGE)}…` : quote }))
        if (typeof item.comment === 'string' && item.comment.trim().length > 0) {
          lines.push(t('block.comment', { comment: item.comment.trim() }))
        }
      })
      return lines.join('\n')
    }

    /** Append to the current session's composer through the conversation input facade. */
    function placeInComposer(ctx, sessionId, text) {
      try {
        const sessions = ctx.get('sessions')
        if (sessions === null || sessions === undefined || sessionId === undefined) return false
        let scope
        if (typeof sessions.binding === 'function') {
          const binding = sessions.binding(sessionId)
          scope = binding?.ctx
        }
        if (scope === undefined && typeof sessions.scope === 'function') scope = sessions.scope(sessionId)
        if (scope === undefined) return false
        const conversation = scope.get('conversation')
        if (conversation === null || conversation === undefined) return false
        if (typeof conversation.input?.for !== 'function') return false
        const input = conversation.input.for(scope)
        const state = input?.state?.getSnapshot?.()
        if (state === undefined || typeof state.draftRev !== 'number' || typeof state.draft !== 'string') return false
        if (state.phase !== 'plain' && state.phase !== 'claimed') return false
        const occurrences = Array.isArray(state.occurrences) ? state.occurrences : []
        const end = state.draft.length - occurrences.reduce((extra, occurrence) => extra + Math.max(0, occurrence.length - 1), 0)
        if (!Number.isSafeInteger(end) || end < 0) return false
        const lead = end > 0 && !/\s$/u.test(state.draft) ? '\n\n' : ''
        if (input.insertText(`${lead}${text}`, { start: end, end, draftRev: state.draftRev }) !== true) return false
        if (typeof input.focus === 'function') input.focus()
        return true
      } catch (error) {
        console.warn('[dsh-file-annotation] composer insertion failed', error)
        return false
      }
    }

    /* ------------------------------------------------------------- entry -- */

    function findPreviewRoot(element) {
      let node = element
      while (node !== null && node !== undefined && node !== document.body) {
        if (typeof node.querySelector === 'function' && node.querySelector(CONTENT_SELECTOR) !== null) return node
        node = node.parentElement
      }
      return null
    }

    function Overlay({ children }) {
      if (ReactDOM !== null && typeof ReactDOM.createPortal === 'function') return ReactDOM.createPortal(children, document.body)
      return children
    }

    /**
     * The rendered-HTML view, when open: its frame plus its same-origin document.
     * The frame is sandboxed with `allow-same-origin` and no `allow-scripts`, so the
     * document is readable while its scripts stay disabled.
     */
    function renderedFrame() {
      const frame = document.querySelector('iframe[data-fa-render]')
      if (frame === null) return null
      let doc = null
      try {
        doc = frame.contentDocument
      } catch (error) {
        doc = null
      }
      if (doc === null || doc.body === null) return null
      return { frame, doc }
    }

    function MarkerGlyph() {
      return h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, 'aria-hidden': 'true' },
        h('path', {
          d: 'M3.2 12.8l.7-3.1 6-6a1.3 1.3 0 0 1 1.9 0l1.5 1.5a1.3 1.3 0 0 1 0 1.9l-6 6-3.1.7Z',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.3,
          strokeLinejoin: 'round',
        }),
        h('path', { d: 'M9.1 4.6l2.3 2.3', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }))
    }

    function createEntry(ctx) {
      const translator = createTranslator(ctx)
      const t = translator.t

      return function FileAnnotationEntry(props) {
        useLocaleVersion(translator)
        const path = typeof props.absolutePath === 'string' ? props.absolutePath : ''
        const sessionId = props.sessionId
        const standalone = props.standalone === true
        const background = props.background === true
        const sourceMode = props.source === true
        const defaultPanelPos = () => ({ left: Math.max(8, window.innerWidth - 396), top: 104 })
        const [items, setItems] = useState(() => loadAnnotations(path))
        const [marks, setMarks] = useState([])
        const [addAt, setAddAt] = useState(null)
        const [pending, setPending] = useState(null)
        const [comment, setComment] = useState('')
        const [panelPos, setPanelPos] = useState(() => (props.background === true
          ? null
          : (props.standalone === true ? { left: Math.max(8, window.innerWidth - 396), top: 104 } : null)))
        const [editing, setEditing] = useState(null)
        const [confirmClear, setConfirmClear] = useState(false)
        const [busy, setBusy] = useState(false)
        const [toast, setToast] = useState('')
        const [toastPos, setToastPos] = useState({ left: 24, top: 80 })
        const [diag, setDiag] = useState('')
        const buttonRef = useRef(null)
        const rangesRef = useRef(new Map())

        useEffect(() => {
          setItems(loadAnnotations(path))
          setPending(null)
          setComment('')
          if (props.standalone !== true) setPanelPos(null)
          setEditing(null)
          setConfirmClear(false)
        }, [path])

        // A standalone mount (markdown viewers) lives exactly as long as its panel,
        // unless it was mounted in the background to watch for selections.
        useEffect(() => {
          if (props.standalone !== true || props.background === true) return
          if (panelPos !== null) return
          if (typeof props.onClose === 'function') props.onClose()
        }, [panelPos, props.standalone, props.background, props.onClose])

        // The tab action lives outside this component; it opens the panel through
        // these handlers instead of remounting one.
        useEffect(() => {
          if (typeof props.onReady !== 'function') return
          props.onReady({
            openPanel: () => setPanelPos(current => current ?? defaultPanelPos()),
            closePanel: () => setPanelPos(null),
          })
        }, [props.onReady])

        useEffect(() => {
          if (toast.length === 0) return undefined
          const timer = window.setTimeout(() => setToast(''), 4200)
          return () => window.clearTimeout(timer)
        }, [toast])

        /* ----- source pane (HTML previews are sandboxed iframes) ----- */

        const [sourceState, setSourceState] = useState({ status: 'idle', text: '', truncated: false })
        /** Packed copy of the document: local images and stylesheets inlined in memory. */
        const [packed, setPacked] = useState({ status: 'idle', html: '', inlined: 0, skipped: 0, skippedSize: 0, skippedMissing: 0, skippedBudget: 0, bytes: 0 })
        const [raiseBudget, setRaiseBudget] = useState(false)
        /** Off by default: scripts plus same-origin lets the page reach this page's data. */
        const [allowScripts, setAllowScripts] = useState(false)
        const [showRendered, setShowRendered] = useState(props.source === true)
        const [showSource, setShowSource] = useState(false)
        const [frameReady, setFrameReady] = useState(0)
        const [paneGeoms, setPaneGeoms] = useState({ rendered: null, source: null })
        const [paneFull, setPaneFull] = useState({ rendered: false, source: false })
        /** Which view is mid-drag/resize: its iframe must not swallow the pointer. */
        const [paneBusy, setPaneBusy] = useState(null)
        /** Which view currently owns the browser's native full screen. */
        const [nativeFull, setNativeFull] = useState(null)
        /** Measured height of the rendered document, so the wrapper can scroll it. */
        const [frameHeight, setFrameHeight] = useState(0)
        const renderedPaneRef = useRef(null)
        const sourcePaneRef = useRef(null)
        /** Inside native full screen only the fullscreen element paints, so overlays move into it. */
        const [fullHost, setFullHost] = useState(null)

        useEffect(() => {
          if (!sourceMode || path.length === 0) return undefined
          let cancelled = false
          setSourceState({ status: 'loading', text: '', truncated: false })
          void (async () => {
            try {
              const response = await fetch(`${ROUTE}/source`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ path }),
              })
              if (response.status === 404) {
                // The host half predates this route: a restart is what is missing.
                if (!cancelled) setSourceState({ status: 'route-missing', text: '', truncated: false })
                return
              }
              const data = await response.json().catch(() => undefined)
              if (cancelled) return
              if (data !== null && data !== undefined && data.ok === true && typeof data.value?.text === 'string') {
                setSourceState({ status: 'ready', text: data.value.text, truncated: data.value.truncated === true })
              } else {
                setSourceState({
                  status: 'failed',
                  text: '',
                  truncated: false,
                  error: typeof data?.error === 'string' ? data.error : '',
                })
              }
            } catch (error) {
              if (!cancelled) setSourceState({ status: 'failed', text: '', truncated: false, error: '' })
            }
          })()
          return () => {
            cancelled = true
          }
        }, [sourceMode, path])

        // A packed copy inlines the local images and stylesheets, so the rendered
        // view does not depend on the harness resource pipeline for them.
        useEffect(() => {
          if (!sourceMode || path.length === 0) return undefined
          let cancelled = false
          setPacked({ status: 'loading', html: '', inlined: 0, skipped: 0, skippedSize: 0, skippedMissing: 0, skippedBudget: 0, bytes: 0 })
          void (async () => {
            try {
              const response = await fetch(`${ROUTE}/pack`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                  path,
                  budget: raiseBudget ? 40 * 1024 * 1024 : 12 * 1024 * 1024,
                  maxAsset: raiseBudget ? 8 * 1024 * 1024 : 2 * 1024 * 1024,
                }),
              })
              if (response.status === 404) {
                // An older host half: fall back to the raw source text.
                if (!cancelled) setPacked({ status: 'unavailable', html: '', inlined: 0, skipped: 0, skippedSize: 0, skippedMissing: 0, skippedBudget: 0, bytes: 0 })
                return
              }
              if (!response.ok) throw new Error(`pack failed: ${response.status}`)
              const html = await response.text()
              if (cancelled) return
              const number = name => Number(response.headers.get(name) ?? 0) || 0
              setPacked({
                status: 'ready',
                html,
                inlined: number('x-fa-inlined'),
                skipped: number('x-fa-skipped'),
                skippedSize: number('x-fa-skip-size'),
                skippedMissing: number('x-fa-skip-missing'),
                skippedBudget: number('x-fa-skip-budget'),
                bytes: number('x-fa-bytes'),
              })
            } catch (error) {
              if (!cancelled) setPacked({ status: 'failed', html: '', inlined: 0, skipped: 0, skippedSize: 0, skippedMissing: 0, skippedBudget: 0, bytes: 0 })
            }
          })()
          return () => {
            cancelled = true
          }
        }, [sourceMode, path, raiseBudget])

        useEffect(() => {
          if (!sourceMode) return
          // Both views are closable on their own; closing the last one ends the mount.
          if (showRendered || showSource) return
          if (typeof props.onDismiss === 'function') props.onDismiss()
        }, [sourceMode, showRendered, showSource, props.onDismiss])

        // Track the browser's native full screen so the pane can size itself to it.
        useEffect(() => {
          const onChange = () => {
            const element = document.fullscreenElement
            const kind = element === null ? null : element.getAttribute('data-fa-pane-kind')
            setNativeFull(kind === 'rendered' || kind === 'source' ? kind : null)
          }
          document.addEventListener('fullscreenchange', onChange)
          onChange()
          return () => document.removeEventListener('fullscreenchange', onChange)
        }, [])

        /**
         * The rendered document is laid out at its own full height inside a
         * scrolling wrapper. A wheel over an iframe that scrolls itself is easy to
         * lose; a wheel over a plain overflow container is not.
         */
        const measureFrame = useCallback(() => {
          const view = renderedFrame()
          if (view === null) return
          try {
            const height = Math.max(
              view.doc.documentElement === null ? 0 : view.doc.documentElement.scrollHeight,
              view.doc.body === null ? 0 : view.doc.body.scrollHeight,
            )
            if (!Number.isFinite(height) || height <= 0) return
            setFrameHeight(current => (Math.abs(current - height) > 2 ? height : current))
          } catch (error) {
            /* the frame may be mid-navigation */
          }
        }, [])

        useEffect(() => {
          const view = renderedFrame()
          if (view === null) {
            setFrameHeight(0)
            return undefined
          }
          const frameWindow = view.frame.contentWindow
          let frame = 0
          const schedule = () => {
            if (frame !== 0) return
            frame = window.requestAnimationFrame(() => {
              frame = 0
              measureFrame()
            })
          }
          schedule()
          if (frameWindow !== null) frameWindow.addEventListener('resize', schedule)
          if (frameWindow !== null) frameWindow.addEventListener('load', schedule, true)
          const node = view.frame
          let observer = null
          if (typeof ResizeObserver === 'function') {
            observer = new ResizeObserver(schedule)
            observer.observe(node)
          }
          // Late images and fonts change the document height after load.
          let mutation = null
          const frameDoc = view.doc
          if (typeof MutationObserver === 'function' && frameDoc.documentElement !== null) {
            mutation = new MutationObserver(schedule)
            mutation.observe(frameDoc.documentElement, { childList: true, subtree: true, attributes: true })
          }
          // A wheel over the frame must scroll the wrapper: scroll chaining across an
          // iframe boundary is not something to rely on.
          const onWheel = event => {
            const wrapper = document.querySelector('.dsfa-src-body')
            if (wrapper === null) return
            wrapper.scrollTop += event.deltaY
            wrapper.scrollLeft += event.deltaX
            event.preventDefault()
          }
          frameDoc.addEventListener('wheel', onWheel, { passive: false })
          return () => {
            if (frame !== 0) window.cancelAnimationFrame(frame)
            if (frameWindow !== null) frameWindow.removeEventListener('resize', schedule)
            if (frameWindow !== null) frameWindow.removeEventListener('load', schedule, true)
            frameDoc.removeEventListener('wheel', onWheel, { passive: false })
            observer?.disconnect()
            mutation?.disconnect()
          }
        }, [frameReady, paneGeoms, paneFull, nativeFull, showRendered, measureFrame])

        /** Browser-native full screen: fills the whole monitor, not just the page. */
        const toggleNativeFull = (kind, event) => {
          const node = event.currentTarget.closest('[data-fa-pane]')
          if (node === null) return
          if (document.fullscreenElement !== null) {
            void document.exitFullscreen?.().catch?.(() => {})
            return
          }
          if (typeof node.requestFullscreen === 'function') {
            void node.requestFullscreen({ navigationUI: 'hide' })?.catch?.(error => {
              console.warn('[dsh-file-annotation] full screen refused', error)
            })
          }
        }

        useEffect(() => {
          const node = nativeFull === 'rendered'
            ? renderedPaneRef.current
            : nativeFull === 'source' ? sourcePaneRef.current : null
          setFullHost(node ?? null)
        }, [nativeFull, showRendered, showSource])

        /** Overlays live in the page, or inside the fullscreen element when one is up. */
        const portal = children => (ReactDOM !== null && typeof ReactDOM.createPortal === 'function'
          ? ReactDOM.createPortal(children, fullHost ?? document.body)
          : children)

        /* ----- selection → floating button ----- */

        /**
         * Read the live selection into everything an annotation needs. Deliberately
         * independent of this entry's own DOM: the preview header is a sibling of
         * the body, PDF bodies carry their own layout, and split panes exist.
         */
        const captureSelection = () => {
          // A selection can live in the parent document or inside the rendered frame.
          const view = renderedFrame()
          let doc = document
          let selection = window.getSelection()
          let offset = null
          if (view !== null) {
            const inner = view.doc.getSelection()
            if (inner !== null && inner.rangeCount > 0 && !inner.isCollapsed) {
              doc = view.doc
              selection = inner
              const rect = view.frame.getBoundingClientRect()
              offset = { left: rect.left, top: rect.top }
            }
          }
          if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return { reason: 'none' }
          const range = selection.getRangeAt(0)
          const startElement = nodeElement(range.startContainer)
          if (startElement === null) return { reason: 'none' }

          const inRendered = doc !== document
          let surface = null
          if (inRendered) {
            surface = doc.body
          } else {
            // The source pane is our own UI *and* the annotatable surface.
            surface = startElement.closest('[data-fa-source]')
            if (surface === null && startElement.closest('[data-fa-ui]') !== null) return { reason: 'own-ui' }
            if (startElement.closest('input, textarea, [contenteditable="true"]') !== null) return { reason: 'editable' }
            // Chat text and the composer are other features' territory.
            if (startElement.closest('[data-conversation-content], [data-composer-seat]') !== null) return { reason: 'chat' }
            // Two owners must not fight: the shipped preview's own entry handles
            // selections inside its body, a background mount handles everything else.
            const inPreview = startElement.closest(CONTENT_SELECTOR) !== null
            if (surface === null) {
              if (props.standalone === true) {
                if (inPreview) return { reason: 'other-preview' }
              } else if (!inPreview && document.querySelector(CONTENT_SELECTOR) !== null) {
                return { reason: 'outside' }
              }
            }
          }

          const text = range.toString()
          if (text.trim().length === 0) return { reason: 'empty' }
          if (text.length > MAX_QUOTE) return { reason: 'toolong' }
          const innerRects = Array.from(range.getClientRects()).filter(rect => rect.width > 1.5 && rect.height > 1)
          if (innerRects.length === 0) return { reason: 'norect' }
          const rects = offset === null
            ? innerRects
            : innerRects.map(rect => ({
              left: rect.left + offset.left,
              top: rect.top + offset.top,
              right: rect.right + offset.left,
              bottom: rect.bottom + offset.top,
              width: rect.width,
              height: rect.height,
            }))

          const content = inRendered
            ? surface
            : (surface !== null
              ? surface
              : (props.standalone === true
                ? null
                : (startElement.closest(CONTENT_SELECTOR) ?? document.querySelector(CONTENT_SELECTOR))))
          const inside = content !== null && content.contains(range.commonAncestorContainer)
          const index = inside ? buildIndex(content) : null
          let start = -1
          let end = -1
          if (index !== null) {
            start = absoluteOffset(content, range.startContainer, range.startOffset)
            end = absoluteOffset(content, range.endContainer, range.endOffset)
            if (!(end > start)) {
              const at = index.text.indexOf(text)
              if (at >= 0) {
                start = at
                end = at + text.length
              }
            }
          }
          const quote = index !== null && start >= 0 && end > start ? index.text.slice(start, end) : text
          if (quote.trim().length === 0) return { reason: 'empty' }
          return {
            reason: 'ok',
            quote,
            start,
            end,
            hint: index !== null && start >= 0 ? start / Math.max(1, index.text.length) : 0,
            heading: inside ? headingOf(range.startContainer, content) : '',
            inside,
            anchor: placeAddButton(rects),
            where: inside ? locationOf(range, content) : { kind: 'text' },
          }
        }

        useEffect(() => {
          let timer = 0
          const evaluate = () => {
            const captured = captureSelection()
            if (captured.reason !== 'ok') {
              setDiag(captured.reason)
              setAddAt(current => (current === null ? current : null))
              return
            }
            setDiag(`ok:${captured.quote.length}:${captured.inside ? 'in' : 'out'}`)
            const placed = captured.anchor
            setAddAt(current => (current !== null && current.left === placed.left && current.top === placed.top ? current : placed))
          }
          const now = () => {
            evaluate()
            if (timer !== 0) window.clearTimeout(timer)
            // PDF text layers and some renderers settle the selection a tick late.
            timer = window.setTimeout(() => {
              timer = 0
              evaluate()
            }, 160)
          }
          const view = renderedFrame()
          const targets = view === null ? [document] : [document, view.doc]
          for (const target of targets) {
            target.addEventListener('pointerup', now, true)
            target.addEventListener('mouseup', now, true)
            target.addEventListener('keyup', now, true)
            target.addEventListener('selectionchange', now, true)
          }
          return () => {
            if (timer !== 0) window.clearTimeout(timer)
            for (const target of targets) {
              target.removeEventListener('pointerup', now, true)
              target.removeEventListener('mouseup', now, true)
              target.removeEventListener('keyup', now, true)
              target.removeEventListener('selectionchange', now, true)
            }
          }
        }, [path, frameReady])

        /* ----- live highlight geometry ----- */

        const recompute = useCallback(() => {
          const button = buttonRef.current
          const root = button === null ? null : findPreviewRoot(button)
          const view = renderedFrame()
          const sourcePane = document.querySelector('[data-fa-source]')
          let surface = null
          let offset = null
          if (view !== null) {
            surface = view.doc.body
            const rect = view.frame.getBoundingClientRect()
            offset = { left: rect.left, top: rect.top }
          } else if (sourcePane !== null) {
            surface = sourcePane
          } else if (root !== null) {
            surface = root.querySelector(CONTENT_SELECTOR)
          }
          if (surface === null) {
            rangesRef.current = new Map()
            setMarks(current => (current.length === 0 ? current : []))
            return
          }
          const next = computeMarks(surface, items, offset)
          rangesRef.current = next.ranges
          setMarks(current => (sameMarks(current, next.marks) ? current : next.marks))
        }, [items])

        useEffect(() => {
          recompute()
        }, [recompute, path])

        // Moving, resizing or full-screening a view changes where its text sits.
        useEffect(() => {
          let frame = 0
          const run = () => {
            if (frame !== 0) return
            frame = window.requestAnimationFrame(() => {
              frame = 0
              recompute()
            })
          }
          run()
          return () => {
            if (frame !== 0) window.cancelAnimationFrame(frame)
          }
        }, [recompute, paneGeoms, paneFull, showRendered, showSource])

        useEffect(() => {
          let frame = 0
          const schedule = () => {
            if (frame !== 0) return
            frame = window.requestAnimationFrame(() => {
              frame = 0
              recompute()
            })
          }
          document.addEventListener('scroll', schedule, true)
          window.addEventListener('resize', schedule)
          // The rendered view scrolls inside its own document; the offset has to follow it.
          const view = renderedFrame()
          const frameWindow = view === null ? null : view.frame.contentWindow
          if (frameWindow !== null) frameWindow.addEventListener('scroll', schedule, true)
          const button = buttonRef.current
          const root = button === null ? null : findPreviewRoot(button)
          let mutation
          let resize
          if (root !== null && typeof MutationObserver === 'function') {
            mutation = new MutationObserver(schedule)
            mutation.observe(root, {
              childList: true,
              subtree: true,
              characterData: true,
              attributes: true,
              attributeFilter: ['style', 'class'],
            })
          }
          if (root !== null && typeof ResizeObserver === 'function') {
            resize = new ResizeObserver(schedule)
            resize.observe(root)
          }
          return () => {
            if (frame !== 0) window.cancelAnimationFrame(frame)
            document.removeEventListener('scroll', schedule, true)
            window.removeEventListener('resize', schedule)
            if (frameWindow !== null) frameWindow.removeEventListener('scroll', schedule, true)
            mutation?.disconnect()
            resize?.disconnect()
          }
        }, [recompute, frameReady])

        /* ----- close popovers on an outside click ----- */

        useEffect(() => {
          if (panelPos === null && pending === null) return undefined
          // A standalone panel is a tool window: it stays while the user selects
          // text in the viewer behind it. Only its own ✕ / send closes it.
          if (props.standalone === true) return undefined
          const onDown = event => {
            const target = event.target
            if (!(target instanceof Element)) return
            if (target.closest('[data-fa-ui]') !== null) return
            setPanelPos(null)
            setPending(null)
            setComment('')
            setConfirmClear(false)
          }
          document.addEventListener('mousedown', onDown, true)
          return () => document.removeEventListener('mousedown', onDown, true)
        }, [panelPos, pending])

        /* ----- actions ----- */

        const commit = next => {
          setItems(next)
          saveAnnotations(path, next)
        }

        /** The shipped preview button opens the panel; for HTML it opens the source annotator. */
        const onEntryClick = () => {
          if (HTML_FILE.test(path)) {
            openSourceView(ctx, path, sessionId)
            return
          }
          togglePanel()
        }

        const beginAnnotation = () => {
          const captured = captureSelection()
          if (captured.reason !== 'ok') {
            setDiag(captured.reason)
            setToast(t('send.badSelection'))
            return
          }
          setComment('')
          setPending({
            id: `fa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            quote: captured.quote,
            comment: '',
            start: captured.start,
            end: captured.end,
            hint: captured.hint,
            heading: captured.heading,
            anchorLeft: captured.anchor.left,
            anchorTop: captured.anchor.top,
            ...captured.where,
          })
          setAddAt(null)
        }

        const savePending = () => {
          if (pending === null) return
          const next = [...items, { ...pending, comment: comment.trim() }]
          commit(next)
          setPending(null)
          setComment('')
          // A background mount has no toolbar button to show the count, so the
          // saved annotation must make the panel appear to be seen at all.
          if (props.background === true) setPanelPos(current => current ?? defaultPanelPos())
          try {
            window.getSelection()?.removeAllRanges()
          } catch (error) {
            /* nothing selected */
          }
        }

        const removeItem = id => {
          commit(items.filter(item => item.id !== id))
          setEditing(current => (current !== null && current.id === id ? null : current))
        }

        const commitEdit = () => {
          if (editing === null) return
          commit(items.map(item => (item.id === editing.id ? { ...item, comment: editing.text.trim() } : item)))
          setEditing(null)
        }

        const clearAll = () => {
          if (!confirmClear) {
            setConfirmClear(true)
            return
          }
          commit([])
          setConfirmClear(false)
        }

        const togglePanel = () => {
          if (panelPos !== null) {
            setPanelPos(null)
            setConfirmClear(false)
            return
          }
          const rect = buttonRef.current?.getBoundingClientRect()
          const left = rect === undefined
            ? 24
            : Math.max(8, Math.min(window.innerWidth - PANEL_WIDTH - 8, rect.right - PANEL_WIDTH))
          const top = rect === undefined ? 72 : Math.min(window.innerHeight - 140, rect.bottom + 6)
          setPanelPos({ left, top })
          setConfirmClear(false)
        }

        const reveal = id => {
          const range = rangesRef.current.get(id)
          if (range === undefined) return
          const element = nodeElement(range.startContainer)
          if (element === null) return
          // A rendered annotation scrolls the wrapper: the iframe itself does not scroll.
          const view = renderedFrame()
          if (view !== null && view.doc.contains(element)) {
            const wrapper = document.querySelector('.dsfa-src-body')
            if (wrapper !== null) {
              const frameTop = view.frame.getBoundingClientRect().top
              const wrapperTop = wrapper.getBoundingClientRect().top
              const innerTop = range.getBoundingClientRect().top
              const target = wrapper.scrollTop + (frameTop - wrapperTop) + innerTop - wrapper.clientHeight / 2
              wrapper.scrollTop = Math.max(0, target)
              return
            }
          }
          element.scrollIntoView({ block: 'center', behavior: 'smooth' })
        }

        /** The panel floats over the viewer, so its header drags it out of the way. */
        const startDrag = event => {
          if (event.button !== 0) return
          const target = event.target
          if (target instanceof Element && target.closest('button') !== null) return
          if (panelPos === null) return
          const origin = { x: event.clientX, y: event.clientY, left: panelPos.left, top: panelPos.top }
          try {
            event.currentTarget.setPointerCapture(event.pointerId)
          } catch (error) {
            /* capture is best-effort */
          }
          const move = moveEvent => {
            const left = Math.max(4, Math.min(window.innerWidth - 120, origin.left + moveEvent.clientX - origin.x))
            const top = Math.max(4, Math.min(window.innerHeight - 60, origin.top + moveEvent.clientY - origin.y))
            setPanelPos({ left, top })
          }
          const stop = () => {
            document.removeEventListener('pointermove', move, true)
            document.removeEventListener('pointerup', stop, true)
          }
          document.addEventListener('pointermove', move, true)
          document.addEventListener('pointerup', stop, true)
          event.preventDefault()
        }

        const send = async () => {
          if (items.length === 0) {
            setToast(t('send.empty'))
            return
          }
          setBusy(true)
          let resolved = items
          try {
            const response = await fetch(`${ROUTE}/locate`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                path,
                quotes: items.map(item => item.quote),
                hints: items.map(item => item.hint),
              }),
            })
            const data = await response.json()
            const located = Array.isArray(data?.value?.items) ? data.value.items : []
            if (located.length === items.length) {
              resolved = items.map((item, position) => {
                const hit = located[position]
                if (hit === null || hit === undefined || !hit.found) return item
                return {
                  ...item,
                  source: hit.source,
                  line: hit.line,
                  endLine: hit.endLine,
                  kind: 'line',
                  heading: typeof hit.heading === 'string' && hit.heading.length > 0 ? hit.heading : item.heading,
                }
              })
            }
          } catch (error) {
            console.warn('[dsh-file-annotation] source location unavailable', error)
          }
          const block = buildBlock(path, resolved, t)
          const placed = placeInComposer(ctx, sessionId, block)
          let delivered = placed
          if (!placed) {
            try {
              await window.navigator.clipboard.writeText(block)
              delivered = true
            } catch (error) {
              delivered = false
            }
          }
          const rect = buttonRef.current?.getBoundingClientRect()
          setToastPos(rect === undefined ? { left: 24, top: 72 } : { left: Math.max(8, rect.left - 180), top: rect.bottom + 8 })
          setToast(delivered ? (placed ? t('send.done') : t('send.copied')) : t('send.failed'))
          if (delivered) {
            commit([])
            setPanelPos(null)
            setConfirmClear(false)
          }
          setBusy(false)
        }

        /* ----- render ----- */

        const count = items.length

        const diagText = () => {
          if (diag.length === 0) return t('panel.diag.none')
          if (diag.startsWith('ok:')) {
            const parts = diag.split(':')
            return t('panel.diag.ok', {
              n: parts[1],
              nearby: parts[2] === 'in' ? t('panel.diag.okInside') : t('panel.diag.okOutside'),
            })
          }
          const keys = {
            none: 'panel.diag.none',
            empty: 'panel.diag.empty',
            'own-ui': 'panel.diag.ownui',
            editable: 'panel.diag.editable',
            norect: 'panel.diag.norect',
            toolong: 'panel.diag.toolong',
          }
          return t(keys[diag] ?? 'panel.diag.none', { max: MAX_QUOTE })
        }

        const editor = pending === null ? null : portal(
          h('div', {
            'data-fa-ui': '',
            className: 'dsfa-pop',
            style: {
              left: `${Math.max(8, Math.min(window.innerWidth - 316, pending.anchorLeft - 16))}px`,
              top: `${Math.max(8, Math.min(window.innerHeight - 230, pending.anchorTop + 30))}px`,
            },
          },
          h('p', { className: 'dsfa-quote' }, pending.quote.length > 220 ? `${pending.quote.slice(0, 220)}…` : pending.quote),
          h('textarea', {
            className: 'dsfa-textarea',
            autoFocus: true,
            value: comment,
            placeholder: t('editor.placeholder'),
            onChange: event => setComment(event.target.value),
            onKeyDown: event => {
              if (event.key === 'Escape') {
                event.stopPropagation()
                setPending(null)
                setComment('')
                return
              }
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                savePending()
              }
            },
          }),
          h('div', { className: 'dsfa-row' },
            h('span', { className: 'dsfa-hint' }, t('editor.hint')),
            h('button', { type: 'button', className: 'dsfa-ghost', onClick: () => { setPending(null); setComment('') } }, t('editor.cancel')),
            h('button', { type: 'button', className: 'dsfa-primary', onClick: savePending }, t('editor.save')),
          )))

        const panel = panelPos === null ? null : portal(
          h('div', {
            'data-fa-ui': '',
            className: 'dsfa-panel',
            style: { left: `${panelPos.left}px`, top: `${panelPos.top}px`, width: `${PANEL_WIDTH}px` },
          },
          h('div', { className: 'dsfa-head', onPointerDown: startDrag, style: { cursor: 'move' } },
            h('span', null, t('panel.title')),
            h('span', { className: 'dsfa-head-sub', title: path }, pathName(path)),
            h('span', null, t('panel.count', { n: count })),
            standalone
              ? h('button', {
                type: 'button',
                className: 'dsfa-mini',
                onClick: () => setPanelPos(null),
                title: t('editor.cancel'),
              }, '✕')
              : null,
          ),
          h('div', { className: 'dsfa-diag' }, diagText()),
          standalone ? h('div', { className: 'dsfa-note' }, t('panel.standaloneNote')) : null,
          count === 0
            ? h('div', { className: 'dsfa-empty' }, t('panel.empty'))
            : h('div', { className: 'dsfa-list' }, items.map((item, position) => {
              const isEditing = editing !== null && editing.id === item.id
              return h('div', { key: item.id, className: 'dsfa-item' },
                h('div', { className: 'dsfa-item-head' },
                  h('span', { className: 'dsfa-no' }, String(position + 1)),
                  h('button', {
                    type: 'button',
                    className: 'dsfa-mini',
                    style: { border: 'none', padding: '0 2px' },
                    onClick: () => reveal(item.id),
                    title: t('panel.title'),
                  }, whereLabel(item, t)),
                ),
                h('div', { className: 'dsfa-item-quote' }, item.quote),
                isEditing
                  ? h(Fragment, null,
                    h('textarea', {
                      className: 'dsfa-textarea',
                      autoFocus: true,
                      value: editing.text,
                      onChange: event => setEditing({ id: item.id, text: event.target.value }),
                      onKeyDown: event => {
                        if (event.key === 'Escape') setEditing(null)
                        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                          event.preventDefault()
                          commitEdit()
                        }
                      },
                    }),
                    h('div', { className: 'dsfa-item-actions' },
                      h('button', { type: 'button', className: 'dsfa-primary', onClick: commitEdit }, t('editor.save')),
                      h('button', { type: 'button', className: 'dsfa-mini', onClick: () => setEditing(null) }, t('editor.cancel')),
                    ))
                  : h('div', { className: 'dsfa-item-comment' }, item.comment.length > 0 ? item.comment : t('panel.commentEmpty')),
                isEditing
                  ? null
                  : h('div', { className: 'dsfa-item-actions' },
                    h('button', { type: 'button', className: 'dsfa-mini', onClick: () => setEditing({ id: item.id, text: item.comment }) }, t('panel.edit')),
                    h('button', { type: 'button', className: 'dsfa-mini', onClick: () => removeItem(item.id) }, t('panel.remove')),
                  ),
              )
            })),
          h('div', { className: 'dsfa-foot' },
            h('button', {
              type: 'button',
              className: 'dsfa-ghost',
              onMouseDown: event => event.preventDefault(),
              onClick: () => {
                if (props.standalone !== true) setPanelPos(null)
                beginAnnotation()
              },
              disabled: busy,
            }, t('panel.fromSelection')),
            h('span', { style: { flex: 1 } }),
            count === 0
              ? null
              : h('button', {
                type: 'button',
                className: confirmClear ? 'dsfa-primary' : 'dsfa-ghost',
                onClick: clearAll,
                disabled: busy,
              }, confirmClear ? t('panel.clearConfirm') : t('panel.clear')),
            count === 0
              ? null
              : h('button', { type: 'button', className: 'dsfa-primary', onClick: send, disabled: busy },
                busy ? t('panel.sending') : t('panel.send')),
          ),
        ))

        const panesOpen = sourceMode && (showRendered || showSource)

        /** One view's box: full screen when toggled, else what the user set, else the default band. */
        const paneBox = kind => {
          if (paneFull[kind] === true) {
            return { left: 8, top: 8, width: Math.max(320, window.innerWidth - 16), height: Math.max(200, window.innerHeight - 16) }
          }
          const manual = paneGeoms[kind]
          if (manual !== null) return manual
          const bandLeft = Math.max(8, Math.round(window.innerWidth * 0.30))
          const bandRight = Math.max(bandLeft + 320, window.innerWidth - 12)
          const split = showRendered && showSource
          const width = split ? Math.max(240, Math.floor((bandRight - bandLeft - 8) / 2)) : Math.max(320, bandRight - bandLeft)
          const left = kind === 'rendered' ? bandLeft : (split ? bandLeft + width + 8 : bandLeft)
          return { left, top: 88, width, height: Math.max(220, window.innerHeight - 88 - 28) }
        }
        const boxStyle = box => ({ left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })
        /** Native full screen ignores the stored box and fills the monitor. */
        const paneStyleFor = kind => (nativeFull === kind
          ? { inset: '0', width: '100%', height: '100%', borderRadius: '0', zIndex: 1200 }
          : boxStyle(paneBox(kind)))

        const startPaneDrag = (kind, event) => {
          if (event.button !== 0) return
          const target = event.target
          if (target instanceof Element && target.closest('button') !== null) return
          const node = event.currentTarget.closest('[data-fa-pane]')
          if (node === null) return
          const rect = node.getBoundingClientRect()
          const start = { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
          const origin = { x: event.clientX, y: event.clientY }
          setPaneGeoms(current => ({ ...current, [kind]: start }))
          setPaneFull(current => ({ ...current, [kind]: false }))
          // Without capture, a fast drag crosses into the rendered iframe and the
          // parent document stops seeing pointermove until the pointer comes back.
          try {
            event.currentTarget.setPointerCapture(event.pointerId)
          } catch (error) {
            /* capture is best-effort */
          }
          setPaneBusy(kind)
          const move = moveEvent => {
            const left = Math.max(0, Math.min(window.innerWidth - 120, start.left + moveEvent.clientX - origin.x))
            const top = Math.max(0, Math.min(window.innerHeight - 60, start.top + moveEvent.clientY - origin.y))
            setPaneGeoms(current => ({ ...current, [kind]: { left, top, width: start.width, height: start.height } }))
          }
          const stop = () => {
            setPaneBusy(null)
            document.removeEventListener('pointermove', move, true)
            document.removeEventListener('pointerup', stop, true)
          }
          document.addEventListener('pointermove', move, true)
          document.addEventListener('pointerup', stop, true)
          event.preventDefault()
        }

        const startPaneResize = (kind, event) => {
          if (event.button !== 0) return
          const node = event.currentTarget.closest('[data-fa-pane]')
          if (node === null) return
          const rect = node.getBoundingClientRect()
          const start = { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
          const origin = { x: event.clientX, y: event.clientY }
          setPaneGeoms(current => ({ ...current, [kind]: start }))
          setPaneFull(current => ({ ...current, [kind]: false }))
          try {
            event.currentTarget.setPointerCapture(event.pointerId)
          } catch (error) {
            /* capture is best-effort */
          }
          setPaneBusy(kind)
          const move = moveEvent => {
            const width = Math.max(320, Math.min(window.innerWidth - start.left - 8, start.width + moveEvent.clientX - origin.x))
            const height = Math.max(200, Math.min(window.innerHeight - start.top - 8, start.height + moveEvent.clientY - origin.y))
            setPaneGeoms(current => ({ ...current, [kind]: { left: start.left, top: start.top, width, height } }))
          }
          const stop = () => {
            setPaneBusy(null)
            document.removeEventListener('pointermove', move, true)
            document.removeEventListener('pointerup', stop, true)
          }
          document.addEventListener('pointermove', move, true)
          document.addEventListener('pointerup', stop, true)
          event.preventDefault()
          event.stopPropagation()
        }

        const statusMessage = () => (sourceState.status === 'loading'
          ? t('panel.sourceLoading')
          : sourceState.status === 'route-missing'
            ? t('panel.sourceRouteMissing')
            : t('panel.sourceFailed', { message: sourceState.error || '?' }))

        /** What the rendered view shows: the packed document when the host can pack. */
        const frameHtml = packed.status === 'ready' && packed.html.length > 0 ? packed.html : sourceState.text
        const packText = () => {
          const parts = [t('panel.packStats', {
            n: packed.inlined,
            mb: (packed.bytes / (1024 * 1024)).toFixed(1),
            m: packed.skipped,
          })]
          if (packed.skippedSize > 0) parts.push(t('panel.packSkipSize', { n: packed.skippedSize }))
          if (packed.skippedBudget > 0) parts.push(t('panel.packSkipBudget', { n: packed.skippedBudget }))
          if (packed.skippedMissing > 0) parts.push(t('panel.packSkipMissing', { n: packed.skippedMissing }))
          return parts.join('，')
        }

        const paneHeader = (kind, title, extras) => h('div', {
          className: 'dsfa-src-head',
          onPointerDown: event => startPaneDrag(kind, event),
          style: { cursor: 'move' },
        },
        h('span', null, title),
        h('span', { className: 'dsfa-head-sub', title: path }, pathName(path)),
        h('button', {
          type: 'button',
          className: 'dsfa-mini',
          title: paneFull[kind] === true ? t('panel.exitWebFullscreen') : t('panel.webFullscreen'),
          onClick: () => setPaneFull(current => ({ ...current, [kind]: !current[kind] })),
        }, paneFull[kind] === true ? '⤡' : '⤢'),
        h('button', {
          type: 'button',
          className: 'dsfa-mini',
          title: nativeFull === kind ? t('panel.exitScreenFullscreen') : t('panel.screenFullscreen'),
          onClick: event => toggleNativeFull(kind, event),
        }, '⛶'),
        ...extras)

        const renderedPane = !panesOpen || !showRendered ? null : h(Overlay, null,
          h('div', {
            ref: renderedPaneRef,
            className: paneBusy === 'rendered' ? 'dsfa-src dsfa-busy' : 'dsfa-src',
            'data-fa-ui': '',
            'data-fa-pane': '',
            'data-fa-pane-kind': 'rendered',
            style: paneStyleFor('rendered'),
          },
          paneHeader('rendered', t('panel.renderTitle'), [
            h('button', {
              key: 'scripts',
              type: 'button',
              className: 'dsfa-mini',
              title: t('panel.scriptsHint'),
              onClick: () => {
                setAllowScripts(current => !current)
                setFrameHeight(0)
              },
            }, allowScripts ? t('panel.scriptsOn') : t('panel.scriptsOff')),
            showSource ? null : h('button', {
              key: 'source',
              type: 'button',
              className: 'dsfa-mini',
              onClick: () => setShowSource(true),
            }, t('panel.showSource')),
            h('button', {
              key: 'shut',
              type: 'button',
              className: 'dsfa-mini',
              onClick: () => setShowRendered(false),
            }, '✕'),
          ]),
          sourceState.status === 'ready'
            ? h('div', { className: 'dsfa-src-body' },
              h('iframe', {
                className: 'dsfa-src-frame',
                'data-fa-render': '',
                sandbox: allowScripts ? 'allow-same-origin allow-scripts' : 'allow-same-origin',
                srcDoc: frameHtml,
                style: frameHeight > 0 ? { height: `${frameHeight}px` } : undefined,
                onLoad: () => setFrameReady(value => value + 1),
              }))
            : h('div', { className: 'dsfa-empty' }, statusMessage()),
          allowScripts
            ? h('div', { className: 'dsfa-note dsfa-warn' }, t('panel.scriptsWarn'))
            : null,
          packed.status === 'ready'
            ? h('div', { className: 'dsfa-src-pack' },
              h('span', null, packText()),
              packed.skipped > 0 && !raiseBudget
                ? h('button', {
                  type: 'button',
                  className: 'dsfa-mini',
                  onClick: () => setRaiseBudget(true),
                }, t('panel.packRaise'))
                : null)
            : null,
          h('div', { className: 'dsfa-note' }, t('panel.renderHint')),
          h('div', { className: 'dsfa-src-resize', onPointerDown: event => startPaneResize('rendered', event) }),
          ))

        const sourcePane = !panesOpen || !showSource ? null : h(Overlay, null,
          h('div', {
            ref: sourcePaneRef,
            className: paneBusy === 'source' ? 'dsfa-src dsfa-busy' : 'dsfa-src',
            'data-fa-ui': '',
            'data-fa-source': '',
            'data-fa-pane': '',
            'data-fa-pane-kind': 'source',
            style: paneStyleFor('source'),
          },
          paneHeader('source', t('panel.sourceTitle'), [
            sourceState.status === 'ready'
              ? h('span', {
                key: 'lines',
                style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '11px', fontWeight: 400 },
              }, t('panel.sourceLines', { n: sourceState.text.split('\n').length }))
              : null,
            showRendered ? null : h('button', {
              key: 'render',
              type: 'button',
              className: 'dsfa-mini',
              onClick: () => setShowRendered(true),
            }, t('panel.showRendered')),
            h('button', {
              key: 'shut',
              type: 'button',
              className: 'dsfa-mini',
              onClick: () => setShowSource(false),
            }, '✕'),
          ]),
          sourceState.status === 'ready'
            ? h('pre', { className: 'dsfa-src-pre' },
              sourceState.text.split('\n').map((line, index) => h('div', {
                key: index,
                className: 'dsfa-src-line',
                'data-textpreview-line': index,
              }, `${line}\n`)))
            : h('div', { className: 'dsfa-empty' }, statusMessage()),
          sourceState.truncated === true ? h('div', { className: 'dsfa-note' }, t('panel.sourceTruncated')) : null,
          h('div', { className: 'dsfa-note' }, t('panel.sourceHint')),
          h('div', { className: 'dsfa-src-resize', onPointerDown: event => startPaneResize('source', event) }),
          ))

        if (path.length === 0) return null

        return h(Fragment, null,
          standalone ? null : h('span', { className: 'dsfa-entry', 'data-fa-ui': '' },
            h('button', {
              ref: buttonRef,
              type: 'button',
              className: 'dsfa-btn',
              'data-on': panelPos !== null || count > 0 ? '1' : '0',
              title: t('entry.tooltip'),
              'aria-label': t('entry.label'),
              onClick: onEntryClick,
            },
            h(MarkerGlyph),
            h('span', null, t('entry.label')),
            count > 0 ? h('span', { className: 'dsfa-count' }, String(count)) : null)),
          sourcePane,
          renderedPane,
          portal([
            marks.length === 0 ? null : h('div', { className: 'dsfa-layer', 'data-fa-ui': '' },
              marks.map(mark => h('div', { key: mark.id },
                mark.rects.map((rect, index) => h('div', {
                  key: index,
                  className: 'dsfa-mark',
                  style: {
                    left: `${rect.left}px`,
                    top: `${rect.top}px`,
                    width: `${rect.width}px`,
                    height: `${rect.height}px`,
                  },
                })),
                h('button', {
                  type: 'button',
                  className: 'dsfa-badge',
                  style: { left: `${mark.badge.left}px`, top: `${mark.badge.top}px` },
                  onClick: () => reveal(mark.id),
                  title: `${mark.order}`,
                }, String(mark.order))))),
            addAt === null ? null : h('button', {
              type: 'button',
              className: 'dsfa-add',
              'data-fa-ui': '',
              style: { left: `${addAt.left}px`, top: `${addAt.top}px` },
              onMouseDown: event => event.preventDefault(),
              onClick: beginAnnotation,
            }, h(MarkerGlyph), h('span', null, t('action.add'))),
            editor,
            panel,
            toast.length === 0 ? null : h('div', {
              className: 'dsfa-toast',
              'data-fa-ui': '',
              style: { left: `${toastPos.left}px`, top: `${toastPos.top}px` },
            }, toast),
          ]))
      }
    }

    /* ------------------------------------------------------ other viewers -- */

    /** Extensions worth annotating: text the browser can select. */
    const ANNOTATABLE = /\.(md|markdown|mdx|txt|text|log|rst|org|adoc|csv|tsv|json|jsonl|ya?ml|toml|ini|cfg|conf|env|js|mjs|cjs|jsx|tsx|vue|svelte|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|pl|lua|r|sh|bash|zsh|fish|ps1|bat|cmd|sql|graphql|gql|html?|xml|svg|css|scss|sass|less|diff|patch|tex|bib|ipynb)$/i

    /** One mounted view per file, shared across re-registrations. */
    const standaloneMounts = new Map()
    const MAX_MOUNTS = 6

    /**
     * Mount the annotation view for a viewer that is not the shipped preview
     * (dsh-better-sidebar's markdown viewer), or the source annotator for files
     * whose preview is a sandboxed iframe (HTML).
     * @param ctx - plugin context.
     * @param path - file the viewer is showing.
     * @param sessionId - session whose composer receives the block.
     * @param openNow - open the panel as soon as the view is ready.
     * @param source - add the read-only source pane (used for HTML).
     * @returns the mount handle, or `null` when it cannot be created.
     */
    function ensureStandalone(ctx, path, sessionId, openNow, source) {
      if (typeof path !== 'string' || path.length === 0) return null
      const wantSource = source === true
      const existing = standaloneMounts.get(path)
      if (existing !== undefined && existing.source === wantSource) {
        if (openNow === true) existing.openPanel?.()
        return existing
      }
      if (existing !== undefined) existing.close()
      if (ReactDOMClient === null || typeof ReactDOMClient.createRoot !== 'function') {
        console.warn('[dsh-file-annotation] cannot mount the markdown panel without react-dom/client')
        return null
      }
      const container = document.createElement('div')
      container.setAttribute('data-fa-standalone', '')
      document.body.appendChild(container)
      const root = ReactDOMClient.createRoot(container)
      const Entry = createEntry(ctx)
      const api = {
        path,
        source: wantSource,
        openPanel: null,
        closePanel: null,
        close() {
          standaloneMounts.delete(path)
          try {
            root.unmount()
          } catch (error) {
            console.warn('[dsh-file-annotation] unmount failed', error)
          }
          container.remove()
        },
      }
      standaloneMounts.set(path, api)
      if (standaloneMounts.size > MAX_MOUNTS) {
        for (const [key, value] of standaloneMounts) {
          if (key === path) continue
          value.close()
          break
        }
      }
      root.render(h(Entry, {
        absolutePath: path,
        sessionId,
        standalone: true,
        background: openNow !== true,
        source: wantSource,
        onDismiss: () => api.close(),
        onReady: handlers => {
          api.openPanel = handlers.openPanel
          api.closePanel = handlers.closePanel
          if (openNow === true) handlers.openPanel()
        },
      }))
      return api
    }

    /** HTML previews render in a sandboxed iframe, so their text is annotated in source. */
    const HTML_FILE = /\.html?$/i

    function openSourceView(ctx, path, sessionId) {
      const api = ensureStandalone(ctx, path, sessionId, true, true)
      api?.openPanel?.()
    }

    /* -------------------------------------------------------------- style -- */

    const CSS = [
      '[data-fa-ui] { font-family: var(--dsw-font-family, system-ui, -apple-system, "Segoe UI", sans-serif); }',
      '.dsfa-entry { display: inline-flex; align-items: center; }',
      '.dsfa-btn { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 7px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1; cursor: pointer; white-space: nowrap; }',
      '.dsfa-btn:hover { color: var(--dsw-alias-label-primary); background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent); }',
      '.dsfa-btn[data-on="1"] { color: var(--dsw-alias-brand-primary); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, transparent); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); }',
      '.dsfa-btn svg { width: 14px; height: 14px; flex: none; }',
      '.dsfa-count { min-width: 15px; padding: 0 4px; border-radius: 8px; background: var(--dsw-alias-label-primary, #111827); color: var(--dsw-alias-bg-base, #FFFFFF); font-size: 10px; line-height: 15px; height: 15px; text-align: center; }',
      '.dsfa-layer { position: fixed; inset: 0; pointer-events: none; z-index: 69; }',
      '.dsfa-mark { position: fixed; border-radius: 3px; background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 24%, transparent); box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--dsw-alias-state-warn-primary) 65%, transparent); }',
      '.dsfa-badge { position: fixed; pointer-events: auto; transform: translate(-50%, -50%); min-width: 15px; height: 15px; padding: 0 3px; border: none; border-radius: 8px; background: var(--dsw-alias-label-primary, #111827); color: var(--dsw-alias-bg-base, #FFFFFF); font-size: 10px; line-height: 15px; text-align: center; cursor: pointer; box-shadow: 0 0 0 1.5px var(--dsw-alias-state-warn-primary, #F5A524); }',
      '.dsfa-add { position: fixed; z-index: 70; pointer-events: auto; display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 9px; border-radius: 13px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary); font-size: 12px; cursor: pointer; box-shadow: var(--dsw-shadow-lv3, 0 6px 18px rgba(0, 0, 0, 0.18)); }',
      '.dsfa-add:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1))); }',
      '.dsfa-add svg { width: 12px; height: 12px; }',
      '.dsfa-pop { position: fixed; z-index: 71; pointer-events: auto; width: 300px; padding: 10px; border-radius: 10px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary); box-shadow: var(--dsw-shadow-lv3, 0 10px 28px rgba(0, 0, 0, 0.22)); }',
      '.dsfa-quote { margin: 0 0 8px; padding: 6px 8px; border-left: 2px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.5; max-height: 62px; overflow: auto; white-space: pre-wrap; }',
      '.dsfa-textarea { width: 100%; box-sizing: border-box; min-height: 64px; resize: vertical; padding: 7px 8px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 1.5; }',
      '.dsfa-textarea:focus { outline: none; border-color: var(--dsw-alias-brand-primary); }',
      '.dsfa-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; }',
      '.dsfa-hint { flex: 1; color: var(--dsw-alias-label-secondary); font-size: 11px; }',
      '.dsfa-primary { height: 26px; padding: 0 11px; border-radius: 7px; border: 1px solid transparent; background: var(--dsw-alias-label-primary, #111827); color: var(--dsw-alias-bg-base, #FFFFFF); font-size: 12px; font-weight: 500; cursor: pointer; }',
      '.dsfa-primary:hover { opacity: 0.88; }',
      '.dsfa-primary:disabled { opacity: 0.55; cursor: default; }',
      '.dsfa-ghost { height: 26px; padding: 0 10px; border-radius: 7px; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-primary); font-size: 12px; cursor: pointer; }',
      '.dsfa-ghost:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent); }',
      '.dsfa-panel { position: fixed; z-index: 71; pointer-events: auto; display: flex; flex-direction: column; max-height: min(70vh, 460px); border-radius: 12px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary); box-shadow: var(--dsw-shadow-lv3, 0 12px 32px rgba(0, 0, 0, 0.24)); }',
      '.dsfa-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1); font-size: 12px; font-weight: 600; }',
      '.dsfa-head-sub { flex: 1; min-width: 0; color: var(--dsw-alias-label-secondary); font-weight: 400; font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.dsfa-diag { padding: 6px 12px 0; color: var(--dsw-alias-label-secondary); font-size: 10px; line-height: 1.45; }',
      '.dsfa-note { padding: 4px 12px 0; color: var(--dsw-alias-label-secondary); font-size: 10px; line-height: 1.45; }',
      '.dsfa-src { position: fixed; z-index: 68; display: flex; flex-direction: column; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary); box-shadow: var(--dsw-shadow-lv3, 0 16px 40px rgba(0, 0, 0, 0.28)); overflow: hidden; }',
      '.dsfa-src-head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1); font-size: 12px; font-weight: 600; touch-action: none; }',
      '.dsfa-src-pre { flex: 1; min-height: 0; margin: 0; padding: 8px 10px; overflow: auto; font-family: var(--dsw-font-family-mono, ui-monospace, "Cascadia Code", Consolas, monospace); font-size: 12px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; }',
      '.dsfa-src-line { white-space: pre-wrap; }',
      '.dsfa-src-body { flex: 1; min-height: 0; overflow: auto; background: #FFFFFF; }',
      '.dsfa-src-pack { display: flex; align-items: center; gap: 8px; padding: 4px 12px 0; color: var(--dsw-alias-label-secondary); font-size: 10px; line-height: 1.45; }',
      '.dsfa-warn { color: var(--dsw-alias-state-warn-primary, #b45309); }',
      '.dsfa-src-frame { display: block; width: 100%; border: 0; background: #FFFFFF; color-scheme: light; }',
      '.dsfa-src-resize { position: absolute; right: 0; bottom: 0; width: 18px; height: 18px; cursor: nwse-resize; touch-action: none; border-bottom-right-radius: 12px; background: linear-gradient(135deg, transparent 46%, color-mix(in srgb, var(--dsw-alias-label-secondary) 55%, transparent) 46%, color-mix(in srgb, var(--dsw-alias-label-secondary) 55%, transparent) 54%, transparent 54%); }',
      '.dsfa-busy { user-select: none; }',
      '.dsfa-busy .dsfa-src-frame { pointer-events: none; }',
      '.dsfa-list { overflow: auto; padding: 2px 0; }',
      '.dsfa-item { padding: 8px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1); font-size: 12px; }',
      '.dsfa-item:last-child { border-bottom: none; }',
      '.dsfa-item-head { display: flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-secondary); font-size: 11px; }',
      '.dsfa-no { flex: none; min-width: 16px; height: 16px; border-radius: 8px; background: var(--dsw-alias-label-primary, #111827); color: var(--dsw-alias-bg-base, #FFFFFF); font-size: 10px; line-height: 16px; text-align: center; }',
      '.dsfa-item-quote { margin: 5px 0 3px; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }',
      '.dsfa-item-comment { white-space: pre-wrap; line-height: 1.5; }',
      '.dsfa-item-actions { display: flex; gap: 6px; margin-top: 6px; }',
      '.dsfa-mini { height: 20px; padding: 0 6px; border-radius: 5px; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-secondary); font-size: 11px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 220px; }',
      '.dsfa-mini:hover { color: var(--dsw-alias-label-primary); background: color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent); }',
      '.dsfa-empty { padding: 16px 12px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.6; }',
      '.dsfa-foot { display: flex; align-items: center; gap: 8px; padding: 10px 12px; border-top: 1px solid var(--dsw-alias-border-l1); }',
      '.dsfa-toast { position: fixed; pointer-events: none; z-index: 72; max-width: 300px; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-primary); font-size: 11px; line-height: 1.5; box-shadow: var(--dsw-shadow-lv3, 0 8px 20px rgba(0, 0, 0, 0.2)); }',
    ].join('\n')

    /* --------------------------------------------------------------- apply -- */

    function apply(ctx) {
      const translator = createTranslator(ctx)

      ctx.effect(() => {
        const style = document.createElement('style')
        style.id = STYLE_ID
        style.textContent = CSS
        document.head.appendChild(style)
        return () => {
          style.remove()
        }
      }, 'dsh-file-annotation: styles')

      const slots = ctx.get('slots') ?? ctx.slots
      if (slots === undefined) {
        console.warn('[dsh-file-annotation] slot service unavailable')
        return
      }

      const Entry = createEntry(ctx)
      ctx.effect(
        () => slots.inject(SLOT, () => slots.register(
          { name: SLOT, id: 'file-annotation', order: 20, label: () => translator.t('entry.label') },
          Entry,
        )),
        'dsh-file-annotation: preview toolbar entry',
      )

      // Markdown (and plain text) open in dsh-better-sidebar's own viewer, which
      // never renders the shipped preview toolbar. Its public service offers an
      // external header button per file tab, so the same panel is reachable there.
      //
      // `ctx.inject` (not `ctx.get`) waits until that service exists: plugin
      // activation order is not guaranteed, and a silent `undefined` here would
      // cost the entry point without any error to look at.
      ctx.inject(['betterSidebar'], betterCtx => {
        const service = betterCtx.betterSidebar
        if (service === undefined || typeof service.registerTabAction !== 'function') {
          console.warn('[dsh-file-annotation] betterSidebar has no registerTabAction; markdown entry disabled')
          return
        }
        betterCtx.effect(() => {
          let dispose
          try {
            dispose = service.registerTabAction({
              id: 'dsh-file-annotation',
              order: 20,
              label: () => translator.t('entry.label'),
              title: () => translator.t('entry.tooltip'),
              when: info => {
                const target = typeof info.path === 'string' ? info.path : ''
                // Mounting in the background here is what makes "select text →
                // 加批注" work without opening the panel first: this callback runs
                // for the visible file tab on every render.
                // HTML previews live in a sandboxed iframe, so they get the source
                // annotator on demand instead of a background listener.
                if (info.isDir !== true && ANNOTATABLE.test(target) && !HTML_FILE.test(target)) {
                  ensureStandalone(ctx, target, info.sessionId, false, false)
                }
                return info.isDir !== true
              },
              run: info => {
                const target = typeof info.path === 'string' ? info.path : ''
                if (!ANNOTATABLE.test(target)) return
                if (HTML_FILE.test(target)) {
                  openSourceView(ctx, target, info.sessionId)
                  return
                }
                ensureStandalone(ctx, target, info.sessionId, true, false)
              },
            })
            console.info('[dsh-file-annotation] sidebar tab action registered')
          } catch (error) {
            console.warn('[dsh-file-annotation] tab action registration failed', error)
            return undefined
          }
          return () => {
            if (typeof dispose === 'function') dispose()
          }
        }, 'dsh-file-annotation: sidebar tab action')
      })
    }

    return { name: 'dsh-file-annotation/client', inject: ['slots'], apply }
  },
})
