# dsh-file-annotation

**在预览文件时直接标注。** 选中一段文字，写下你的意见；标几处都行；点一下「发送到对话」，
文件路径、每处原文和你的批注就一起进入输入框 —— Agent 改稿时能落在准确的那一行，而不是靠你形容"第三段那句"。

一个 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) Web 插件，纯前端 + 一个只读定位接口，无第三方依赖、无构建步骤。

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
![Platform: DSH web](https://img.shields.io/badge/platform-DSH%20web-blue)
![Node: >=22](https://img.shields.io/badge/node-%3E%3D22-brightgreen)

顶栏入口，和官方预览自带的按钮并排：

![Preview toolbar with the annotation entry](docs/screenshots/markdown-entry.png)

批注清单（可以拖动标题栏挪开，不挡正文）：

![Annotation panel](docs/screenshots/markdown-panel.png)

---

## 目录

- [为什么需要它](#为什么需要它)
- [功能](#功能)
- [支持哪些文件](#支持哪些文件)
- [安装](#安装)
- [使用](#使用)
- [发给 Agent 的内容长什么样](#发给-agent-的内容长什么样)
- [工作原理](#工作原理)
- [接口](#接口)
- [配置项](#配置项)
- [排障](#排障)
- [边界与已知限制](#边界与已知限制)
- [数据与隐私](#数据与隐私)
- [卸载](#卸载)
- [开发](#开发)
- [与其它插件的分工](#与其它插件的分工)
- [English summary](#english-summary)
- [许可证](#许可证)

## 为什么需要它

让 Agent 改文章时，最费劲的往往不是"改什么"，而是"改哪里"：

- 你用文字描述位置（「第三段那句」「表格上面那句」），Agent 经常找错，或者改到意思相近的另一句；
- 你把整段贴给它，它可能顺手改了不该动的地方；
- 长文档里改一处，来回复述位置要好几个回合。

这个插件把"指位置"变成"圈位置"：你在文件上划出要说的那段，写一句话，一条消息里同时带上**文件路径 + 原文 + 行号/页码 + 你的意见**。Agent 读文件、按原文搜索，都能直接落在同一处。

## 功能

- **选中即批注**：在预览里拖选文字，选区旁边就浮出「加批注」，不用先开任何面板。
- **多处标注**：一句话标一处，编号 1、2、3…，随时回头编辑、删除、跳转定位。
- **一条消息带走全部**：文件路径 + 每处原文 + 位置（行号 / 页码 / 所在小标题）+ 你的意见。
- **回源取原文**：浏览器里选中的是"渲染后的文字"，插件会回源文件取出**源码形态**的原文和真实行号，Agent 搜得到。
- **不覆盖你的草稿**：内容是**追加**到输入框末尾，你还能在后面补一句要求再发送。
- **按文件记忆**：切标签、刷新都还在（存在浏览器的 localStorage）；发送后自动清空。
- **跟随主题、中英双语**：用 DSH 的主题色令牌，暗色/亮色都清楚；界面文案跟随 DSH 语言。
- **面板可拖动**：浮动面板拖标题栏就能挪开，不挡正文。
- **HTML 走源码批注**：HTML 预览是隔离 iframe，选不到渲染文字；插件提供源码视图，按源码行号批注。

## 支持哪些文件

| 文件类型 | 能批注 | 位置信息 | 文字高亮 |
| --- | --- | --- | --- |
| Markdown（官方预览） | ✅ | 源文件行号 + 最近的小标题 | ✅ |
| Markdown（dsh-better-sidebar 查看器） | ✅ | 靠原文匹配定位 | —（见[已知限制](#边界与已知限制)） |
| 纯文本 / 代码 / 日志 / CSV / JSON / YAML … | ✅ | 行号 | ✅ |
| PDF（有文字层） | ✅ | 页码 | ✅ |
| Word / Excel / PowerPoint | ✅ | 页码（转换后的分页） | ✅ |
| HTML | ✅（渲染视图或源码视图） | 页码/行号见下 | ✅ |
| 图片 | ❌ | 选不到文字 | — |

几点说明：

- **PDF 与 Office 能批注，是因为预览本身带文字层**（PDF.js 的选区层；Word/Excel/PPT 是先转成 PDF 再看）。扫描版 PDF 整页是图片、没有文字层，就选不到字。
- **`.md` 平时被 [dsh-better-sidebar](https://github.com/omdsh-dev/DSH-better-sidebar) 接管**，走它自己的查看器，官方预览那套工具栏不会出现。所以插件同时注册到它的公开服务，把「批注」按钮挂到它的文件标签栏上，选字照样能加批注。
- **HTML 点「批注」会打开两个视图，各自可以单独关掉**：
  - **渲染预览**：插件自己渲染一份（`sandbox="allow-same-origin"`、禁用脚本的同源 iframe），因此在渲染页上也能直接选字、浮出「加批注」、叠高亮。这一份里的**本地图片与样式会被内联**（`<img src>` → data URI，`<link rel=stylesheet>` → `<style>`），所以相对路径的资源也能显示；字体、CSS 里的 `url()`、视频音频与外部 http(s) 资源不内联。
    内联全程**在内存里完成，不写任何临时文件**：默认每次最多内联 12 MB（单片图片 2 MB），面板上会显示「已内联 N 个 / 跳过 M 个」并注明跳过原因；需要时可以一键把上限提到「单片 8 MB、总量 40 MB」重载。
  - **脚本默认关闭**。渲染视图用的是 `sandbox="allow-same-origin"`（同源、禁脚本）。标题栏有「脚本：关/开」开关；开启意味着这个页面与 DSH **同源且可执行脚本**，它能读写本页的同源数据（包括 localStorage 里的批注），所以默认关、开启时界面会显示黄字警告——只对你信任的 HTML 打开。
  - **源码批注**：带行号的原始 HTML，按源码行号定位，跨标签的选区在这里最可靠。
  - 官方预览本身仍是隔离 iframe（`sandbox` 不给页外访问），插件不去改它。

## 安装

### 方式一：插件页面（推荐）

1. DSH Web 打开 **插件** 页面 → **添加插件** → 选择本仓库所在目录（本地 clone 下来的那个文件夹）。
2. 启用后 **刷新一次页面**（浏览器要重新加载前端代码）。

### 方式二：Agent 里装

对 Agent 说：

```
把 C:\path\to\dsh-file-annotation 这个目录作为 bundle 安装进 profile
```

它等价于调用 `plugin_manager` 的 `install_bundle`，`target` 传这个目录的**绝对路径**。

### 说明

- 没有 npm 依赖、没有构建步骤：`lib/client.js` 是手写的浏览器模块，只从 DSH 的模块表里取 `react` 和 `react-dom`。
- 装完如果没看到按钮，**先刷新页面**；`.md` 的按钮在文件标签栏右侧（不在预览顶栏）。
- 需要 DSH Web（`0.2.x`）；Node `>=22`。

## 使用

### Markdown / 纯文本 / 代码

1. 打开文件（`dsh-better-sidebar` 的查看器或官方预览都行）。
2. 用鼠标**拖选**一段文字 —— 选区旁边会浮出「加批注」。
   （也可以点标签栏的「批注」打开面板，再点面板底部的「用当前选区加批注」。）
3. 写下意见，**Ctrl+Enter 保存**（留空表示"只标位置"）；Esc 取消。
4. 保存后：官方预览里原文会出现浅色底 + 编号；Markdown 查看器里会直接弹出清单（它不叠高亮）。
5. 面板里可以编辑、删除、清空；点位置的灰字可以跳过去。
6. 点「**发送到对话**」。

### PDF / Word / Excel / PowerPoint

同上，入口在**预览顶栏**的「批注」按钮（和「重新读取文件」「更多打开方式」并排）。PDF 的位置记作「第 N 页」。

### 发送之后

内容会**追加**到当前会话输入框的末尾，光标留在末尾，不覆盖你已经打的字。你在后面补一句「按上面改」再回车即可。
发送成功后这个文件的批注会清空。如果输入框此刻不可用（正在发送、或状态不允许编辑），插件会把内容复制到剪贴板并提示你粘贴。

## 发给 Agent 的内容长什么样

```
我在文件「report.md」上标了 2 处批注：

文件：C:\Users\me\docs\report.md

1. 第 12–13 行 / 「三、风险」
   原文：「……」
   我的批注：口径不对，改成 2025 年全年数据。

2. 第 40 行
   原文：「……」
   我的批注：这句写具体一点
```

刻意**不加**任何"只改这里""不要动别处"之类的指令句——要不要限定范围由你自己在输入框里说。

## 工作原理

插件由两个半身组成：

```
lib/index.js   宿主半身：一个只读的 POST /dsh-file-annotation/locate 路由
lib/client.js  浏览器半身：顶栏/标签栏入口、选区浮钮、批注编辑器、清单、高亮叠层、写输入框
```

**为什么需要宿主那半身？** 因为浏览器里能选中的是**渲染后**的文字：Markdown 的 `**重点**` 在页面上只剩 `重点`，Agent 拿去 `grep` 可能找不到。所以点「发送」时，浏览器会把选中的文字发给本机路由，路由在**源文件**里做容错匹配，回传源码形态的原文和真实行号：

- 空白折叠比较；再退一步，把空白全部去掉比较（跨段落的选区在 DOM 里没有换行）；
- 忽略 `*`、`` ` ``、`~` 这类行内 Markdown 标记（但回传的原文里保留它们）；
- 同一句话在文件里出现多次时，用选区在全文里的相对位置（`hint`，0..1）挑最近的那一处。

**高亮**是叠在预览之上的一层 fixed 定位方块，位置来自选区的 `Range.getClientRects()`，滚动、缩放、重排都会重算，不改动预览自己的 DOM。

**写输入框**走 DSH 的会话级输入门面（`insertText`），拿到当前草稿末尾再追加，所以不会覆盖你已输入的内容。

## 接口

宿主半身只注册一个路由（前缀 `/dsh-file-annotation`）：

```
POST /dsh-file-annotation/locate
{ "path": "C:\\docs\\report.md", "quotes": ["这里是重点，注意。"], "hints": [0.42] }
```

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

- `items[i]` 对应 `quotes[i]`；找不到时返回 `{ "found": false }`，浏览器端退回使用选中的渲染文字。
- 限制：请求体 ≤ 128 KiB，文件 ≤ 4 MiB，仅普通文本文件（按扩展名判断、含 NUL 字节视为二进制），最多 20 段、每段 ≤ 4000 字符。
- 只读：不写文件、不列目录、不联网。

`GET /dsh-file-annotation/health` 返回 `{ "ok": true, "value": { "ready": true } }`，方便确认宿主半身活着。

HTML 的源码视图用另一个只读路由（同样只读、不列目录）：

```
POST /dsh-file-annotation/source
{ "path": "C:\\docs\\report.html" }
→ { "ok": true, "value": { "text": "<!doctype html>…", "truncated": false, "characters": 8123 } }
```

超过 40 万字符会截断并置 `truncated: true`。浏览器端只渲染它，不执行其中的脚本。

## 配置项

**没有配置项。** 插件的行只做「加载」一件事，不需要在 `cordis.patch.yml` 里写任何 `config`。

## 排障

| 现象 | 原因与处理 |
| --- | --- |
| 顶栏/标签栏看不到「批注」 | 九成是**没刷新页面**（装完或升级后要刷新一次）。如果只是 `.md` 里没有，看它标签栏右侧，而不是预览顶栏。 |
| 选字后不弹「加批注」 | 点标签栏「批注」打开面板，面板顶部有一行**诊断**，直接告诉你是哪一步没过（见下表）。 |
| 发送后输入框没内容 | 输入框当时不可写（正在发送或状态不允许），插件会退回复制到剪贴板并提示；粘贴即可。 |
| `.md` 里没有文字高亮 | 已知限制，见下一节。 |
| PDF 选不到字 | 扫描版 PDF 没有文字层。 |
| 图片没有「批注」 | 图片没有可选的文字。 |

诊断那一行的含义：

| 诊断文字 | 意思 |
| --- | --- |
| 还没监听到选区 | 还没划选，或选区在非文件区域（聊天、输入框）被主动忽略。 |
| 已识别选区 N 字（已定位） | 一切正常，可以直接加批注。 |
| 已识别选区 N 字（没落在预览容器里，仍可批注） | 选区标到了位置，但拿不到高亮锚点——常见于第三方查看器。 |
| 选区在输入框里 | 你在输入框里选了字，插件不接管。 |
| 选区落在批注界面自己身上 | 你在批注面板/编辑框里选了字。 |
| 拿不到选区位置 | 浏览器没给出可测量的选区矩形（极少见）。 |
| 选区太长（超过 1500 字） | 一次别选太长，分开标几处更好用。 |

## 边界与已知限制

- **`.md` 查看器里不叠文字高亮。** 那个查看器的正文容器没有对外标记，硬贴会跟着它自己的渲染乱跑，所以只保证批注内容和位置准确。
- **图片不能批注**（没有可选文字）。想圈图片请配合同作者的 `dsh-image-annotate`。
- **扫描版 PDF 不能批注**（没有文字层）。
- 批注按「文件绝对路径」存在**当前浏览器**里，换电脑、换浏览器不共享，也没有多窗口实时同步。
- 发送时若文件已被改过、原文找不到，插件不会瞎猜：它会照原样发送你选中的文字，位置信息以浏览器看到的为准。

## 数据与隐私

- 批注存在浏览器 `localStorage`，键名 `dsh-file-annotation:v1:<文件绝对路径>`，内容是若干条 `{ quote, comment, start, end, line/page, heading }`。
- 唯一的网络请求是发往本机的 `POST /dsh-file-annotation/locate`（127.0.0.1），不上传任何内容。
- 插件**不修改**你的文件，不写工作区，不创建后台进程。

## 卸载

1. **插件** 页面里禁用或移除它；或让 Agent 调 `plugin_manager` 的 `remove_bundle`（`target` 传 `dsh-file-annotation`）。
2. 刷新页面。
3. 想清掉残留的批注记录：浏览器控制台执行
   ```js
   for (const key of Object.keys(localStorage)) if (key.startsWith('dsh-file-annotation:')) localStorage.removeItem(key)
   ```

## 开发

```bash
git clone https://github.com/thomasly/dsh-file-annotation.git
cd dsh-file-annotation
npm test          # 等价于 node --test test/locate.test.mjs，纯离线
```

仓库结构：

```
lib/index.js            宿主半身（定位路由）
lib/client.js           浏览器半身（手写 CJS 模块，无构建）
locale/{zh,en}.json     插件页面显示的标题与说明
cordis.patch.yml        bundle 的行声明
icon.svg                插件图标
docs/screenshots/       README 图片
test/locate.test.mjs    定位算法的单元测试
CONTRACT.md             两半之间的接口与存储格式
```

调试时最省事的方式：把仓库目录链接进 profile（`install_bundle` 做的就是这件事），改完 **刷新页面** 即可加载新前端，不需要重启 DSH。

定位算法是纯函数（`normalize` / `locateQuote` / `headingAt` / `lineAt`），测试都在这几个函数上，想改匹配规则先跑 `npm test`。

## 与其它插件的分工

| 插件 | 管什么 |
| --- | --- |
| **dsh-file-annotation**（本插件） | 文件预览里的文字 |
| `@changfenhuang/dsh-annotation` | 助手回复里的文字 |
| `dsh-quote-followup` | 引用对话原文追问 |
| `dsh-image-annotate` | 图片上涂写、圈选、加文字 |

## English summary

A DSH Web plugin for annotating files while you preview them. Select text, leave a
comment, repeat as often as you like; one click appends the file path, every quoted
passage (in **source form**, with real line numbers or PDF page numbers) and your
comments to the composer, so the agent edits the exact place you meant.

Works for Markdown, plain text, code, PDF (with a text layer) and Office previews.
Markdown opens in `dsh-better-sidebar`'s own viewer, so the entry is registered on its
file-tab toolbar through the public `ctx.betterSidebar.registerTabAction` API; the
shipped document preview gets the entry through `sidebar.right.tab.document.actions`.

No SDK, no build step, no network calls except one local read-only route
(`POST /dsh-file-annotation/locate`) that maps rendered text back to source text.
MIT licensed.

## 许可证

[MIT](LICENSE) © 2026 刘阳 (thomasly)
