# 插件单独发布 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 只发布一个插件，不打 Pixo 的 `v*` 标签；已安装的人能在侧栏和插件页看到新版本并就地更新。

**Architecture:** 插件包和目录放在 `Denxuan/Pixo` 的预发布标签 `plugins` 上。应用用同一套三段版本号比较已安装版本和目录版本。正式版发布只抄一份现成的 `plugins.json`，不再打包插件。

**Tech Stack:** Tauri 2、Rust、React、TypeScript、GitHub Actions、现有的 `package-plugins.mjs`。

**Spec:** `docs/superpowers/specs/2026-12-12-plugin-release-design.md`

## Global Constraints

- 目录地址是 `https://github.com/Denxuan/Pixo/releases/download/plugins/plugins.json`。包地址仍以 `https://github.com/Denxuan/Pixo/releases/download/` 开头。
- 标签 `plugins` 必须是预发布，并且不是 GitHub 的最新发布。应用更新仍只认 `x.y.z`。
- 版本恰好是三段非负整数，不用前导零。比较按数字。已安装版本解析不了、目录版本可以解析时，视为可更新。目录版本解析不了时，不可更新。
- 发布只在 Actions 里手动触发，输入是一个插件 id 或 `all`。仓库不是 `Denxuan/Pixo` 时失败。
- 同版本且每个包的 sha256 都相同，视为重试，不重传这些包。同版本但摘要变了，或目录版本更高，失败，且不改已发布的文件。
- 没被选中、但以前发布过的插件，目录条目原样保留。仓库里已删除的插件从目录和包里去掉。还没发布过又没被选中的不进目录。
- 选中插件的任一架构缺失时，不修改 `plugins` 发布。
- 侧栏圆点只加在「插件」上。不弹模态框。更新走现有的 `plugin_install`。
- 新文案 key：`zdx.label.plugin.update`、`zdx.text.system.plugin.updateVersion`、`zdx.text.system.plugin.updateConfirm`、`zdx.text.system.plugin.updateFailed`、`zdx.label.nav.pluginUpdate`。中文和英文都要有。
- 不改插件清单字段、权限表、宿主 ABI 和 `plugins.json` 的结构。不签名插件动态库。

## Review Focus

- 只发布 ssh 时，docker 的版本、sha256 和下载地址必须与发布前那一条完全相同。人会以为「没选中」等于「按仓库里的新清单重新登记」。
- 同一版本号但包的字节变了，必须拒绝，并且上传列表是空的。否则已安装的人永远看不到这次修复。
- 仓库里删掉的插件，以及发布上残留的、目录不再引用的包，都要出现在删除列表里。只改目录、留下旧包，下一次误传会把旧包又指回去。
- 已安装版本不是三段数字、目录是 `1.0.0` 时要提示更新；目录是 `1.0` 或 `01.0.1` 时不提示。字符串比较会把 `1.0.10` 排在 `1.0.9` 前面。
- 新目录里的包地址必须是 `https://github.com/Denxuan/Pixo/releases/download/plugins/<文件名>`。缺任何一个架构时，计划函数要失败，不能返回半份上传列表。

---

### Task 1: 共用的版本比较

**Files:**
- Create: `src-tauri/src/semver.rs`
- Modify: `src-tauri/src/lib.rs`
- Modify: `src-tauri/src/system_settings.rs`
- Test: `src-tauri/src/semver.rs`

**Interfaces:**
- Consumes: 无
- Produces: `pub fn parse_release(version: &str) -> Option<[u64; 3]>`，`pub fn is_newer(current: &str, latest: &str) -> bool`。`latest` 的三段数字更大时返回 `true`。`current` 解析失败且 `latest` 成功时返回 `true`。`latest` 解析失败时返回 `false`。相等返回 `false`。

- [ ] **Step 1: Write the failing test**

在 `src-tauri/src/semver.rs` 底部放这些断言。函数还不存在时，测试先写在文件里，编译失败也算这一步失败。

