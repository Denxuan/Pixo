# Pixo

Pixo 是留在本机的桌面工具箱，面向 macOS、Windows 和 Linux。剪贴板、截图、SSH 和 Docker 默认关闭，由你决定留下哪些。主手势是搜索：查找记录、主机和连接，或直接开始截图和录屏。

数据放在本机应用目录，不上传。密码和口令进系统钥匙串。产品边界、数据位置和退出后还留下什么，写在 [docs/product.md](docs/product.md)。Docker 如何借用 SSH 主机，写在 [docs/docker-design.md](docs/docker-design.md)。

官网在 `website/`，推送到 `master` 后由 GitHub Pages 发布到 https://denxuan.github.io/Pixo/ 。插件列表和接入说明在 https://denxuan.github.io/Pixo/plugins.html 。本地预览：

```sh
pnpm --dir website install
pnpm website:dev
```

## UI 组件

项目使用 Ant Design 和 UnoCSS。前端框架 API、组件及图标按使用需要配置自动导入，Tauri API 显式导入，项目组件通过 `@/` 显式导入。用户可见文案按 `AGENTS.md` 中的 i18n 规则管理。

路由使用 React Router，共享状态使用 Zustand；常用路由 API 和 `createZustandStore` 已配置自动导入。桌面端路由可使用 `HashRouter`；具体路由和状态随功能创建。

国际化使用 i18next 和 react-i18next，资源位于 `src/lang`。默认简体中文、回退英文；在组件中使用自动导入的 `useTranslation()` 获取 `t`，通过 `useSettingsStore` 切换语言。主题和语言偏好由该仓库统一保存。

## 环境配置

根目录的 `.env` 中通过 `VITE_APP_TITLE` 设置页面标题；修改后需重启开发服务器。`VITE_` 开头的变量会包含在前端产物中，不要用于保存密钥。Tauri 窗口标题在 `src-tauri/tauri.conf.json` 中单独配置。

## 发行与 Homebrew

推送稳定版本标签（例如 `v0.1.0`）即可。GitHub Actions 会把标签版本写入安装包，不需要再手工修改 `package.json`、`src-tauri/tauri.conf.json` 和 `src-tauri/Cargo.toml`。构建会为每个系统架构生成安装包，文件名是 `pixo-系统-架构-版本`：macOS arm64 与 x64 的 dmg，Linux amd64 与 arm64 的 deb 和 AppImage，Windows x64 与 arm64 的 exe 和 msi。随后创建 GitHub Release，并将 Homebrew Cask 更新到共享 tap `Denxuan/homebrew-tab`。主仓库需配置 `HOMEBREW_TAP`，并授予其对 tap 仓库的 Contents 写权限。macOS 使用长期固定的自签名证书 `Pixo Self-Signed`，不需要 Apple Developer 凭据。发布仓库还需配置 `MACOS_CERTIFICATE`（p12 的 base64）和 `MACOS_CERTIFICATE_PASSWORD`。Bundle ID 与这张证书不变时，覆盖更新 `/Applications/pixo.app` 可以保留辅助功能授权。

首次发行成功后，可通过以下命令安装 macOS 版本（将仓库地址改为实际公开的 GitHub 地址）：

```sh
brew tap denxuan/tab
brew install --cask pixo
```

macOS 发行包使用固定自签名且未经 Apple 公证。首次打开时 macOS 仍可能要求在系统设置中确认。第一次换用这张证书后需要重新允许一次辅助功能；之后在原位置覆盖更新可以继续使用该授权。

## Recommended IDE Setup

- [VS Code](https://code.visualstudio.com/) + [Tauri](https://marketplace.visualstudio.com/items?itemName=tauri-apps.tauri-vscode) + [rust-analyzer](https://marketplace.visualstudio.com/items?itemName=rust-lang.rust-analyzer)

### macOS 图标

使用完整 Xcode 26 或更高版本构建。Tauri 将 `src-tauri/icons/Pixo.icon` 编译为应用包内的 `Assets.car`。Finder 根据系统的图标外观设置选择白底或深色底。运行中的 Dock 图标跟随 Pixo 设置。旧系统和 DMG 挂载卷使用白底 `src-tauri/icons/icon.icns`。更新素材时请保留这个白底版本。

发布工作流还会给构建机上的 DMG 文件设置 Finder 图标。GitHub Release 下载不会保留 macOS 资源叉。如需给本地文件设置相同图标，在仓库根目录运行 `swift scripts/set-dmg-icon.swift "/path/to/Pixo.dmg"`。此操作不改变 DMG 的 SHA-256。
