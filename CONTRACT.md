# dsh-file-annotation — wire contract

Two halves, one small contract.

## Host → HTTP

Route prefix: `/dsh-file-annotation` (registered with `webServer.register({ kind: 'prefix' })`).

### `GET /dsh-file-annotation/health`

```json
{ "ok": true, "value": { "ready": true } }
```

### `POST /dsh-file-annotation/locate`

Request:

```json
{
  "path": "C:\\Users\\me\\report.md",
  "quotes": ["这里是重点，注意。"],
  "hints": [0.42]
}
```

- `path` — absolute path exactly as the preview's `sidebar.right.tab.document.actions` owner supplied it.
- `quotes` — up to 20 passages, each ≤ 4000 characters, taken from the **rendered** preview.
- `hints` — optional 0..1 position per quote; used to choose between repeated passages.

Response (always HTTP 200 for handled requests):

```json
{
  "ok": true,
  "value": {
    "items": [
      { "found": true, "source": "这里是**重点**，注意。", "line": 3, "endLine": 3, "heading": "二、风险", "occurrences": 1 },
      { "found": false }
    ]
  }
}
```

`items` is positional: `items[i]` answers `quotes[i]`.

Matching is tolerant: whitespace collapses (and, as a second pass, disappears entirely)
and inline Markdown markers (`*`, `` ` ``, `~`) are ignored — so a selection taken from
rendered Markdown still lands on the source, and `source` comes back in source form.

Failure shape for the whole request (still HTTP 200, so the browser half can fall back):

```json
{ "ok": false, "error": "unsupported file type: .pdf" }
```

### `POST /dsh-file-annotation/source`

Reads one text file for the HTML source view.

```json
{ "path": "agenda.html" }
```

```json
{ "ok": true, "value": { "text": "<!doctype html>…", "truncated": false, "characters": 8123 } }
```

`path` may be absolute or workspace-relative. A relative path is tried under every
registered workspace root (and then the process directory), because at least one
sidebar hands us the path exactly as its tab stores it.

`text` is capped at 400,000 characters; `truncated` says whether it was cut.
A missing route (`404`) means the host half predates this feature: restart dsh web.

Both routes share the same file limits and refusals as above.

### `POST /dsh-file-annotation/pack`

Returns the document with its local images and stylesheets inlined, for the rendered
view. The response body is the HTML itself (`text/html; charset=utf-8`), not JSON, so
the payload is not escaped twice.

```json
{ "path": "docs/report.html", "budget": 12582912, "maxAsset": 2097152 }
```

Counts travel in headers: `x-fa-inlined`, `x-fa-skipped`, `x-fa-bytes`, plus the skip
reasons `x-fa-skip-size` (over the per-item cap), `x-fa-skip-budget` (over the total
budget) and `x-fa-skip-missing` (unreadable).

`maxAsset` widens the per-item cap for one request (the browser half sends 8 MiB when
the user raises the limits from the pane).

- Only `<img src>` and `<link rel="stylesheet" href>` with relative paths are touched;
  `data:`, `http(s):`, `//` and `#` references are left exactly as they are.
- Images become `data:` URIs (base64); stylesheets become inline `<style>`.
- Fonts, `url()` inside CSS, `<video>`/`<audio>`/`<iframe>` are never inlined.
- Caps: 12 MB per response by default (the browser half may ask for up to 40 MB),
  2 MB per image, 1 MB per stylesheet, 200 references, 48 MB hard ceiling.
- Nothing is written to disk: the packed document is a string built in memory and sent
  straight back; the browser builds the iframe from `srcDoc`.
- A skipped image keeps its box with a one-pixel placeholder; a skipped stylesheet is
  dropped. Both are counted in `x-fa-skipped`.
- Missing route (404) means the host half is older: the browser half falls back to the
  raw source text.

Limits: body ≤ 128 KiB, file ≤ 4 MiB, regular files only, text extensions only, no NUL bytes.

## Browser → storage

Annotations are per absolute path in `window.localStorage` under
`dsh-file-annotation:v1:<absolute path>`:

```json
[
  {
    "id": "fa-abc123-x9y2",
    "quote": "这里是重点，注意。",
    "comment": "改成 2025 年全年数据",
    "start": 148,
    "end": 157,
    "hint": 0.42,
    "kind": "line",
    "line": 12,
    "endLine": 13,
    "heading": "三、风险",
    "createdAt": 1733300000000
  }
]
```

`start`/`end` index the preview's concatenated DOM text at capture time and are only a
fast path: when they no longer line up, the browser half re-finds `quote`.

`kind` is `line` (text/code previews, 1-based), `page` (PDF and Office previews), or
`text` (renderers that expose neither).

## Browser → composer

The message block is plain text appended to the session draft through the
conversation input facade (`insertText`, never replacing existing user text):

```
我在文件「report.md」上标了 2 处批注：

文件：C:\Users\me\report.md

1. 第 12–13 行 / 「三、风险」
   原文：「……」
   我的批注：……

2. 第 40 行
   原文：「……」
   我的批注：……
```

No instruction sentences are added: the user decides what to ask.
