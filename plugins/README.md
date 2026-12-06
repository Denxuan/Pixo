# 插件

一个工具一个目录。Docker 在 `docker/`，Homebrew 在 `brew/`，SSH 在 `ssh/`。每个目录里同时有 Rust 和前端：页面、组件、接口、类型、文案和测试都在 `ui/`，不留在 `src/`。SSH 的会话、密钥和终端通道仍由主程序提供，页面从插件包加载。

每个目录的 `plugin.json` 按 VS Code 扩展清单来写：`name`、`displayName`、`version`、`engines`、`activationEvents`、`main`、`browser` 和 `contributes`。菜单栏右键扫描已加载插件的 `contributes.menus.tray`，调用里面的命令，不在主程序里按工具名写菜单。设置里的存放位置、离开之后的说明和导出也扫描已加载插件的界面，由插件自己提供。视图的 `group` 为 `common` 时，侧栏把它放进「常用」，和截图同一级；为 `more` 时放进「更多」。权限标识用 Tauri 的 `scope:name`，例如 `ssh:use`、`dialog:allow-open`。安装前的目录只重复用户确认需要看到的字段。

规范写在 [安装后才加载](../docs/superpowers/specs/2026-12-05-plugin-install-design.md)。这些目录是插件源码。主程序安装包不包含它们，侧栏「常用」里的插件页从发布地址下载后再加载。