```rust
#[cfg(test)]
mod tests {
    use super::{is_newer, parse_release};

    #[test]
    fn release_versions_compare_as_three_numbers() {
        assert_eq!(parse_release("1.2.0"), Some([1, 2, 0]));
        assert_eq!(parse_release("1.2"), None);
        assert_eq!(parse_release("01.0.1"), None);
        assert!(is_newer("1.0.0", "1.0.1"));
        assert!(is_newer("1.0.9", "1.0.10"));
        assert!(!is_newer("1.2.0", "1.2.0"));
        assert!(!is_newer("1.2.0", "1.1.9"));
        assert!(is_newer("beta", "1.0.0"));
        assert!(!is_newer("1.0.0", "1.0"));
        assert!(!is_newer("1.0.0", "01.0.1"));
    }
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cargo test --manifest-path src-tauri/Cargo.toml release_versions_compare_as_three_numbers`
Expected: FAIL，`semver` 模块或函数不存在。

- [ ] **Step 3: Implement the comparison and use it for app updates**

`lib.rs` 增加 `mod semver;`。`parse_release` 接受恰好三段、无前导零的非负整数。`is_newer` 按上面的接口实现。

`system_settings.rs` 的 `is_stable`、`is_newer`、`version_parts` 改成调用 `crate::semver`。删掉本文件里的那两份私有实现。`update_from_release` 的行为不变。

- [ ] **Step 4: Run test to verify it passes**

Run: `cargo test --manifest-path src-tauri/Cargo.toml release_versions_compare_as_three_numbers newer_github_release_is_detected_numerically`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/semver.rs src-tauri/src/lib.rs src-tauri/src/system_settings.rs
git commit -m "$(cat <<'EOF'
feat: share one numeric version comparison

EOF
)"
```

### Task 2: 目录地址和可更新列表

**Files:**
- Modify: `src-tauri/src/plugin_host.rs`
- Modify: `src-tauri/src/command_list.rs`
- Modify: `src/api/plugins.ts`
- Test: `src-tauri/src/plugin_host.rs`

**Interfaces:**
- Consumes: `crate::semver::is_newer`
- Produces:
  - `pub const CATALOG_URL: &str = "https://github.com/Denxuan/Pixo/releases/download/plugins/plugins.json"`
  - `pub struct PluginUpdate { pub id: String, pub current: String, pub latest: String }`，serde camelCase
  - `pub fn select_plugin_updates(installed: &[(&str, &str)], catalog: &[(&str, &str)]) -> Vec<PluginUpdate>`。只返回 `is_newer(current, latest)` 为真的项，顺序跟 `installed`。
  - `pub async fn plugin_updates(app: AppHandle, language: String) -> Result<Vec<PluginUpdate>, String>`。目录失败时返回错误。已安装记录包含加载失败的插件。
  - `export type PluginUpdate = { id: string; current: string; latest: string }`
  - `export function pluginUpdates(language: string): Promise<PluginUpdate[]>`。非桌面端返回空数组。

- [ ] **Step 1: Write the failing test**

在 `plugin_host.rs` 的测试模块里增加：

```rust
#[test]
fn selects_plugin_updates_only_when_the_catalog_version_is_newer() {
    let updates = super::select_plugin_updates(
        &[("ssh", "1.0.0"), ("docker", "1.2.0"), ("brew", "beta"), ("notes", "1.0.0")],
        &[("ssh", "1.1.0"), ("docker", "1.2.0"), ("brew", "1.0.0"), ("notes", "1.0")],
    );
    assert_eq!(updates.len(), 2);
    assert_eq!(updates[0].id, "ssh");
    assert_eq!(updates[0].current, "1.0.0");
    assert_eq!(updates[0].latest, "1.1.0");
    assert_eq!(updates[1].id, "brew");
    assert_eq!(updates[1].latest, "1.0.0");
}

