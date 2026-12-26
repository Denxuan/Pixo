# 笔记工具设计

> 状态：第一版已实现，待试用　｜　适用版本：Pixo 1.0
>
> 新插件。主程序源码不出现这个工具的名字、命令、路由或翻译。

## 意图

在 Pixo 里按 Typora 的方式写本机笔记。打开就是一张正在写的稿纸：输入 Markdown，当前块马上变成标题、列表或表格。需要看原文时，再切到源码。笔记留在这台电脑上，不上传，不做账号。它是可选插件，不装进主程序。

编辑器用业界现成组件，不自己做一套所见即所得引擎。

## 目标

- 插件 id 是 `notes`，目录是 `plugins/notes/`。界面、文案、命令和原生库都在这个目录。
- 左栏是笔记列表，右栏默认是即时预览编辑面。写和读在同一块地方完成，不并排放源码和预览。
- 即时预览用 Milkdown 的 Crepe 编辑器，按官方 React 接法：`@milkdown/react` 的 `MilkdownProvider`、`useEditor` 和 `<Milkdown />`。它按 Typora 的思路做，底层是 ProseMirror 和 remark。磁盘和数据库里保存的仍是 Markdown 原文。
- 提供源码模式。源码模式用 CodeMirror 6 显示和修改同一份 Markdown。两种模式来回切换时，正文不丢、不改写成 HTML。
- 标题取正文第一行非空文字，去掉开头的 `#`。没有可用文字时显示「未命名笔记」。
- 输入后自动保存。切换笔记、页面失活、关闭工具之前，未写完的内容先落盘。
- 可以新建、删除。删除先确认。
- 首页搜索调用本插件的搜索命令，按标题和正文匹配，最多 6 条。点结果打开对应笔记。
- 关闭工具只停用入口。数据还在。移除插件时，宿主删除这个插件的数据目录。
- 数据页能看到数据库位置，并能在文件管理器中显示。

## 非目标

- 不改 `src/` 和 `src-tauri/`。不往 `src/plugins/registry.ts` 或 `src-tauri/src/plugins.rs` 登记。
- 不加宿主权限、宿主命令或宿主事件。
- 不做文件夹树、标签、双向链接、白板、评论、协作和云同步。笔记可以放进一个分组。分组存在本机数据库里，不写进 Markdown 文件。
- 不做 Typora 的数学公式、Mermaid、流程图、导出 PDF/Word、自定义 CSS 主题、专注模式和打字机模式。
- 不把笔记导出成站点，不导入 Obsidian 库或文件夹。
- 不在编辑面执行脚本，不渲染原始 HTML。
- 不做全局快捷键。打开笔记走侧栏、首页搜索和托盘。源码模式用页面上的切换，不占用宿主快捷键。
- 第一版不做附件库，不接收拖入或粘贴的图片文件。图片语法可以写进原文，编辑面只显示替代文字。

## 反目标

- 为了这个插件去改宿主，或在主程序里写下 `notes` 这个 id。
- 用 `<textarea>` 当编辑器，或手写 Markdown 子集解析。
- 默认做成左右对照的源码加预览。那是另一类编辑器，不是 Typora 的写法。
- 把编辑结果存成 HTML。保存内容必须仍是 Markdown。
- 把未消毒的 HTML 直接插进页面。
- 链接在应用内打开任意地址。只有 `http` 和 `https` 可以点，并且走系统浏览器。
- 关闭或删除时不确认，或确认后仍丢掉未保存内容。
- 插件启动或打开笔记时访问网络。

## 约束

- 遵循 `docs/plugin-authoring.md`。清单第 1 版，`engines.pixo` 为 `^1.0.0`，三个桌面系统都支持。
- 原生库是 `cdylib`，只依赖 `pixo-plugin-abi` 和 SQLite。不链接 Tauri，不保存 `AppHandle`。
- 数据在 `data_dir()` 下。移除插件时宿主会删掉这个目录。
- 权限是 `dialog:allow-open`、`path:appdata`、`opener:allow-open-url`、`opener:allow-reveal-item-in-dir`。`process` 是空数组。打开本地 Markdown 只在用户选择文件之后读写这一份，保存时写回原文件。
- 命令在宿主的阻塞线程里执行。这一版没有长时间网络工作。
- 面向用户的文案在 `plugins/notes/ui/lang/`，简体中文和英文都要有。key 以 `zdx.` 开头。原生库只返回 `code` 和 `params`。
- 界面用 UnoCSS。插件组件显式导入。React、Ant Design 和 i18n 走主程序已经放进 `__PIXO_EXTERNALS__` 的那一份，本插件用自己的 `shims/`，照 `plugins/brew` 的接法，不引用其他插件的源码。
- `@milkdown/crepe`、`@milkdown/react`、`@milkdown/kit`、CodeMirror 放在本插件自己的 `package.json`，不进主程序依赖。编辑器随深色主题切换。
- 安装后默认关闭。关闭态做在本插件页面上。
- 和现有工具共享的手势是搜索和托盘。笔记是这个插件自己的对象，不复用剪贴板记录或截图。

