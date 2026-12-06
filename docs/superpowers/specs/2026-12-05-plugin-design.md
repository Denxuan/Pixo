# 插件

> 状态：已被 [安装后才加载](./2026-12-05-plugin-install-design.md) 取代　｜　适用版本：Pixo 0.1.x

## 意图

Docker 和 Homebrew 现在各写在宿主的固定位置里：Rust 在 `src-tauri/src/docker` 和 `src-tauri/src/brew`，页面在 `src/pages`，路由、侧栏、首次打开、启动器、托盘和数据页各自点名这两个工具。再加一个工具就要改这一串文件，而且没有一份清单说明一个工具要接哪些口。

插件是仓库里的源码目录。一个工具一个目录，放在仓库根上的 `plugins/`。Docker 和 Homebrew 先搬进去，用来把这份规范走通。之后新工具按同一份清单接入。

这是给 Pixo 自己的可选工具用的，不是给别人往安装目录里丢包。

## 目标

- 仓库根目录有 `plugins/`。一个插件一个子目录，目录名等于插件 id。
- Docker、Homebrew 的现有行为、文案、命令名、事件名、数据库路径和默认关闭都保持不变。
- 宿主只在两处登记插件：`src/plugins/registry.ts` 和 `src-tauri/src/plugins.rs`。路由、侧栏、首页、首次打开、启动器、开关确认、托盘和数据页从登记结果生成，不再按工具名写分支。
- 再加一个插件时，新建目录，并在上述两处各加一处登记。有测试核对 `plugins/*/plugin.json` 的 id 都出现在这两处。
- 剪贴板、截图、SSH 仍是宿主的一部分。这次不搬。
- Docker 和 Homebrew 的前端整份离开 `src/`。页面、组件、接口封装、类型、纯函数、文案、测试，以及启动器结果、数据页上属于它们的那几段界面，都放在各自的 `plugins/<id>/ui`。搬完后，`src/` 里除了登记表，不再出现这两个工具的功能代码。

## 非目标

- 不从磁盘、网络或应用数据目录加载插件。不签名、不市场、不热更新。
- 不把插件做成独立 Cargo crate，也不把 SSH 拨号拆出去。
- 不搬剪贴板、截图、SSH。
- 不改用户看得见的界面流程，不加新的系统权限。
- 不为插件另做一套权限申请界面。
- 不改导出文件的格式。连接导出仍是 `pixo-endpoints.json`，`kind` 仍是 `endpoints`。Homebrew 的软件清单仍然不导出。
- 不把 Tauri 官方的 `tauri-plugin-*` 依赖算进这套目录。那些仍由宿主的 `Cargo.toml` 声明。

## 会让这个功能失败的做法

- 做运行时加载。产品定义排除插件加载。剪贴板、截图、SSH 和 Docker 里的数据留在本机，不能因为多一个目录就被外部代码读走。
- 为了「边界干净」把 Docker 和 SSH 拆成互相依赖的 crate。Docker 直接调用 SSH 的拨号、主机和密钥；删除 SSH 主机时又要问 Docker 这条主机还被哪些连接用着。拆 crate 会先改 SSH。
- 每个新插件都去改 `AppShell`、`FirstRun`、`Launcher`、`tray.rs` 和 `system_settings.rs`。规范如果挡不住这些改动，目录只是把文件搬了个地方。
- 用前端平台判断代替清单里的 `platforms`。Homebrew 只在 macOS 上存在，这一点已经由 `system_host_os` 决定。
- 搬迁时改命令名、事件名、数据库相对路径或翻译 key。已经装过的应用会丢开关、丢连接，或者界面突然没有文案。
- 插件之间互相引用内部文件。Docker 需要 SSH 时，只使用宿主已经公开给界面的 SSH 接口。
- 只把 Rust 搬进 `plugins/`，前端仍留在 `src/pages`、`src/components`、`src/api`、`src/types`、`src/utils`。或者页面搬了，启动器、数据页、设置跳转里还留着这两个工具的导入、图标分支和按钮。

## 约束

