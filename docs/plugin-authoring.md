# 编写 Pixo 插件

> 状态：按当前宿主实现写。接口主版本是 1。适用版本：Pixo 1.0。
>
> 这份文档给下一个插件的设计用。主程序安装包不含插件。用户在侧栏「常用」里的插件页安装后，程序才下载、校验并加载。

## 边界

一个插件是一个可选工具。它的界面、文案、命令和原生逻辑都放在 `plugins/<id>/`。主程序只提供安装、加载、权限检查和下面列出的通用能力。

设计时守住这几条：

- 工具发现不依赖固定名单。正式安装时，宿主在 `plugin_host/trust.rs` 中单独维护兼容模式的可信 ID。开发宿主在 `src-tauri/src/plugin_host/workspace.rs` 扫描清单，前端根据宿主返回的记录生成入口。
- 插件是 `cdylib`，用 `extern "C"` 导出入口。它不链接 Tauri，不保存 `AppHandle`。
- 需要新能力时，先在宿主加一项与具体工具无关的操作，写成权限标识，再让插件声明它。不要为某一个插件加宿主命令。
- 插件之间不互相链接。需要另一个已安装插件时，走宿主的 `plugin_call`，用对方的插件 id 和它清单里的命令。
- 数据留在本机。未经用户操作，不上传。

安装、关闭和移除是三件事：

- 安装：工具出现，并且是开启的。
- 工具自己的开关：只是暂时停用。入口按关闭处理，数据还在。
- 删除开发插件目录会保留用户数据。卸载正式安装的插件默认保留专属数据，勾选永久删除后才会清理。共享主机库始终保留。

## 目录

```
plugins/<id>/
  plugin.json          清单
  Cargo.toml           原生库。没有它就不会打进发布目录
  src/lib.rs           导出四个 C 入口
  ui/                  页面、组件、类型、文案
  ui/register.tsx      界面入口，导出 register(host)
  ui/lang/zh-CN.json
  ui/lang/en.json
  shims/               把 React、Ant Design、i18n 指到主程序实例
  vite.config.ts
  package.json         只有这个插件用到的前端依赖
  tests/
```

`plugins/abi` 是宿主和插件共用的 C 接口，不是一个工具。`pnpm-workspace.yaml` 已包含 `plugins/*`。根目录 `package.json` 放共享依赖；只被一个插件使用的包放在该插件的 `package.json`。

界面用 `pnpm build:plugins` 构建。它扫描同时提供 `plugin.json`、`Cargo.toml` 和 `vite.config.ts` 的插件目录。界面打包为 `target/ui/<browser>`，文件名由清单中的 `browser` 声明，通常是 `ui.js`。样式要打进这个文件。

## 清单

`plugin.json` 是第 1 版。名字沿用 VS Code 扩展清单。下面是结构，字段含义见后文。

```json
{
  "manifestVersion": 1,
  "name": "notes",
  "displayName": { "zh-CN": "笔记", "en": "Notes" },
  "description": { "zh-CN": "留下本机笔记", "en": "Keep notes on this computer" },
  "version": "1.0.0",
  "order": 40,
  "engines": { "pixo": "^1.0.0" },
  "activationEvents": ["onStartupFinished"],
  "platforms": ["macos", "windows", "linux"],
  "main": {
    "macos": "libpixo_notes.dylib",
    "linux": "libpixo_notes.so",
    "windows": "pixo_notes.dll"
  },
  "browser": "ui.js",
  "permissions": ["path:appdata"],
  "fileTypes": [{ "name": "Markdown", "extensions": ["md", "markdown"] }],
  "process": [],
  "contributes": {
    "views": [{
      "id": "notes",
      "group": "more",
      "icon": "FileTextOutlined",
      "category": { "id": "notes", "zh-CN": "笔记", "en": "Notes" }
    }],
    "commands": [{ "command": "notes.status", "title": "Status" }],
    "events": ["notes.enabled"],
    "menus": { "tray": [{ "command": "notes.tray" }] }
  }
}
```