## 方案

Typora 的核心不是预览栏，而是同一张稿纸上的即时预览：标记在被理解之后收起来，文件仍是 Markdown。源码模式只是备用。

考虑过三种做法。

1. 源码加预览。CodeMirror 写原文，旁边用 markdown-it 渲染。实现直接，但写的时候一直看见标记，不是 Typora。
2. 即时预览。默认在成稿上改，另给源码模式。用 Milkdown Crepe 做编辑面，源码模式用 CodeMirror。
3. 自己用 ProseMirror 或 contenteditable 做一套 Typora 引擎。能完全仿，但等于重做编辑器。

采用第 2 种。第 1 种不符合这次要参考的产品。第 3 种超出这一版。

组件选择：

| 用途 | 组件 | 原因 |
|---|---|---|
| 即时预览 | `@milkdown/crepe`、`@milkdown/react` | 官方 React 接法包住 Crepe。公开说明就是受 Typora 启发的所见即所得 Markdown 编辑器，保存结果仍是 Markdown。 |
| 源码模式 | CodeMirror 6、`@codemirror/lang-markdown`、`@uiw/react-codemirror` | 接口插件已经用 CodeMirror。源码模式只负责原文。 |
| 列表和确认 | Ant Design | 主程序已经提供，插件不再带一份。 |

不采用 Monaco。不自己拼 markdown-it 预览栏作为默认界面。

## 身份与清单

| 项 | 值 |
|---|---|
| `name` | `notes` |
| 显示名 | 笔记 / Notes |
| 说明 | 用 Markdown 在本机写笔记 / Write Markdown notes on this computer |
| `version` | `1.0.0` |
| `order` | 60 |
| 分组 | `more` |
| 图标 | `FileTextOutlined` |
| 分类 | `notes`，文案「笔记」/ `Notes` |
| 路由 | 宿主定为 `/notes` |
| 库名 | `pixo_notes`。macOS `libpixo_notes.dylib`，Linux `libpixo_notes.so`，Windows `pixo_notes.dll` |
| 事件 | `notes.enabled` |
| 托盘 | `notes.tray`，一项「打开」 |
| 搜索 | `notes.search` |

`register` 返回 `Page` 和 `place`。`place` 显示数据库文件并允许在文件管理器中显示。不返回 `export`、`session`、`capability`、`activity`。第一版不导出。

## 界面

页面使用宿主的 `Page`。标题是「笔记」。

开启时是两栏，放在同一屏里：

```
[搜索笔记]  [新建]
会议记录          即时预览 | 源码          [删除]
下周一对齐
购物
                  会议记录
                  下周一对齐
```

- 左栏约 240px。顶上是搜索框和「新建」。下面按最近更新列出笔记，显示标题和一行摘要。当前项有选中态。
- 右栏是当前笔记。顶上是「即时预览 / 源码」、保存状态和删除。默认即时预览。
- 即时预览里，标题、强调、列表、引用、代码、表格按书写结果出现。当前正在改的块可以露出必要标记。任务列表可以勾选，勾选写回 `- [ ]` / `- [x]`。
- 源码模式显示同一份 Markdown 原文。切回即时预览时，用这份原文重新打开编辑器。
- 没有笔记时，右栏是空状态，并提供新建。
- 关闭时整页换成关闭态：说明、开启按钮。不渲染列表，也不去读数据库。

新建立刻插入一条空笔记并选中。空笔记可以留着，不自动删。

删除、关闭工具都先确认。关闭确认用插件自己的文案。

首页搜索点进一条笔记时，路由状态带 `focus`，值为笔记 id 的十进制字符串。页面每次收到新的 `focus` 都选中这一条，不只在首次挂载时处理。宿主会保住已打开的插件页，离开再回来时页面还在。

