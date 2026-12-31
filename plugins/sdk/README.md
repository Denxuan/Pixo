# SDK Manager

Pixo 插件通过本机 `sdk mcp serve` 管理开发环境，每次操作开启一个 stdio 会话。插件不启动网络监听，也不向模型发送内容。

优先使用在连接设置中选择的可执行文件，其次检查插件数据目录的 bin、常用的 Homebrew 目录和 PATH。桌面应用和终端可能继承不同的 SDK_HOME。已打开的终端需要重新加载环境才能看到默认版本变化。Rust 工具链仍依赖 rustup。

未发现 SDK 时，用户可确认下载 Denxuan/sdk 0.2.4。安装依赖系统 curl 和 tar。固定的归档摘要来自该版本的 GitHub Release。校验后只提取 sdk 或 sdk.exe，连接验证成功再写入插件数据目录，不修改 PATH。Windows ARM 使用官方提供的 x64 包，需要系统支持模拟运行。

默认只读取本机版本。查看远程版本、检查更新以及安装时会访问相应的上游服务。变更操作先生成计划，确认后复核计划，五分钟后过期。执行时请避免同时在终端中修改同一环境。项目版本页只显示版本与配置路径，不展示项目环境变量。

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