| 字段 | 规则 |
|---|---|
| `name` | 插件 id。匹配 `^[a-z][a-z0-9-]{0,31}$`，并且等于目录名。 |
| `displayName`、`description` | 各有非空的 `zh-CN` 和 `en`。插件页按当前语言显示。 |
| `version` | 非空，最多 32 个字符。目录里的版本更高时，插件页提供更新。 |
| `order` | 非负整数。只用于侧栏和目录排序，越小越靠前。SSH 是 10，Docker 是 20，Homebrew 是 30。新插件选一个不冲突的数。 |
| `engines.pixo` | 主版本必须是 1。接受 `1`、`1.0.0`、`^1.0.0`、`~1.0.0` 这种写法。主版本不是 1 的目录行会被跳过，包也不能安装。 |
| `activationEvents` | 只能有一项，并且是 `onStartupFinished`。宿主启动后加载。 |
| `platforms` | `macos`、`windows`、`linux` 的不重复列表。当前系统不在里面时，目录不显示这一行。只支持一个系统时，`main` 可以写成那个系统的文件名字符串。 |
| `main` | 当前系统的原生库文件名。macOS 以 `.dylib` 结尾，Linux 以 `.so` 结尾，Windows 以 `.dll` 结尾。文件名不能含斜杠。Cargo 的 `[lib] name` 要和这个文件名对应：`pixo_notes` 在 macOS 上是 `libpixo_notes.dylib`，在 Windows 上是 `pixo_notes.dll`。 |
| `browser` | 界面入口，一个 `.js` 文件名。现有插件都是 `ui.js`。 |
| `permissions` | 下面权限表里的标识，不重复。不认识的标识不能安装。包里的权限只能是发布目录里那一份的子集。 |
| `fileTypes` | 可选。每一项有 `name` 和 `extensions`。`name` 非空，最多 40 个字符。`extensions` 是不含点的字母数字后缀，最多 16 项。声明后，这个插件的打开、多选和保存对话框按这些后缀过滤。没写时，打开不过滤，保存仍用 JSON。选文件夹不受影响。最多 8 项。 |
| `process` | 这个插件会启动的可执行文件名，不含路径。安装确认里会展示。允许字母、数字、`.`、`_`、`-`，每项最多 32 个字符。没有子进程就写 `[]`。它是给用户看的名单，宿主不按这个名单拦截进程。包里的名单必须和目录里的完全一致。 |
| `contributes.views` | 恰好一项。`id` 等于 `name`。`group` 只能是 `common` 或 `more`。`icon` 是 Ant Design 图标组件名，以 `Outlined`、`Filled` 或 `TwoTone` 结尾，例如 `CloudServerOutlined`。侧栏和插件页用它画这一项。缺省时用和「插件」相同的格子图标。`category` 有 `id`、`zh-CN`、`en`。`id` 匹配 `^[a-z][a-z0-9-]{0,31}$`，两种文案非空且最多 24 个字符。同一 `id` 在插件页合成一组卡片。没有分类时归入「其他」。 |
| `contributes.commands` | 每一项有 `command` 和 `title`。`title` 非空，最多 80 个字符。`command` 必须是 `<name>.<local>`，`local` 匹配 `^[a-z][a-z0-9_]{0,63}$`。界面、托盘和别的插件调用的每个命令都要列在这里，否则 `plugin_call` 返回 `unknown_command`。 |
| `contributes.events` | 可选。每一项是 `<name>.<local>`，规则与命令相同。原生库发出事件时只传 `local`。宿主发出 `<name>://<local>`。 |
| `contributes.menus.tray` | 可选。每一项的 `command` 必须已经出现在 `commands` 里。可选 `when`，非空且最多 80 个字符。 |
| `contributes.search` | 可选。`command` 必须已经出现在 `commands` 里。首页搜索会调用它，载荷是 `{ "query", "limit", "language" }`。插件返回 `{ "items": [{ "id", "title", "subtitle", "usedAt", "hostId", "focus" }] }`，最多 6 条。工具关闭时返回空列表。 |

