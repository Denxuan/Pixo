# SDK Manager

Pixo 插件通过本机 `sdk mcp serve` 管理开发环境，每次操作开启一个 stdio 会话。插件不启动网络监听，也不向模型发送内容。

优先使用在连接设置中选择的可执行文件，其次检查插件数据目录的 bin、常用的 Homebrew 目录和 PATH。桌面应用和终端可能继承不同的 SDK_HOME。已打开的终端需要重新加载环境才能看到默认版本变化。Rust 工具链仍依赖 rustup。

未发现 SDK 时，用户可确认下载 Denxuan/sdk 0.3.0。安装依赖系统 curl 和 tar。固定的归档摘要来自该版本的 GitHub Release。校验后只提取 sdk 或 sdk.exe，连接验证成功再写入插件数据目录，不修改 PATH。Windows ARM 使用官方提供的 x64 包，需要系统支持模拟运行。

默认只读取本机版本。查看远程版本、检查更新以及安装时会访问相应的上游服务。全局变更操作先生成计划，确认后复核计划，五分钟后过期。执行时请避免同时在终端中修改同一环境。项目版本页可选择已安装版本，确认后写入所选目录的 `.sdk-version` 或优先级更高的 `.sdk-version.local`。保留其他配置和注释，移除所改工具原有的校验值，不展示项目环境变量。

## 验证

在仓库根目录执行以下命令。

```sh
cargo test --manifest-path plugins/sdk/Cargo.toml
pnpm exec vitest run plugins/sdk/tests
node --test .github/scripts/package-plugins.test.mjs
```

两个集成测试需手动启用。real_sdk 读取本机 SDK 并试算默认版本变更。install_isolated 从 GitHub 下载固定版本，用独立的临时目录测试安装。

```sh
cargo test --manifest-path plugins/sdk/Cargo.toml real_sdk -- --ignored
cargo test --manifest-path plugins/sdk/Cargo.toml install_isolated -- --ignored
```

更新页按已安装的 Node.js 和 Java LTS 主版本分别检查补丁，Java 同时匹配发行商。分支是否为 LTS 由 SDK 返回的版本目录判断。安装前验证目标版本，保留旧版本；切换默认版本需单独确认，不修改项目配置。安装列表支持组合搜索、仅看 LTS 和隐藏已安装版本。

## 1.2 工作流

- 在项目页选择目录。优先读取 SDK 解析出的配置，未指定的工具再识别当前目录的 `.nvmrc`、`.java-version` 和 `go.mod`。支持 Node 数字版本和 `lts/*`、Java 数字版本和常见发行商前缀、Go 的 `toolchain goX.Y.Z` 和 `go X.Y`。识别结果仅用于安装建议，不改写项目文件。可将项目路径收藏在插件数据目录。
- 补齐、清理和导入均先展示计划，确认后逐项复核执行。失败或取消时保留已完成项。空间统计是托管目录内普通文件的逻辑大小，跳过符号链接、外部安装及 rustup。清理前请检查其他项目依赖，插件仅保护当前打开项目的已知版本和全局默认版本。
- SDK 输出下载记录时，显示下载量、估算速度和可用的百分比。取消使用 MCP 请求取消协议，不强制终止安装进程。进入校验阶段后不能取消。Rustup 和插件自身的 SDK 引导下载不提供此进度。
- 设置页可将环境清单导出为 `pixo-sdk.json`，最多 200 项，不覆盖已有文件。仅包含工具、版本、默认标记。导入时可以单独选择恢复默认版本。外部工具按对应版本重新下载安装，不能迁移本地文件。
- 镜像写入 SDK 与终端共用的 `$SDK_HOME/config.json`。仅允许 HTTPS 前缀，保留其他镜像及自定义字段。上游索引、校验文件来源和安装器的重试行为由 SDK 控制。
- 定时检查默认关闭。启用后在 Pixo 主窗口运行时按 6 小时、每天或每周检查，不自动安装。包含此次主程序改动的版本可在启动时加载已开启定时检查的插件，旧主程序需先打开插件页。通知依赖 WebView 通知权限。没有 Web 通知接口时，macOS 和 Linux 分别尝试系统通知和 notify-send。设置页显示上次检查结果。

## 1.3 更新迁移

安装新版本后，支持 `sdk_finish_update` 的 SDK 可以在切换默认版本前迁移 npm 全局包或 Maven 配置。仅对 SDK 托管的安装启用。npm 可能运行安装脚本，请确认软件来源可信。Maven 会保留目标文件的 .sdk-default 备份。迁移失败时停止后续切换和清理，已经迁移的内容会保留。永久卸载上一默认版本需单独勾选。旧 SDK 仍可使用原有更新流程。
