# macOS 系统材质

> 状态：已实现　｜　适用版本：Pixo 0.1.6 起
>
> 把主窗口、剪贴板浮层和共用控件改成贴近 macOS 系统材质的外观。控件继续用 Ant Design。不引入 WebGL 玻璃组件库。

## 意图

Pixo 是留在本机的桌面工具箱。现在的界面是暖纸色插画风：不透明窗口、描边侧栏、网页式页头。目标是让主窗口和剪贴板浮层看起来像系统工具：侧栏用系统材质，内容区保持实底，设置和列表按系统工具的密度和分组来排。

用户已经选定第二条路：系统材质加现有控件。强调色和侧栏图标由这份文档直接定下来，见下文。

## 目标

- 主窗口在 macOS 上使用系统材质。侧栏透出桌面，内容区不透明。
- macOS 26 及以上优先 `LiquidGlassRegular`，更早的系统回退到 `Sidebar`。剪贴板浮层优先同一套 Liquid Glass，回退到 `HudWindow`。
- Windows 11 主窗口使用 Mica。Windows 10 和 Linux 使用同一套布局和实色，不假装有系统模糊。
- 标题、侧栏、设置分组、列表选中态、分隔线和字体改成系统工具的样子。
- 浅色、深色、跟随系统继续可用。`prefers-reduced-transparency: reduce` 时全部改回实底。
- 插件继续通过宿主主题和 `inkFrameStyle` 取外观。已发布插件不需要为这次改外观重新发版才能打开。

## 非目标

- 不替换 Ant Design，不引入 Tailwind、Liquid Glass UI 或新的组件库。
- 不改截图框选叠层、贴图看图、录屏条、滚动截图 HUD、相机预览的功能布局。这些窗口继续以看清屏幕内容为先。
- 不改 SSH 终端自己的配色方案。
- 不把插画风留成可切换主题。
- 不在 Windows 或 Linux 上仿制红绿灯。
- 不改工具开关、快捷键、数据和权限行为。

## 反目标

- 内容区、终端、表格、JSON 和截图库做成透明，导致文字压在模糊桌面上。
- 为了材质去改插件 ABI，或要求用户重装插件。
- 在 Linux 上把窗口做成透明却没有模糊，露出桌面却读不清界面。

## 做法

考虑过三条路：

1. 只改颜色和圆角。窗口仍不透明，材质是假的。
2. 系统材质加现有控件。macOS 用原生效果，Windows 用 Mica，Linux 用实色回退。
3. 换成 WebGL 玻璃控件。和工具箱密度、表格、终端、插件加载方式不合。

采用第 2 条。

## 窗口

### 主窗口

`ensure_main_window` 创建主窗口时：

- 所有平台：窗口可继续用现有尺寸。
- macOS：`transparent(true)`，`title_bar_style(Overlay)`，`hidden_title(true)`，`decorations(true)`。红绿灯位置定为逻辑坐标 `(16, 18)`。创建后立刻 `set_effects`，效果列表为 `LiquidGlassRegular`、`Sidebar`，状态 `FollowsWindowActiveState`。页面背景透明，让材质露出来。
- Windows：`transparent(true)`，保留系统标题栏。创建后 `set_effects`，效果列表为 `Mica`。Mica 不可用时保持实色背景，不改成亚克力模糊。
- Linux：窗口保持不透明，保留系统标题栏，不调用窗口效果。

主窗口背景色：

- macOS 透明窗口：`Color(0, 0, 0, 0)`。
- Windows 在 Mica 生效时同样用透明背景；Mica 失败时用内容区实色。
- Linux 和减少透明度时：用内容区实色。浅色 `#F5F5F7`，深色 `#1C1C1E`。

`App.tsx` 里现在会把主窗口背景设成纸色。改完后按上面的规则设置，不再写 `#F3EEE6` / `#100E0C`。

启动闪屏 `index.html` 的底色改成同一套内容区实色。macOS 主窗口在脚本里给 `html` 加上 `data-platform="macos"` 之前，允许先用实色，避免透明窗口在首帧露出黑底或白底。主窗口脚本读到桌面环境后，再把主窗口的 `html`、`body`、`#root` 背景设成透明。

### 剪贴板浮层

浮层已经是无边框透明窗口。在现有 `build_panel` 上：