`common` 放进侧栏「常用」，排在截图和固定的「插件」项之后。`more` 放进「更多」。路由由宿主定为 `/<name>`。不要在主程序里写这条路由。

## 信任和隔离

正式安装分两种模式。

- `api`、`brew`、`devtools`、`docker`、`notes`、`ports`、`sdk`、`ssh` 保留现有 React 界面和用户权限的原生 Worker。开发工作区也属于可信代码，构建脚本与插件会以当前用户权限执行。只在可信仓库中启用。
- 其他 ID 只能安装由宿主所信任的发布密钥签名的纯计算插件。当前要求 `permissions` 和 `process` 都是空数组。受限 Worker 不接收宿主回调能力，不能使用数据目录、跨插件调用、系统对话框、事件和 Stream。macOS 在加载动态库前启用进程沙箱。Linux 需要 `/usr/bin/bwrap` 和可用的命名空间，系统库只读挂载，工作进程不继承用户环境。Windows 为每次启动创建独立的 AppContainer，不授予额外能力。宿主只向该身份授予临时目录、Worker 和已校验 DLL 副本的读取与执行权限，通过 Job Object 限制为单进程，正常退出时删除临时配置。Windows 允许所有应用包读取的系统资源仍可能可见。隔离失败不会切换为兼容模式。
- 受限安装包的界面是独立 ES 模块，导出 `mount(root, { call, language })`。在仅允许脚本的 sandbox iframe 中运行，不注入 React、宿主状态或 Tauri SDK。界面必须自行打包依赖。通过独立 MessagePort 调用本插件清单中的命令，最多同时请求 8 次。窗口导航或加载超时会关闭端口。开发工作区的 `register` 只适合调试可信插件，不模拟这个环境。

例如，名为 `sample` 的受限插件可以这样显示自身版本。

```js
export async function mount(root, { call }) {
  const status = await call("sample.status", {});
  root.textContent = status.version;
}
```

兼容模式的 SDK 只提供主题模式的只读选择器。旧版 `invoke` 适配器只保留读取 SSH 状态和主机列表的兼容入口。兼容模式仍共享宿主 JavaScript 环境，不能用于不可信代码。

## 权限

标识写成 `<scope>:<name>`。界面上的句子由主程序翻译，插件不自带权限说明。新标识要同时加进宿主的权限表、插件页的翻译，以及发布脚本里的同一张表。

| 标识 | 允许的事 |
|---|---|
| `path:appdata` | 读写应用数据目录下自己的 `<id>/`。不能读写别的工具的目录。 |
| `dialog:allow-open` | 打开文件或目录选择、多选，以及保存对话框。也包含拖放授权的领取和释放。 |
| `opener:allow-open-url` | 打开一条 `http` 或 `https` 链接。 |
| `opener:allow-reveal-item-in-dir` | 在系统文件管理器中显示自己数据目录里的一个文件。 |

没有对应权限时，宿主返回错误码 2。不认识的操作返回 3。

`app:show` 和 `app:dependents` 不在权限表里。兼容模式插件可调用 `app:show`，已安装插件中只有 SSH 可查询依赖。`app:show` 打开 `/<id>`，可选非负整数 `hostId`。`app:dependents` 的载荷是 `{ "hostId" }`，宿主去问其他已加载插件的 `<id>.dependents` 命令，把返回的名称数组合并成一个数组。没有这个命令的插件会被跳过。某个插件回答失败时，这次查询失败，调用方不要把它当成“没有人使用”。宿主不保存 SSH 或 Docker 的类型。

## 原生库