- 桌面应用仍是 Tauri 2、React、TypeScript、Rust。不为插件加新的运行时依赖。
- 系统能力留在 Rust。插件命令仍由 Tauri 调用，前端不直接起进程。
- 文案仍走 i18next。key 仍以 `zdx.` 开头，简体中文和英文一起维护。Rust 仍只返回稳定错误标识。
- 工具默认关闭，可以整项关闭。关闭后侧栏上它显示为关闭，启动器结果、托盘项和快捷键入口一起退出。平台不匹配时，这个工具不出现。
- 数据仍在应用数据目录。Docker 连接库仍是 `docker/endpoints.db`。Homebrew 只保存自己的开关，仍是 `brew/settings.db`。
- 权限按工具最小化。这两个插件的 `permissions` 都是空数组。
- Linux 的 `cargo check --manifest-path src-tauri/Cargo.toml` 必须能过。Homebrew 的 Rust 继续只用 `#[cfg(target_os = "macos")]` 编进二进制。

## 方案

考虑过三种做法。

1. 运行时加载。应用启动时扫描一个目录，载入脚本或动态库。和「不把插件加载放进这个产品」冲突，也和「数据留在本机」冲突。
2. 每个插件一个 Cargo crate，用 Tauri 插件接口注册。命令边界清楚。Docker 和 SSH 拨号缠在同一个 crate 里，这次就要先搬拨号、主机模型、密钥和 known hosts。迁移变成 SSH 重构。
3. 源码目录加显式登记。Rust 仍编进现有的 `pixo_lib`，用 `#[path]` 指向 `plugins/<id>/src/mod.rs`。每个插件在自己的模块里用 `tauri::plugin::Builder` 登记命令和初始化。前端用类型固定的登记对象渲染各个入口。新增插件不新增依赖。

采用第 3 种。crate 拆分留到 SSH 拨号真的有独立边界之后，不作为这次的结构。

## 目录

```
plugins/
  brew/
    plugin.json
    src/                      # 现在的 src-tauri/src/brew
    ui/
      plugin.tsx
      api.ts
      types.ts
      pages/Brew.tsx
      list.ts
      tree.ts
      message.ts
      launcher.tsx              # 启动器动作、搜索结果和图标
      lang/zh-CN.json
      lang/en.json
    tests/
  docker/
    plugin.json
    src/                      # 现在的 src-tauri/src/docker
    ui/
      plugin.tsx
      api.ts
      types.ts
      pages/Docker.tsx
      pages/DockerSettings.tsx
      components/             # 现在的 src/components/docker
      message.ts
      pull.ts
      launcher.tsx              # 启动器动作、搜索结果和图标
      DataSection.tsx           # 数据页上的库路径和导入导出
      lang/zh-CN.json
      lang/en.json
    tests/
```

目录名、`plugin.json` 的 `id`、前端登记对象的 `id` 三者相同。Homebrew 的 id 是 `brew`，因为路由、命令和模块已经叫这个名字。界面上的产品名仍是 Homebrew。

`plugin.json`：

```json
{
  "id": "docker",
  "platforms": ["macos", "windows", "linux"],
  "route": "/docker",
  "navGroup": "more",
  "order": 20,
  "defaultEnabled": false,
  "uses": ["ssh"],
  "permissions": [],
  "dataKind": "endpoints",
  "tray": true,
  "launcher": true
}
```

```json
{
  "id": "brew",
  "platforms": ["macos"],
  "route": "/brew",
  "navGroup": "more",
  "order": 30,
  "defaultEnabled": false,
  "uses": [],
  "permissions": [],
  "dataKind": null,
  "tray": true,
  "launcher": true
}
```

`route` 必须是 `/` 加上 id。`order` 决定侧栏「更多」、首页回落和托盘里插件块的顺序。Docker 在前，Homebrew 在后，和现在一致。`uses` 只作说明：Docker 使用宿主的 SSH，Homebrew 不依赖别的工具。它不产生运行时权限。

TypeScript 路径增加 `"@plugins/*": ["./plugins/*"]`。Vite 已经按 `tsconfig` 解析路径。插件文件随登记表被打进应用，自动导入能扫到其中的 React 和 Ant Design 用法。插件自己的组件仍然显式导入。

## 前端登记