- macOS：`set_effects` 为 `LiquidGlassRegular`、`HudWindow`。
- Windows：能用 Mica 就用 Mica，否则保持现在的透明卡片。
- Linux：保持现在的透明边距加实色卡片，不调用窗口效果。

浮层外圈继续留透明边距。卡片本身：列表和搜索区用不低于 92% 的实色，保证记录文字可读。减少透明度时卡片完全不透明。

### 不改的窗口

截图叠层、贴图、录屏、相机、滚动 HUD 的窗口创建参数保持原样。

## 布局

### 主窗口结构

```
macOS
┌──────────────┬────────────────────────────────┐
│ ● ● ●        │  剪贴板              暂停  ⋯   │
│  Pixo        │                                │
│ 常用         │  搜索          筛选            │
│  剪贴板      │  记录列表                      │
│  截图        │                                │
│ 设置         │                                │
└──────────────┴────────────────────────────────┘

Windows / Linux
┌──────────────────────────────────────────────┐
│ 系统标题栏                                   │
├──────────────┬───────────────────────────────┤
│  Pixo        │  剪贴板              暂停  ⋯  │
│  ...         │  ...                          │
└──────────────┴───────────────────────────────┘
```

- 侧栏展开宽度保持 216。收起宽度：macOS 为 78，给红绿灯留空；其他平台保持 64。
- macOS 侧栏顶部留 52px 给红绿灯和拖动。这块区域带 `data-tauri-drag-region`。
- 侧栏顶部不再显示副标题。保留 16px 的 Pixo 图标和 “Pixo” 二字。收起时只留图标，macOS 上图标放在红绿灯下方。
- 侧栏改成 source list：行高 28，选中项用强调色底和白色或反色文字，悬停用浅填充。分组标题用 11px 次要文字。去掉侧栏和内容区之间的实线描边；macOS 上靠材质分界，其他平台用 1px 半透明分隔。
- 内容区顶部做成 52px 工具栏。左侧是当前页标题，右侧是该页原来放在页头的操作。工具栏空白处可拖动窗口。页面里原来的大标题和说明从内容流里拿掉，说明改到工具栏标题的 `title` 或次要一行，避免再出现网页后台式页头。
- 设置页左侧 188px 分类栏保留，选中态改成与侧栏相同的 source list，去掉左侧强调色竖条。
- SSH、Docker、API 的内部分栏、终端和表格结构不改，只换颜色、分隔和选中态。

### 页面和设置

- `Page` 在有主窗口壳时不再渲染大号 `Typography.Title`。标题改由壳上的工具栏显示。插件页通过现有 `Page` 宿主组件自动跟上，不改插件包。
- 没有主窗口壳的界面，例如浏览器预览，继续在 `Page` 里显示标题。
- `SettingGroup` 改成内凹分组：组标题在卡片外，卡片圆角 10，背景用提升色，边框改为 1px 半透明线。`SettingRow` 行内上下 padding 收到 8px 到 10px。
- 剪贴板列表行去掉选中描边。选中用强调色底；未选中悬停用浅填充。行与行之间用间距或细分隔，不再给每行画框。
- 插件卡片、截图动作卡片、截图库卡片改用同一套细线和圆角，不再使用插画风的实色描边框。

## 视觉 token

替换 `src/utils/theme.ts` 里的插画调色板。导出名可以改，但 `inkFrameStyle`、`isDarkTheme`、`SHELL_BACKGROUND` 这三个插件和启动路径已经在用的名字必须保留。`inkFrameStyle` 改为返回细线框，不再画插画风实色边。

| 角色 | 浅色 | 深色 |
|---|---|---|
| 内容区背景 | `#F5F5F7` | `#1C1C1E` |
| 内容区表面 | `#FFFFFF` | `#2C2C2E` |
| 提升表面 | `#FFFFFF` | `#3A3A3C` |
| 侧栏实色回退 | `#E8E8ED` | `#2C2C2E` |
| 主文字 | `#1D1D1F` | `#F5F5F7` |
| 次要文字 | `#6E6E73` | `#98989D` |
| 分隔线 | `rgba(0,0,0,0.08)` | `rgba(255,255,255,0.12)` |
| 强调色 | `#007AFF` | `#0A84FF` |
| 成功 / 警告 / 错误 | `#34C759` / `#FF9F0A` / `#FF3B30` | `#30D158` / `#FFD60A` / `#FF453A` |

其他固定值：