#[test]
fn catalog_url_is_the_plugins_prerelease() {
    assert_eq!(
        super::CATALOG_URL,
        "https://github.com/Denxuan/Pixo/releases/download/plugins/plugins.json"
    );
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cargo test --manifest-path src-tauri/Cargo.toml selects_plugin_updates_only_when_the_catalog_version_is_newer catalog_url_is_the_plugins_prerelease`
Expected: FAIL，函数或常量还不匹配。

- [ ] **Step 3: Implement the command**

把 `CATALOG_URL` 改成测试里的地址。`select_plugin_updates` 用 `is_newer`。`plugin_updates` 读取本机全部安装记录和 `catalog_for` 的结果，再调用它。只把目录里有的 id 送进去。目录里没有的已安装插件不产生更新。加载失败的记录也参与比较。

在 `command_list.rs` 的两份 `generate_handler!` 里，紧挨 `plugin_installed` 各加一次 `crate::plugin_host::plugin_updates`。

`src/api/plugins.ts` 增加类型和 `pluginUpdates`。

- [ ] **Step 4: Run test to verify it passes**

Run: `cargo test --manifest-path src-tauri/Cargo.toml selects_plugin_updates_only_when_the_catalog_version_is_newer catalog_url_is_the_plugins_prerelease github_release_asset_host_is_an_allowed_download_target`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/plugin_host.rs src-tauri/src/command_list.rs src/api/plugins.ts
git commit -m "$(cat <<'EOF'
feat: list installed plugins that have a newer release

EOF
)"
```

### Task 3: 侧栏圆点和插件页上的更新

**Files:**
- Create: `src/utils/pluginUpdate.ts`
- Modify: `src/pages/PluginSettings.tsx`
- Modify: `src/layout/AppShell.tsx`
- Modify: `vite.config.ts`
- Modify: `src/types/auto-imports.d.ts`
- Modify: `src/lang/zh-CN.json`
- Modify: `src/lang/en.json`
- Test: `tests/pluginUpdate.test.ts`

**Interfaces:**
- Consumes: `pluginUpdates`、`pluginInstall`、`CatalogEntry`、`InstalledPlugin`
- Produces: `export function membersChanged(left: readonly string[], right: readonly string[]): boolean`。忽略顺序。长度不同，或有一边独有的名字时返回 `true`。

- [ ] **Step 1: Write the failing test**

`tests/pluginUpdate.test.ts`：

```ts
import { expect, test } from "vitest";
import { membersChanged } from "@/utils/pluginUpdate";

test("plugin update confirmation changes only when the granted names differ", () => {
  expect(membersChanged(["path:appdata", "dialog:allow-open"], ["dialog:allow-open", "path:appdata"])).toBe(false);
  expect(membersChanged(["path:appdata"], ["path:appdata", "dialog:allow-open"])).toBe(true);
  expect(membersChanged(["docker", "sh"], ["docker"])).toBe(true);
  expect(membersChanged([], [])).toBe(false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm exec vitest run tests/pluginUpdate.test.ts`
Expected: FAIL，模块不存在。

- [ ] **Step 3: Implement the page and the sidebar dot**

实现 `membersChanged`。

文案：

| key | zh-CN | en |
|---|---|---|
| `zdx.label.plugin.update` | 更新 | Update |
| `zdx.text.system.plugin.updateVersion` | `{{current}} → {{latest}}` | `{{current}} → {{latest}}` |
| `zdx.text.system.plugin.updateConfirm` | 将 {{name}} 更新到 {{version}}。 | Update {{name}} to {{version}}. |
| `zdx.text.system.plugin.updateFailed` | 更新没有完成。 | The update did not finish. |
| `zdx.label.nav.pluginUpdate` | 插件有更新 | Plugin updates available |

`vite.config.ts` 的 antd 自动导入列表加入 `Badge`。构建会改 `src/types/auto-imports.d.ts`，把生成结果留下。

`AppShell` 在桌面端打开后调用 `pluginUpdates`。失败时列表为空，不在侧栏显示错误。监听 `plugin://changed` 后重取。列表非空时，用 `Badge` 的 `dot` 包住「插件」菜单项的图标，并给这个圆点 `aria-label={t("zdx.label.nav.pluginUpdate")}`。菜单收起时圆点仍在图标上。不要给单个插件的菜单项加圆点，也不要加模态框。

`PluginSettings` 同一次加载里取 `pluginUpdates`。已安装且出现在这个列表里的卡片，在说明下显示 `updateVersion`，并在「移除」旁放「更新」。点「更新」先确认。用已安装记录和目录条目的 `permissions`、`process` 调用 `membersChanged`；两边都没变时，确认内容只有 `updateConfirm`。任一边变了时，确认内容是 `updateConfirm` 再加上现在安装确认里的权限句子和进程句子。确认后调用 `pluginInstall`。进行中时这一行的「更新」和「移除」都不可再点。失败时设置现有的错误提示为 `updateFailed`，卡片仍是更新前的版本。成功后重新加载，圆点和按钮消失。

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm exec vitest run tests/pluginUpdate.test.ts && pnpm build`
Expected: PASS，并且生产构建成功。

- [ ] **Step 5: Commit**

```bash
git add src/utils/pluginUpdate.ts tests/pluginUpdate.test.ts src/pages/PluginSettings.tsx src/layout/AppShell.tsx vite.config.ts src/types/auto-imports.d.ts src/lang/zh-CN.json src/lang/en.json
git commit -m "$(cat <<'EOF'
feat: show when an installed plugin can be updated

EOF
)"
```

### Task 4: 只替换选中插件的发布计划

**Files:**
- Modify: `.github/scripts/package-plugins.mjs`
- Modify: `.github/scripts/package-plugins.test.mjs`
- Test: `.github/scripts/package-plugins.test.mjs`

**Interfaces:**
- Consumes: 现有的 `catalogEntry`、`readManifest`、`requiredArchiveNames`、`packageablePlugins`
- Produces:
  - `buildCatalog` 的 `tag` 同时接受 `plugins` 和原来的 `vX.Y.Z`。`1.2.3` 仍然拒绝。
  - `export function planPluginRelease({ root, repo, previous, selected, archivesDir, assets })`
    - `repo` 不是 `Denxuan/Pixo` 时抛 `Refusing to publish plugins from`
    - `selected` 是 `"all"` 或一个插件 id。id 不是带 `Cargo.toml` 的目录时抛 `Unknown plugin`
    - `previous` 是目录对象或 `null`
    - `assets` 是已在发布上的文件名
    - 返回 `{ catalog, upload, delete }`。`catalog` 与 `buildCatalog` 的字段相同。`upload` 和 `delete` 是文件名数组，按字母排序。
    - 选中插件的版本不是三段数字时抛错。比目录里的版本新，或目录里还没有它时，`upload` 包含它的全部新包，条目的地址是 `https://github.com/Denxuan/Pixo/releases/download/plugins/<文件名>`。
    - 版本相同且每个架构的 sha256 和键都相同：不上传、不删除这个插件，目录里保留原来的那一条对象。
    - 版本相同但摘要或架构集合不同，或目录版本更高：抛 `bump plugin.json version`，即使如此也不返回半份 `upload`。
    - 缺任何一个应有的包：抛 `Missing plugin archive`。
    - 未选中但 `previous` 里有、且仓库里还在的插件：条目原样保留，不上传。
    - 仓库里有、`previous` 里没有、又没被选中：不出现。
    - 仓库里已经没有的插件：不出现，它的包名进入 `delete`。
    - `assets` 里符合 `<id>-<system>-<arch>.tar.gz`、且新目录不再引用的文件名也进入 `delete`。`plugins.json` 不进删除列表。
  - `packPlugins({ root, system, arch, out, ids })`。`ids` 省略时保持现在的行为。传入的 id 不存在时抛 `Unknown plugin`。这个系统没有要打的包时，写出空文件 `none-<system>-<arch>` 并返回这个文件名，不抛错。
  - CLI：`validate --repo --plugin`，`release --repo --plugin --previous --archives --assets --out --upload-list --delete-list`。`--previous` 或 `--assets` 指向的文件不存在时，当作 `null` 和空列表。`release` 把目录写成带尾换行的 JSON，两个列表一行一个文件名。