macOS、Windows 和 Linux 共用同一种运行方式。宿主用当前应用的可执行文件启动独立子进程，每个原生插件版本独占一个进程。子进程在初始化桌面框架前进入工作模式，加载该版本的私有库副本。现有插件继续使用同一套 C ABI，无需额外安装服务。进程间通过匿名管道收发带请求编号的消息，字节流使用二进制传输。权限校验、事件和界面通道仍由主程序管理。

仅更新界面会复用当前进程。原生更新会先启动新进程，启动成功后才替换旧进程。新旧版本可能短暂并存，请避免在初始化时独占端口或对共享文件执行破坏性操作。启动握手超时为 30 秒，单次命令或回调的等待上限为 5 分钟。超时返回不保证底层操作已取消。删除或替换时，子进程等待正在执行的调用结束，再调用停止函数。宿主给整个退出流程留出 2 秒，超时后强制终止并回收进程。父进程意外退出时，子进程检测到管道关闭后自行退出。

兼容模式的进程隔离用于回收资源和限制崩溃影响，插件仍以当前用户权限运行。只安装可信插件。插件应在停止回调中主动结束自己启动的子进程，及时保存重要数据。工作进程退出后，macOS 和 Linux 会强制终止仍在该版本专属进程组内的进程，Windows 通过关闭该版本的 Job Object 终止其成员。切换版本时不会终止其他版本或其他插件的进程组。Unix 上通过 `setsid` 或 `setpgid` 脱离原进程组的程序，以及经外部服务代为启动的程序，都可能超出回收范围，插件需要自行管理。插件可通过环境变量 `PIXO_HOST_PID` 识别桌面宿主，`std::process::id()` 返回自身进程号。

`Cargo.toml` 里把库设成 `cdylib` 和 `rlib`。依赖 `pixo-plugin-abi`，不要依赖 Tauri。macOS 安装包开启了 Hardened Runtime，`src-tauri/Entitlements.plist` 包含 `com.apple.security.cs.disable-library-validation`，签名后的程序才能加载安装目录里的动态库。四个导出函数：

| 符号 | 作用 |
|---|---|
| `pixo_plugin_start` | 收到宿主函数表。`api` 必须是 1，`size` 不能小于 `HostFns`。成功返回 0。 |
| `pixo_plugin_call` | 参数是命令全名、JSON 载荷、输出字符串指针。成功返回 0，并把 JSON 写到输出。失败返回 1，输出 `{ "code", "params" }`。 |
| `pixo_plugin_free` | 释放本库分配的输出字符串。 |
| `pixo_plugin_stop` | 卸下前调用。断开会话、关掉运行时，再清空宿主函数表指针。 |

`HostFns` 在 `plugins/abi`。字段按顺序是 `size`、`api`、`user`、`emit`、`data_dir`、`op`、`free`、`stream`。末尾加字段时，主版本仍可以是 1，但宿主和所有插件必须一起重新构建。插件用 `size < size_of::<HostFns>()` 拒绝更旧的宿主。

`pixo_plugin_call` 在插件子进程的工作线程里执行。宿主在进入插件前放开已加载插件的锁，所以这次调用里可以用 `plugin:call` 调另一个插件。不要在持有自己的状态锁时再调回自己。长时间工作放到插件自己的运行时；从阻塞线程 `block_on`，不要在那个运行时内部再 `block_on`。

数据目录由 `data_dir` 给出，两次调用：先用空缓冲问长度，再写入。路径已经是 `应用数据目录/plugin-data/<id>`。插件不要再拼一次自己的 id。没有 `path:appdata` 时这个调用失败。

首次请求数据路径时，宿主会将现有八个官方工具的旧目录按需迁入 `plugin-data`。SSH、Docker 和共享目录 `hosts` 一起迁移。新旧目录同时存在时请备份两份数据，关闭应用，核对内容后再手动整理。自定义开发插件的旧目录不会自动移动，需在关闭应用后迁至新路径。宿主保留 `clipboard`、`screenshot`、`plugins`、`plugin-data`、`hosts`、`updates` 和 `logs`。