输入停止 400 毫秒后自动保存。切换笔记、切换模式、页面变为未激活、关闭工具之前，先把未写完的内容写入。保存失败时留在当前笔记，并显示错误，不丢草稿。

从即时预览取出正文时，以编辑器序列化出的 Markdown 为准。不能把页面 HTML 存进数据库。

## 保存的数据

SQLite 文件是 `data_dir()/notes.db`，WAL，忙等 2 秒。

| 存储 | 内容 |
|---|---|
| `notes_settings` | `enabled` |
| `notes` | `id`、`title`、`body`、`updated_at`、`path`。从本地打开的笔记记下原文件路径，空白新建的笔记 `path` 为空 |

正文按 Markdown 原文保存，不存渲染后的 HTML。单篇上限 200,000 个字符，超出返回 `invalid_input`。标题最多 80 个字符。列表不设硬上限，搜索仍最多返回 6 条。

`updated_at` 是毫秒时间戳。列表和首页搜索都按它从新到旧排。

当前编辑模式不入库。每次打开笔记都回到即时预览。

## 命令

| 命令 | 作用 |
|---|---|
| `notes.status` | 返回 `{ enabled }` |
| `notes.set_enabled` | 写入开关，发出 `notes.enabled` |
| `notes.list` | 返回摘要列表，不含全文。可选 `query`，按标题和正文过滤 |
| `notes.get` | 按 id 返回全文 |
| `notes.save` | 有 id 则更新，无 id 则新建。返回保存后的笔记。若这条笔记有 `path`，同时把正文写回该文件 |
| `notes.import` | 打开文件选择，读取用户选中的 `.md` 或 `.markdown`。同一路径再次打开时回到已有笔记，并重新读取文件。取消时返回 `{ "cancelled": true }` |
| `notes.delete` | 按 id 删除 |
| `notes.search` | 首页搜索。关闭时返回空列表 |
| `notes.tray` | 托盘菜单和打开 |

`notes.search` 的载荷是 `{ "query", "limit", "language" }`。返回：

```json
{
  "items": [
    {
      "id": "12",
      "title": "会议记录",
      "subtitle": "下周一对齐",
      "usedAt": 1770000000000,
      "focus": "12"
    }
  ]
}
```

`id` 和 `focus` 都是笔记 id 的十进制字符串。标题为空时，`title` 用当前语言的「未命名笔记」或 `Untitled note`，不能返回空标题，否则首页会丢掉这条结果。`limit` 最大 6。

工具关闭时，除了 `status`、`set_enabled`、`search`、`tray`，其余命令返回 `disabled`。

错误码：`storage`、`disabled`、`not_found`、`invalid_input`、`unknown_command`。

## 编辑安全

- 即时预览不启用原始 HTML。
- 链接点击后，若是 `http` 或 `https`，调用宿主打开系统浏览器。其他协议忽略。不使用页面内跳转。
- 不加载远程图片，也不读取本地图片路径。
- 不把笔记正文写进诊断日志。

## 准入

- 数据留在本机 `notes/notes.db`。
- 可以整项关闭，关闭后托盘项一起退出。
- 权限只有应用数据、打开链接、在文件管理器中显示自己的文件。
- 共享手势是首页搜索和托盘。

## 验证

实现时至少覆盖：

- 新建、保存、再打开后正文不变，并且仍是 Markdown 原文。
- 在即时预览里改一段文字后，保存结果能在源码模式里看到对应 Markdown。
- 标题从第一行标题或正文取出。
- 搜索能按正文命中，关闭后搜索为空。
- 编辑面不执行脚本，也不把原始 HTML 插进页面。
- `pnpm build:plugins`、`cargo test --manifest-path plugins/notes/Cargo.toml --lib`、`pnpm test`、`pnpm build`。
- 实现时同步改 `.github/scripts/package-plugins.test.mjs` 的插件名单，以及 `docs/product.md` 的数据表。不改宿主源码。

## 待你确认

1. 默认界面按 Typora：即时预览，另给源码模式。不做左右对照。
2. 即时预览用 Milkdown Crepe 的 React 接法，源码模式用 CodeMirror。
3. 第一版不做文件夹、图片附件、公式、图表和导出。
4. 安装后默认关闭。

这四条定下来再写代码。