- [ ] **Step 1: Write the failing test**

在 `package-plugins.test.mjs` 增加一个测试 `a single plugin release keeps the other plugin and rejects a same-version byte change`。准备 `ssh` 和 `docker` 两个带 `Cargo.toml` 的清单，版本都是 `1.0.0`，平台都是 `macos`。先用两份 gzip 包做出 `previous`。然后：

- 只选 `ssh`，把它的清单改成 `1.1.0`，并放入新的 ssh 包。`docker` 的包不放进 `archivesDir`。
- 断言 `catalog.plugins` 里 docker 那一条与 `previous` 深度相等。
- 断言 ssh 的 `macos-arm64` 和 `macos-x64` 地址都以 `https://github.com/Denxuan/Pixo/releases/download/plugins/ssh-macos-` 开头。
- 断言 `upload` 只有这两个 ssh 包，`delete` 为空。
- 把 ssh 清单改回 `1.0.0` 但换成新的 gzip 字节，断言抛 `bump plugin.json version`。
- 删掉其中一个 ssh 包，断言抛 `Missing plugin archive`。
- `repo: "other/Pixo"` 断言抛 `Refusing to publish plugins from`。
- `assets` 含 `notes-macos-arm64.tar.gz` 和 `plugins.json`，并且仓库里没有 notes。断言 `delete` 含 `notes-macos-arm64.tar.gz`，不含 `plugins.json`。
- 另起一个目录，只有 ssh，`previous` 为 `null`，`selected` 为 `ssh`，断言可以发布。
- 用刚才发布出的 catalog 当 `previous`，包和版本都不改，再计划一次。断言 `upload` 和 `delete` 都为空，ssh 条目与这份 `previous` 深度相等。
- 在那份 `previous` 的 ssh 条目里加一个 `linux-amd64` 下载，地址以 `/ssh-linux-amd64.tar.gz` 结尾。清单改成 `1.2.0` 且平台仍只有 macos。断言 `delete` 含 `ssh-linux-amd64.tar.gz`。
- `buildCatalog` 用标签 `plugins` 时，地址里含 `/download/plugins/`。标签 `1.2.3` 仍抛 `Invalid tag`。