`emit(local, json)` 只接受清单里声明过的 `local`。宿主把它变成 `<id>://<local>`。

`stream(id, kind, bytes)` 把数据写回界面打开的通道。`id` 为 0 时插件侧应直接返回。`kind` 为 0 是原始字节，为 1 是一条 JSON 文本。最后一个发送端释放时，传入 2 和空字节关闭自己拥有的通道。发送失败后宿主会丢掉这条通道。

`op(name, json)` 调用宿主操作。返回码 0 时，输出是 JSON，用函数表里的 `free` 释放。对话框在这条调用里同步打开，可以阻塞。

### 对话框和链接

`dialog:allow-open` 的载荷：

| 字段 | 结果 |
|---|---|
| `title` | 可选，最多 80 个字符。 |
| `directory: true` | 选一个目录，返回 `{ "path" }`。 |
| `multiple: true` 且不是目录 | 多选文件，返回 `{ "paths": [] }`。 |
| `save: true` 加 `fileName` | 保存对话框。文件名非空、最多 80 个字符、不含斜杠。过滤器用该插件清单里的 `fileTypes`；没写时用 JSON。返回 `{ "path" }`。 |
| 都没有 | 选一个文件，返回 `{ "path" }`。有 `fileTypes` 时按这些后缀过滤。 |

取消时 `path` 为 `null`，多选为 `paths: []`。

拖进窗口的文件由宿主发 `window://drag` 和 `window://dropped`。令牌是 32 位十六进制。插件用 `dialog:take-grant` 领取 `{ "token" }`，得到 `{ "paths" }`；用 `dialog:release-grant` 释放。本机对话框发出的令牌可以由插件自己保存，领取时先查本地，再问宿主。

`opener:allow-open-url` 的载荷是 `{ "url" }`。`opener:allow-reveal-item-in-dir` 的载荷是 `{ "path" }`，路径必须落在自己的数据目录里。

## 开发与热加载

使用 `pnpm tauri dev`。主程序启动后扫描本地插件并分别构建。每个插件在同一时刻只构建一次。修改 `ui/`、`shims/` 或 Vite 配置只重建界面。修改原生代码、清单或插件目录内本地 Cargo path 依赖时也会重建原生库。命令行批量构建和发布仍严格检查错误。

开发插件需要导出 `pixo_plugin_stop`。启动新实例时旧实例可能还在执行调用。不要依赖进程全局的单实例状态。停止函数必须取消任务、等待所有原生工作线程退出，并在返回前停止使用宿主指针。宿主只能等待经宿主调用的函数返回，无法替插件停止私有线程。

宿主先检查候选界面的模块导入、注册结果和可选的 `activate`。检查失败或超过 30 秒未确认时保留当前版本。原生入口启动成功后才切换版本并通知界面。每次切换都会重新挂载插件页面，请自行保存需要保留的编辑状态。页面渲染、提交后的外部副作用以及进程级崩溃不在回滚范围内。

清单中的 `contributes.commands` 和 `contributes.events` 决定可用能力。默认识别已声明的 `<id>.status`、`<id>.set_enabled` 和 `<id>.enabled`。可在顶层 `capabilities` 中将 `status` 或 `toggle` 设为 false，也可填写已声明的完整命令名。未声明状态或开关命令时宿主不会尝试调用它们。搜索和托盘继续由各自的贡献点控制。

## 界面

`ui/register.tsx` 导出 `register(host)`。宿主用 blob 地址动态 `import()`，所以包里不能再带一份 React、Ant Design 或 i18next。这些由主程序放在 `globalThis.__PIXO_EXTERNALS__`，插件的 `shims/` 再导出它们。

插件从 `@pixo/plugin-sdk` 导入页面组件、工具和 `PluginUiHost` 类型。插件的 Vite 配置将此名称映射到 `path.resolve(pluginRoot, "../../plugin-sdk/runtime.ts")`。类型和测试入口是 `plugin-sdk/index.ts`。不要直接引用主程序的私有目录。