`src/plugins/registry.ts` 导入每个插件并导出 `plugins`。宿主组件只读这个数组。

每个插件从 `ui/plugin.tsx` 导出一个对象，字段如下。

| 字段 | 作用 |
|---|---|
| `id` | 与目录、`plugin.json` 相同 |
| `platforms` | `macos`、`windows`、`linux` 的子集 |
| `route` | 页面路径 |
| `nav` | `group` 为 `daily` 或 `more`，加 `order`、文案 key、图标 |
| `Page` | 工具页 |
| `status` | 返回 `{ enabled: boolean }` |
| `setEnabled` | 打开或关闭 |
| `enabledEvent` | 例如 `docker://enabled`、`brew://enabled` |
| `toggle` | 开关确认框的标题、正文和按钮 key |
| `homeOrder` | 与 `order` 用同一个数 |
| `firstRun` | `group`、标题 key、说明 key |
| `launcherCommands` | 启动器里的动作。条件由插件自己判断 |
| `search` | 已开启时，按输入返回最多 6 条可启动对象。每条自己带图标 |
| `messages` | `{ "zh-CN": ..., en: ... }`，只含这个插件的 key |
| `trayLabels` | 把托盘要用的译文交给现有的托盘文案推送 |
| `DataSection` | 可省略。Docker 提供数据页上的库路径、活动提示和导入导出 |

图标在插件文件里写成组件，例如现有的 Docker 图标和咖啡杯图标。不要用字符串拼图标名字。侧栏图标来自 `nav`。启动器里每一条结果的图标由插件的 `search` 或 `launcherCommands` 附在结果上。宿主的 `Launcher` 不再按 `docker`、`brew` 分支选图标。

### 前端放哪，宿主还留什么

插件前端是同一份 Vite 应用里的源码，不是另一个网页工程，也不是运行时再加载的脚本。分离指的是文件和职责：这个工具的界面代码只出现在 `plugins/<id>/ui`。

搬迁之后，下面这些路径不再存在：

- `src/pages/Docker.tsx`、`src/pages/DockerSettings.tsx`、`src/pages/Brew.tsx`
- `src/components/docker/`
- `src/api/docker.ts`、`src/api/brew.ts`
- `src/types/docker.ts`、`src/types/brew.ts`
- `src/utils/dockerMessage.ts`、`src/utils/dockerPull.ts`、`src/utils/brewList.ts`、`src/utils/brewTree.ts`、`src/utils/brewMessage.ts`

`src/**` 里只有 `src/plugins/registry.ts` 可以导入插件实现。其余宿主文件只导入登记表，不导入 `@plugins/docker/ui/...` 或 `@plugins/brew/ui/...`。

插件的 `ui` 可以导入宿主的共用界面：`Page`、`SettingGroup`、`ToolState`、`NoticeBar`、`desktop`、`theme`、`useHostOs`、设置 store，以及 `confirmToolChange`。`confirmToolChange` 接收插件传来的 `toggle` 文案，自己不再保存 Docker 或 Homebrew 的文案。插件的 `ui` 不导入 `@/pages`、`@/layout`、`@/components/Launcher`、`@/api/docker`、`@/api/brew`。

Docker 的页面继续使用宿主已经对界面公开的 SSH：`sshHosts`、`sshStatus`、主机类型、`HostSplit`、`HostForm`、`SessionPrompt`，以及终端外观和 `sshMessage`。这是现有的「用一台已保存的主机会连过去」的做法。Homebrew 不导入 SSH。

启动器里现在写在 `Launcher.tsx` 中的连接搜索、`brewHit`、`brew.open`，以及按工具选择 Docker 图标和咖啡杯图标的分支，搬进各自的 `ui/launcher.tsx`。`Launcher` 的参数里不再有 `dockerOn` 和 `brewOn`。它接收已经按平台过滤的插件和各自的开关，调用插件自己的 `search` 和 `launcherCommands`。