再加一个测试 `packaging a plugin for an unsupported system leaves a marker`：`ids` 为 `["ssh"]`、系统为 `linux` 时，返回并写出 `none-linux-amd64`，不抛错。未知 id 抛 `Unknown plugin`。

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test .github/scripts/package-plugins.test.mjs`
Expected: FAIL，`planPluginRelease` 不存在，或标签 `plugins` 被拒绝。

- [ ] **Step 3: Implement the planner and the pack filter**

按接口实现。新条目走现有的 `catalogEntry`，标签固定为 `plugins`。保留的旧条目不要重新生成。版本判断与 `parse_release` / `is_newer` 的规则相同，在这个脚本里用同样的三段数字实现。非 `.tar.gz` 文件不参与缺包检查。

`validate` 和 `release` 接到现有的 `main`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test .github/scripts/package-plugins.test.mjs`
Expected: PASS，原来的目录测试也通过。

- [ ] **Step 5: Commit**

```bash
git add .github/scripts/package-plugins.mjs .github/scripts/package-plugins.test.mjs
git commit -m "$(cat <<'EOF'
feat: plan a plugin release without republishing the others

EOF
)"
```

### Task 5: 两个发布工作流

**Files:**
- Create: `.github/workflows/plugins.yml`
- Modify: `.github/workflows/release.yml`
- Modify: `.github/scripts/release.test.mjs`
- Modify: `docs/plugin-authoring.md`
- Modify: `docs/superpowers/specs/2026-12-12-plugin-release-design.md`
- Test: `.github/scripts/release.test.mjs`

**Interfaces:**
- Consumes: Task 4 的 `validate`、`pack`、`release` CLI
- Produces: 手动插件发布工作流，以及不再打包插件的应用发布工作流

- [ ] **Step 1: Write the failing test**

在 `release.test.mjs` 增加：