```tsx
import { Page, type PluginUiHost } from "@pixo/plugin-sdk";

export function register(host: PluginUiHost) {
  return {
    Page: () => <Page title={host.t("zdx.label.example.title")}><div /></Page>,
    activate() {
      host.onCommit(() => {
        const timer = window.setInterval(() => {}, 60000);
        host.onDispose(() => window.clearInterval(timer));
      });
    },
  };
}
```

`register` 和 `activate` 可能在旧版本仍然运行时执行。将需要新原生库的调用、定时任务和其他有副作用的操作放在 `host.onCommit`。用 `host.addStyle(css)` 注入样式，宿主会在清理时移除。通过 `host.listen` 建立的订阅会自动释放。其他资源用 `host.onDispose` 登记。返回对象也可提供 `deactivate` 和 `dispose`，宿主按登记的逆序清理。每个异步清理回调最多等待 2 秒，超时后继续清理其他资源。界面源码读取、导入、注册和激活合计限时 15 秒，超时的候选版本不会提交。

`host` 还提供以下接口

- `call(command, payload, timeoutMs?)`，转到 `plugin_call`。默认等待 300 秒，可指定 1 到 86400000 毫秒。超时返回 `timeout`，原生操作仍可能执行，先查询结果再决定是否重试。进程退出、队列已满、结果解析失败分别返回 `worker_exited`、`queue_full`、`execution_failed`。`command` 是清单里的 `<name>.<local>`。
- `startTask(command, payload, { cancel, progress?, timeoutMs? })` 返回界面内的任务编号 `id`、`result` Promise、`cancel()` 和可选的 `progress()`。传入的两个回调负责按插件自身的原生任务编号调用取消和进度命令。超时或界面释放时宿主会请求取消，最终状态由插件确认。并发取消共用同一请求。
- `listen(event, handler)`。`event` 可以只写 `local`，宿主补成 `<id>://<local>`。也可以直接传 `<id>://<local>`，宿主保留这个名字，避免后加载的插件把订阅改到自己的前缀上。
- `t`、`navigate`、`i18n.addResourceBundle`。
- 主程序公开的页面骨架：`Page`、`ToolState`、`StatusDot`、`SettingGroup`、`SettingRow`。

`register` 应先合并文案，再返回界面贡献。至少要有一项，否则这个插件的界面算加载失败：

| 返回值 | 出现的位置 |
|---|---|
| `Page` | `/<id>` 的页面。 |
| `place` | 数据设置里的存放位置。 |
| `export` | 数据设置里的导出。 |
| `session` | 数据设置里的会话。 |
| `capability` | 通用设置里「当前会话」中，剪贴板和截图之后。参数是 `{ desktop }`。 |
| `activity` | 可以是同步或异步函数 `(profile, t) => string`。 |

`place`、`export` 接收 `{ profile, onNotice, onError }`。

面向用户的文案走 i18n。key 以 `zdx.` 开头，并按用途分成 `zdx.text.*`、`zdx.label.*`、`zdx.placeholder.*`。默认语言是简体中文，回退是英文。两种语言都要有。用 `host.i18n.addResourceBundle` 做深合并、覆盖。用户输入、文件内容和品牌名不翻译。原生库返回给界面的错误使用稳定的 `code` 和 `params`，由前端翻译，不直接展示内部错误。

界面优先用 UnoCSS 原子类，不动态拼接类名。插件组件显式导入。不要把主程序的内部模块直接编进插件包。

终端或进度需要持续输出时，界面打开宿主通道，把得到的数字 id 传给插件命令：

- `plugin_open_stream`：原始字节，对应 `stream` 的 `kind` 0。
- `plugin_open_json`：JSON 对象，对应 `kind` 1。

