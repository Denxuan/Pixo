# 插件安装后加载 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 主程序安装包不含 Docker 与 Homebrew，设置里的插件列表从 GitHub 发布目录安装，校验后才加载。

**Architecture:** 宿主提供目录解析、下载校验、解压和已安装记录。插件源码留在 `plugins/`，不链进 `pixo`。界面只通过 `plugin_catalog`、`plugin_install`、`plugin_remove` 和 `plugin_installed` 与宿主说话。

**Tech Stack:** Tauri 2、Rust、ureq、sha2、tar、flate2、React、i18next。

---

### Task 1: 目录解析与下载校验

**Files:**
- Create: `src-tauri/src/plugin_host.rs`
- Modify: `src-tauri/Cargo.toml`
- Test: `src-tauri/src/plugin_host.rs` 内的 `#[cfg(test)]`

- [ ] 解析 `plugins.json`，拒绝坏 id、未知权限、非发布下载地址和坏的 sha256
- [ ] 按当前系统过滤
- [ ] 校验下载字节的 sha256 和大小

### Task 2: 安装、移除、启动加载

**Files:**
- Modify: `src-tauri/src/plugin_host.rs`
- Modify: `src-tauri/src/plugins.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src-tauri/src/system_settings.rs`
- Modify: `src-tauri/src/ssh/session.rs`

- [ ] 从 `https://github.com/Denxuan/Pixo/releases/latest/download/plugins.json` 取目录
- [ ] 安装到应用数据目录 `plugins/<id>/`，摘要不符不加载
- [ ] 主程序不再 `#[path]` 引用 Docker 或 Homebrew，也不再导出它们的命令
- [ ] SSH 删除主机和数据导出不再调用 Docker

### Task 3: 插件列表页

**Files:**
- Create: `src/pages/PluginSettings.tsx`
- Create: `src/api/plugins.ts`
- Modify: `src/pages/SystemSettings.tsx`
- Modify: `src/plugins/registry.ts`
- Modify: `src/lang/zh-CN.json`
- Modify: `src/lang/en.json`
- Modify: `docs/product.md`
- Modify: `tests/plugins.test.ts`

- [ ] 设置中增加「插件」
- [ ] 展示权限和将运行的程序，确认后安装，可移除
- [ ] 主程序源码不再导入具体插件