```js
test("plugin packages publish separately from the app", () => {
  const release = readFileSync(new URL("../workflows/release.yml", import.meta.url), "utf8");
  const plugins = readFileSync(new URL("../workflows/plugins.yml", import.meta.url), "utf8");
  assert.equal(release.includes("package-plugins.mjs pack"), false);
  assert.match(release, /gh release download plugins/);
  assert.match(release, /release-assets\/plugins\.json/);
  assert.match(plugins, /workflow_dispatch:/);
  assert.match(plugins, /cancel-in-progress:\s*false/);
  assert.match(plugins, /group:\s*plugin-release/);
  assert.match(plugins, /--prerelease/);
  assert.match(plugins, /--latest=false/);
  assert.match(plugins, /Plugin packages for Pixo\./);
  assert.doesNotMatch(plugins, /tags:/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test .github/scripts/release.test.mjs`
Expected: FAIL，`plugins.yml` 不存在。

- [ ] **Step 3: Add the plugin workflow and stop packaging plugins in the app release**

`.github/workflows/plugins.yml`：

- `workflow_dispatch`，输入 `plugin` 必填。
- `concurrency.group` 为 `plugin-release`，`cancel-in-progress: false`。
- `validate` 作业检出仓库后运行 `node .github/scripts/package-plugins.mjs validate --repo "$GITHUB_REPOSITORY" --plugin "$PLUGIN"`。
- `build` 依赖 `validate`。矩阵与 `release.yml` 的六个系统架构相同。复制它的 checkout、pnpm、Node、Rust、Linux 依赖步骤。不要跑 Tauri 打包，也不要签名。运行 `node .github/scripts/package-plugins.mjs pack --system <platform> --arch <arch> --out release-plugins --plugin "$PLUGIN"`。用独立产物名上传 `release-plugins/`。
- `publish` 依赖 `build`，`contents: write`。下载全部插件产物到 `plugin-assets`。若 `gh release view plugins` 成功，下载它的 `plugins.json` 和资源名列表。运行 `node .github/scripts/package-plugins.mjs release --repo "$GITHUB_REPOSITORY" --plugin "$PLUGIN" --previous previous/plugins.json --archives plugin-assets --assets asset-names.txt --out plugins.json --upload-list upload.txt --delete-list delete.txt`。命令失败时停止，此时还不能上传。
- 发布不存在时：`gh release create plugins --prerelease --latest=false --title "Pixo plugins" --notes "Plugin packages for Pixo."`
- 已存在时：`gh release edit plugins --prerelease --latest=false --title "Pixo plugins"`
- 一次 `gh release upload plugins --clobber`，文件是上传列表里的包加上新的 `plugins.json`。列表为空时只上传 `plugins.json`。
- 按删除列表执行 `gh release delete-asset plugins <name> --yes`。
- 然后 `gh release view --json isPrerelease,tagName`。有非预发布的最新正式版时，`gh release upload <tag> plugins.json --clobber`。没有正式版时跳过。这一步失败则作业失败。

`release.yml` 删掉「Package plugins」、插件产物上传、插件产物下载、`package-plugins.mjs catalog` 和 `cp plugin-assets/*.tar.gz`。`expect` 仍只检查安装包。`expect` 通过后、写 `SHA256SUMS.txt` 之前：若 `plugins` 发布存在，则 `gh release download plugins -p plugins.json -D release-assets`，并确认 `release-assets/plugins.json` 存在；不存在这个发布时跳过。校验和在这之后生成，从而盖住这份目录。

`docs/plugin-authoring.md` 的打包一节改成：下载地址在 `https://github.com/Denxuan/Pixo/releases/download/plugins/` 下；目录由手动的插件发布维护，可以只选一个插件；要让已安装的人看到更新，先升高 `version`。设计新插件的第 8 步改成在 Actions 里手动发布这个插件，不要为它打 `v*`。

把设计说明的状态改成「已实现」。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test .github/scripts/release.test.mjs .github/scripts/package-plugins.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/plugins.yml .github/workflows/release.yml .github/scripts/release.test.mjs docs/plugin-authoring.md docs/superpowers/specs/2026-12-12-plugin-release-design.md
git commit -m "$(cat <<'EOF'
feat: publish plugins without cutting a Pixo release

EOF
)"
```