数据页里现在写在 `DataSettings.tsx` 中的 Docker 库路径、连接数活动提示、导出和导入连接，搬进 `plugins/docker/ui/DataSection.tsx`。`DataSettings` 在 SSH 主机那一段之后渲染有 `DataSection` 的插件。`src/api/system.ts` 不再声明 `dockerDb` 和 `dockerLinks`。资料结构里用一组通用项 `{ id, dbPath, linkCount }`，Docker 插件读取 `id` 为 `docker` 的那一项。按钮仍调用现有的导出和导入，文件名和 `kind` 仍是 `endpoints`。

`SystemSettings.tsx` 里写死的 `/settings/docker` 和 `/settings/brew` 改成按登记表生成：路径是 `/settings/` 加上插件 id 时，打开该插件页面并带上现在的设置状态。剪贴板、截图、SSH 的三条仍留在宿主。

这两个工具没有单独的 CSS 文件，样式是组件上的 UnoCSS 类，跟着组件走。`src/types/auto-imports.d.ts` 仍由构建生成，不手工拆。

插件不导入另一个插件的 `ui` 内部文件。语言合并在 `src/lang/index.ts` 里对 `plugins` 的 `messages` 做一次，不在每个插件里再改一行。因此前端新增插件只改 `registry.ts`。

key 从现在的 `src/lang/zh-CN.json` 和 `src/lang/en.json` 剪到插件目录。只被该工具使用的 key 都搬走，包括导航、启动器、托盘和数据页上属于它的 key。key 字符串不改。剪完后宿主语言文件里不再留这些 key。两种语言一起剪。

## 宿主界面怎么用登记表

这些地方今天按名字分支，改成读登记表里、且当前系统属于 `platforms` 的插件。

- 侧栏「更多」在 SSH 之后按 `order` 插入插件。工具关闭时仍显示，标签用现在的「已关闭」文案。平台不匹配则不插入。Homebrew 因此仍只在 macOS 出现。
- 路由按 `route` 挂 `Page`。系统不匹配时访问该路径，回到首页，和现在直接打开 `/brew` 一样。工具关闭时仍进入页面，以便打开开关。
- 首页回落顺序不变：剪贴板、截图、SSH，然后按 `homeOrder` 看已开启的插件。都没有时仍进剪贴板。
- 托盘或命令行要打开主窗口时，路径等于某个插件的 `route`，或等于 `/settings/` 加上 id，就进该插件页面。设置路径仍像现在一样带上打开设置的状态。
- 首次打开的「更多」在 SSH 之后列出插件。勾选后调用该插件的 `setEnabled(true)`。`permissions` 为空就跳过权限步骤。剪贴板和截图仍走现在的权限步骤。
- 启动器在内置动作之外追加各插件的 `launcherCommands`。对象搜索在插件已开启时调用 `search`。返回对象仍带 `usedAt` 和 `mark`，并走现有排序。剪贴板记录在时间相同时仍靠前。Docker 的 `mark` 仍是 `docker`，Homebrew 仍是 `brew`。各自最多 6 条。图标由结果自己带上。
- 数据页中，剪贴板、截图和 SSH 的行留在宿主。有 `DataSection` 的插件渲染自己的那一段，内容与现在的 Docker 库路径和导入导出相同。

`src/commands/registry.ts` 里的 `brew.open` 挪进 Homebrew 插件的 `launcherCommands`。`CommandContext` 不再为单个插件加布尔字段。`src/utils/toolEntry.ts` 的首页判断改为接收内置工具开关和插件开关。现有的 `tests/toolEntry.test.ts` 和 `tests/commands.test.ts` 跟着改预期，不改产品顺序。

## Rust

`src-tauri/src/plugins.rs` 是唯一声明插件模块的文件：

```rust
#[path = "../../plugins/docker/src/mod.rs"]
pub mod docker;

#[cfg(target_os = "macos")]
#[path = "../../plugins/brew/src/mod.rs"]
pub mod brew;

pub fn attach<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    let builder = builder.plugin(docker::init());
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(brew::init());
    builder
}
```

`#[path]` 指向的 `mod.rs` 里，子模块 `mod commands;` 仍相对于该文件所在目录解析。现在的 `docker/`、`brew/` 文件可以整目录搬过去，内部 `mod` 声明不用改成 crate 路径。