- 字体继续用现在的系统字体栈。
- 正文字号 13，次要文字 11 或 12。
- 控件高度：默认 28，小号 24，大号 32。
- 圆角：控件 6，分组 10，浮层卡片 12。
- 侧栏在 macOS 上的 CSS 背景为透明或不超过 40% 的白色/黑色罩层，让系统材质露出来。内容区背景必须不透明。
- Windows Mica 生效时，侧栏同样半透明，内容区不透明。
- 实色回退时，侧栏用上表的侧栏实色，内容区用内容区背景。

`illustration.css` 改名为或改写成系统控件样式，类名 `pixo-ink-*` 可以留着，避免一次改掉所有 ConfigProvider 引用。按钮、输入框、弹出层改成细线、系统焦点环，按下时不再做插画风缩放。`prefers-reduced-motion: reduce` 时保持无额外动画。

`ACCENT` 改为浅色强调色 `#007AFF`。深色界面用 `#0A84FF`。

## 平台和能力探测

前端用现有 `system_host_os` 判断平台。材质是否生效由 Rust 在创建窗口时决定，并通过现有窗口背景设置告诉前端：材质生效则页面按透明侧栏绘制，失败则按实色回退绘制。

主窗口需要一项新的只读状态，名字定为 `system_window_material`，返回：

- `liquidGlass`：macOS Liquid Glass 已加上
- `sidebar`：macOS 回退到 Sidebar
- `mica`：Windows Mica 已加上
- `opaque`：实色回退，包括 Linux、效果失败、以及减少透明度

这项命令只报告主窗口当前材质，不接收路径或任意效果名。前端不能靠它去改别的窗口。

减少透明度：前端听 `prefers-reduced-transparency`。一旦开启，主窗口和浮层改为实色，并调用已有的背景色设置把窗口底改回实色。系统材质此时关掉。

## 文案

这次以改外观为主。若工具栏需要新的无障碍名称，key 必须是 `zdx.label.*`，并同时写入 `src/lang/zh-CN.json` 和 `src/lang/en.json`。不把页面说明改写成新的营销文案。现有说明可以继续作为工具栏标题的补充，过长时截断。

## 实现时会碰到的位置

- 窗口：`src-tauri/src/lib.rs`、`src-tauri/src/shortcut.rs`、`src-tauri/src/system_settings.rs`、`src-tauri/src/command_list.rs`、`src-tauri/capabilities/default.json`
- 主题和壳：`src/utils/theme.ts`、`src/App.tsx`、`src/layout/AppShell.tsx`、`src/components/Page.tsx`、`src/components/SettingGroup.tsx`、`src/components/BootScreen.tsx`、`src/illustration.css`、`index.html`、`src/main.tsx`
- 主界面：`src/pages/Clipboard.tsx`、`src/pages/ClipboardPanel.tsx`、`src/components/clipboard/HistoryList.tsx`、`src/pages/SystemSettings.tsx`、`src/pages/PluginSettings.tsx`、`src/pages/Screenshot.tsx`、`src/components/screenshot/ShotLibrary.tsx`、`src/components/NoticeBar.tsx`、`src/components/FirstRun.tsx`
- 插件里直接画了框线的编辑器：`plugins/api/ui/components/JsonEditor.tsx`、`plugins/docker/ui/components/YamlEditor.tsx`。它们调用的是宿主 `inkFrameStyle`，优先只改宿主函数。
- 测试：`tests/theme.test.ts`，以及材质回退和减少透明度的测试

插件 shims 继续转发 `inkFrameStyle`。不新增插件必须实现的接口。

## 验证

- 前端：`pnpm build`，`pnpm test`
- Rust：`cargo check --manifest-path src-tauri/Cargo.toml`，窗口创建相关单测如果补了就一起跑
- macOS 本机：打开主窗口，确认红绿灯、侧栏材质、内容区实底、深浅色、收起侧栏、剪贴板浮层、设置页。打开减少透明度后再看一次实色回退。
- Windows 和 Linux：这次在 macOS 上无法实机看。文档和交付说明里写明这两端要另验：Windows 看 Mica 和标题栏，Linux 看实色侧栏且窗口不透明。

## 已定下来的选择

- 强调色用系统蓝，不用现在的 `#2457C5`。
- 侧栏保留小的 Pixo 图标，去掉副标题。
- 页面大标题改到工具栏，插件通过宿主 `Page` 跟上。
- 材质失败或系统要求减少透明度时，界面必须仍能完整使用。