打开通道时传 `{ id: 插件名, channel }`，用 `host.closeStream(通道编号)` 主动关闭。每个原生进程最多持有 256 个通道。宿主兼容只传 `channel` 的旧包，首次通过 `events`、`output`、`progress` 参数传递或发送数据时绑定。未使用的通道在一分钟后由定时清理回收，已绑定的空闲终端不会因静默超时关闭。卸载或重载原生进程会释放所属通道。

界面不要自己去解本该由 JSON 通道解析的对象。

## 托盘

菜单栏右键不在主程序里按工具名写菜单。宿主扫描已加载插件的 `menus.tray`，对每个命令发送：

```json
{ "kind": "menu", "language": "zh-CN", "labels": {} }
```

插件返回：

```json
{
  "title": "笔记",
  "enabled": true,
  "tooltip": "笔记 2",
  "items": [{ "id": "open", "title": "打开", "enabled": true }]
}
```

`enabled` 为 false、标题为空，或没有合格项时，这个子菜单不出现。标题和 tooltip 最多 80 个字符。项最多 12 个。项 id 匹配 `^[A-Za-z0-9_-]{1,64}$`。用户点某一项时，宿主用同一个命令发送 `{ "kind": "activate", "item": "<id>" }`。插件再调用 `app:show` 打开自己的页面。

有会话或数量时才返回 tooltip。0 不显示。顺序跟已安装记录里的 `order`。

## 插件之间

已经安装并加载的另一个插件，用 `plugin_call` 调用它清单里的命令，id 是它的 `name`。界面走宿主的 `plugin_call` 命令。原生库走 `op("plugin:call", { "id", "command", "payload" })`，正式安装的原生插件只保留 Docker 调用 SSH 的 `status`、`socket_op`、`hostkey_decide` 和 `answer`。开发工作区仍允许调试跨插件请求。对方没有安装、没有加载，或命令不在它的清单里时，调用失败。调用会暂时放开宿主的插件锁，所以一个插件可以在自己的命令里调用另一个插件。

不要在自己的原生库里链接对方的 crate，也不要让宿主保存对方的类型。需要告诉别人“这个主机还被我使用”时，提供 `<name>.dependents`。载荷是 `{ "hostId": <非负整数> }`，成功时返回名称字符串数组，例如 `["build"]`。没有占用时返回 `[]`。SSH 删除主机前会问这个查询；Docker 用它返回仍指向该主机的连接名。

## 打包

发布时每个系统架构打一个包，内容是：

- `plugin.json`
- 该系统的原生库
- `ui.js`

包是 gzip 压缩的 tar，条目放在根上，不要再套一层目录。单包不超过 80MB。摘要是这个包的 sha256。

文件名是 `<id>-<系统>-<架构>.tar.gz`。架构写为 `macos-arm64`、`macos-x64`、`linux-amd64`、`linux-arm64`、`windows-x64`、`windows-arm64`。新发布的包放在 `https://github.com/Denxuan/Pixo/releases/download/plugins/` 下。没被这次选中的插件继续用它原来的下载地址。

### 发布签名与更新

1. 在受保护的环境中创建 Ed25519 密钥对。将 PKCS#8 PEM 格式私钥存入 GitHub Actions Secret `PIXO_PLUGIN_SIGNING_KEY`，将原始 32 字节公钥的 64 位小写十六进制编码存入 Actions Variable `PIXO_PLUGIN_PUBLIC_KEY`。不要提交私钥。桌面构建只读公钥。本地构建要在编译时提供相同的公钥。
2. 首次启用签名时，在 Plugins 工作流中选择 `all`，确保全部包都来自本次构建，再发布内置公钥的主程序。已有版本的归档内容变化时要先提升插件版本。后续部分发布只复用能验证原签名的归档。更换密钥前必须规划旧包迁移，当前宿主只信任一个公钥。
3. 发布脚本使用 Ed25519 签署 UTF-8 编码的紧凑 JSON 数组 `["pixo/plugin/v1",name,version,target,sha256]`，写入对应平台下载项的 `signature` 字段。只配置一个密钥或公私钥不匹配会中止发布。两者都未配置时保留旧发布方式。未固定公钥的宿主只接受既有八个可信 ID 的未签名包，安装确认会显示未签名提示。
4. 固定公钥后，新增安装和更新要求有效签名。历史未签名的兼容模式安装记录保留，首次升级后记录签名。未签名记录和本地归档的校验只提供一致性检查，不能证明发布者身份。宿主会检查实际清单、界面脚本、原生库和 Worker 私有副本。不要直接改动安装目录中的文件。
5. 用户确认的版本、摘要、权限、程序列表和签名状态必须与安装时的目录一致，发生变化时刷新并重新确认。界面会突出新增权限和外部程序。