模块路径是 `crate::plugins::docker` 和 `crate::plugins::brew`。插件内部继续使用 `crate::ssh` 等宿主模块。宿主里现在写 `crate::docker` 或 `crate::brew` 的地方改成 `crate::plugins::...`。已知的调用在托盘、数据导入导出，以及 SSH 删除主机前查询 `endpoint_names_for_host`。

每个插件提供 `init()`，返回 Tauri 插件，只负责 `setup` 和状态。命令仍登记在 `src-tauri/src/plugins.rs` 的应用级 `tauri::generate_handler!` 里，从 `lib.rs` 删掉原来的宏。不放进插件自己的 `invoke_handler`：Tauri 会把插件命令收成 `plugin:<id>|<command>`，现有前端调用的是 `docker_status` 这种应用级名字，权限表也没有按插件命令放行。命令函数名不改，前端 `invoke` 字符串也不改。

初始化从 `lib.rs` 的 `setup` 挪进插件的 `setup`。插件 `setup` 只建立自己的状态。Docker 在真正连接时才读取 SSH 状态，这一点保持，不在 `setup` 里要求 SSH 已经放进应用。Homebrew 在 macOS 上的 `warm` 放进它自己的 `setup`。`lib.rs` 在创建 builder 后调用 `plugins::attach`。

非 macOS 不编译 Homebrew 模块，也不注册它的命令。和现在一样，Windows 和 Linux 的二进制里没有 `brew_*`。

### 托盘

把 `tray.rs` 里 Docker 和 Homebrew 的菜单块、数量和点击行为搬进各自插件。菜单项 id 不改。插件对宿主露出一个函数，返回这块菜单；没有启用或不该出现时返回空。

宿主在 SSH 主机项之后、剪贴板项之前，按 `order` 放入这些块。现在的顺序是截图、SSH、Docker、Homebrew，然后才是剪贴板。提示文字的片段顺序保持：剪贴板状态、正在录屏、SSH 会话数、Docker 连接数、Homebrew 可更新数量。数量为 0 的片段仍不出现。

托盘文案仍由前端翻译后推给 Rust。推送体里，宿主字段留下剪贴板、截图、SSH 和公共项。插件字段放进按 id 索引的一组，由该插件的 `trayLabels` 提供。Rust 按 id 把这一组交给对应插件。只有一处调用方，在 `src/lang/index.ts`。

### 数据导入导出

`system_export_bundle` 和 `system_import_bundle` 仍接受 `hosts` 与 `endpoints`。`hosts` 留在 SSH。`endpoints` 转给 Docker 插件现在的导出和导入函数。文件内容和跳过规则不改。

`system_data_profile` 里剪贴板、截图、SSH 的字段保留。Docker 的库路径和连接数改由插件填进通用的 `tools` 数组，不再单独写死 `dockerDb` 和 `dockerLinks`。界面由 Docker 的 `DataSection` 读取 `id` 为 `docker` 的那一项。这是应用内部的返回结构，没有外部调用方。字段含义和现在展示的路径、数量相同。

## 搬哪些文件

Docker 前端整份进入 `plugins/docker/ui`：`src/pages/Docker.tsx`、`src/pages/DockerSettings.tsx`、`src/components/docker/`、`src/api/docker.ts`、`src/types/docker.ts`、`src/utils/dockerMessage.ts`、`src/utils/dockerPull.ts`，以及 `tests/dockerPull.test.ts`。`Launcher.tsx` 里的连接搜索和 Docker 图标、`DataSettings.tsx` 里的库路径与导入导出，也收进这个 `ui`，不在宿主里留一份副本。

Homebrew 前端整份进入 `plugins/brew/ui`：`src/pages/Brew.tsx`、`src/api/brew.ts`、`src/types/brew.ts`、`src/utils/brewList.ts`、`src/utils/brewTree.ts`、`src/utils/brewMessage.ts`，以及 `tests/brewList.test.ts`、`tests/brewTree.test.ts`。`Launcher.tsx` 里的 `brewHit`、`brew.open` 和咖啡杯图标同样收进这个 `ui`。

Rust：`src-tauri/src/docker/`、`src-tauri/src/brew/` 整目录进入对应插件的 `src/`。模块内部的测试跟着走。

搬完后删掉原来的空目录。Vitest 的 `include` 增加 `plugins/**/*.test.ts`。测试仍测原来的纯函数，只改导入路径。

要改行为的宿主文件只有这些：`src-tauri/src/lib.rs`、新建的 `src-tauri/src/plugins.rs`、`src-tauri/src/tray.rs`、`src-tauri/src/system_settings.rs`、`src-tauri/src/ssh/session.rs`、`src/router/index.tsx`、`src/layout/AppShell.tsx`、`src/components/FirstRun.tsx`、`src/components/Launcher.tsx`、`src/pages/DataSettings.tsx`、`src/commands/registry.ts`、`src/utils/toolEntry.ts`、`src/utils/toolToggle.ts`、`src/lang/index.ts`、两份语言 JSON、`tsconfig.json`，以及上面点名的测试。

## 再加一个插件

1. 建 `plugins/<id>/`，写入 `plugin.json`、`src/mod.rs` 和 `ui/plugin.tsx`。
2. 在 `src/plugins/registry.ts` 导入该对象。
3. 在 `src-tauri/src/plugins.rs` 加上 `#[path]` 模块，并在 `attach` 里调用 `init()`。只在部分系统存在时，两处都加上对应的 `#[cfg]`。
4. 需要托盘、启动器或数据页时，实现对应函数，并在 `plugin.json` 里把 `tray`、`launcher`、`dataKind` 标成与代码一致。
5. 文案放进插件自己的两份语言文件，key 以 `zdx.` 开头。
6. 跑 `pnpm build` 和 `cargo check --manifest-path src-tauri/Cargo.toml`。

默认关闭。不申请剪贴板和截图之外的权限。不在 `setup` 里依赖另一个工具的状态。不导入其他插件的内部文件。

`tests/plugins.test.ts` 读取每个 `plugins/*/plugin.json`，确认其中的 `id` 能在 `src/plugins/registry.ts` 和 `src-tauri/src/plugins.rs` 的源码里找到，并确认 `route` 等于 `/` 加 `id`。测试不导入 React 页面。漏登记时这个测试失败。

## 产品定义

实现时把 `docs/product.md` 里「不把云同步、账号和插件加载放进这个产品」改成：

> 不把云同步、账号和运行时插件加载放进这个产品。可选工具以源码目录放在仓库的 `plugins/` 下，随应用一起编译。

`AGENTS.md` 里「不要预设第三方插件加载机制已经存在」保留。同段加上一句：仓库内的可选工具放在根目录 `plugins/`，一个目录一个工具，由 `src/plugins/registry.ts` 和 `src-tauri/src/plugins.rs` 登记。

## 验收

- macOS 上 Docker 和 Homebrew 的开关、页面、启动器、托盘和首次打开与搬迁前一致。非 macOS 上看不到 Homebrew，直接访问 `/brew` 回到首页。
- 已有的 `docker/endpoints.db` 和 `brew/settings.db` 仍被打开，不另建库、不迁移数据。
- 导出的连接文件仍能被导入。Homebrew 清单仍不在导出里。
- `pnpm build`、`cargo check --manifest-path src-tauri/Cargo.toml`，以及现有的前端测试通过。
- 登记测试在删掉一处登记时失败。
- `src/pages`、`src/components`、`src/api`、`src/types`、`src/utils` 里不再有 Docker 或 Homebrew 的功能文件。除 `src/plugins/registry.ts` 外，`src/` 不导入这两个插件的 `ui` 内部路径。`Launcher.tsx`、`DataSettings.tsx`、`SystemSettings.tsx`、`FirstRun.tsx`、`AppShell.tsx` 里不再写死这两个工具的页面、图标分支或导入导出按钮。

## 留给实现时决定的

- `init()` 和托盘函数在插件 `mod.rs` 里的具体签名，只要宿主只通过 `plugins.rs` 调用，并且命令名不变。
- 托盘推送体里插件文案用的 serde 字段名，只要按插件 id 取值，并且现有菜单文字不变。
- 语言 JSON 按顶层对象合并还是按叶节点合并。插件文件只含自己的 key，两种合并对这次搬迁结果相同。实现选一种，并在合并处写明。

这些选择不改变目录、登记方式和用户可见行为。