`plugins.json` 是安装前的目录。它只带安装前要展示和校验的字段：名称、说明、版本、`engines`、系统、`order`、权限、`process`，以及每个架构的 `url`、`sha256` 和可选的 `signature`。目录在标签 `plugins` 的预发布上。在 Actions 里手动运行插件发布，可以选一个插件或全部。没被选中的插件保持上次的包和版本。还没有这个预发布时，上次的目录取自最近一次正式版里的 `plugins.json`。要让已安装的人看到更新，先把 `version` 升高为更大的 `x.y.z`。没有原生库的目录不会进入目录。

主程序安装包和它的校验文件仍然单独发布。插件包不要打进应用资源。

GitHub 会把发布文件转到 `release-assets.githubusercontent.com` 或 `objects.githubusercontent.com`。宿主允许这个跳转。目录和包的起始地址仍然必须是上面的 GitHub 下载前缀。

## 设计一个新插件

1. 选 id，确认它还没有被占用，并选定 `order`、`common` 或 `more`、侧栏图标名和分类。
2. 列出它要保存的数据。数据库放在 `data_dir()` 下面，不要放进插件安装目录。移除默认只删除安装目录，重装时会复用保存的数据。
3. 列出权限和 `process`。现有四项权限不够时，先给宿主加通用操作。
4. 列出命令、事件和托盘项。命令用小写加下划线，例如 `notes.set_enabled`。
5. 定工具开关。关闭只停用入口，不删数据。
6. 在 `plugins/<id>/` 放下清单、原生库和界面。界面文案两种语言一起写。
7. 本地用 `pnpm build:plugins` 和 `cargo test --manifest-path plugins/<id>/Cargo.toml --lib` 验证。
8. 在 Actions 里手动发布这个插件。主程序源码不增加这个 id，也不要为它打 `v*` 标签。

用户打开插件页就能看到。安装时下载当前架构的那一个包，校验通过后不重启即可使用。目录取不到时，已安装的仍可使用，未安装的行不出现。

## 发布前验收

应用和插件发布流程都要等 macOS、Windows、Linux 三个平台的插件验收通过才会发布。普通推送和拉取请求运行 8 轮压力测试，发布流程和手动勾选 `stress` 的工作流运行 100 轮。每轮检查进程退出、运行目录清理、Stream 释放、线程数、句柄数和内存变化。在 macOS 上还会检查加载的镜像数和原生堆。

本地可以用以下命令复现主要检查。原生插件测试脚本根据清单选择当前平台支持的插件。SDK 下载及外部程序测试仍需单独准备环境。

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib plugin_host
node scripts/test-native-plugins.mjs
pnpm build:plugins
pnpm test
pnpm test:hot-reload
```

Linux 还需安装 bubblewrap，并在允许用户命名空间的环境中运行 `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib restricted_linux_worker -- --ignored`。该检查会实际启动受限进程，验证只读挂载、环境变量隔离和网络命名空间。

单个 Worker 最多有 128 个正在处理或排队的宿主回调，回调请求体合计最多 160 MiB。超过上限时宿主拒绝新回调。如果连拒绝响应也无法入队，宿主会断开该 Worker。插件应检查回调返回值，避免无间隔重试。
