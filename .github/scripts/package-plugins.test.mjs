import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { archiveName, buildCatalog, packageablePlugins, packPlugins, planPluginRelease, requiredArchiveNames, unpackagedPlugins } from "./package-plugins.mjs";

const manifest = {
  manifestVersion: 1,
  name: "widget",
  displayName: { "zh-CN": "WIDGET", en: "WIDGET" },
  description: { "zh-CN": "终端", en: "Terminal" },
  version: "1.0.0",
  order: 10,
  engines: { pixo: "^1.0.0" },
  platforms: ["macos"],
  main: { macos: "libpixo_widget.dylib" },
  browser: "ui.js",
  permissions: ["path:appdata"],
  process: [],
};

test("plugin archives are named by id, system, and architecture", () => {
  assert.equal(archiveName("widget", "macos", "arm64"), "widget-macos-arm64.tar.gz");
  assert.equal(archiveName("demo", "macos", "x64"), "demo-macos-x64.tar.gz");
  assert.deepEqual(requiredArchiveNames({ name: "widget", platforms: ["linux", "windows"] }), [
    "widget-linux-amd64.tar.gz",
    "widget-linux-arm64.tar.gz",
    "widget-windows-x64.tar.gz",
    "widget-windows-arm64.tar.gz",
  ]);
  assert.throws(() => archiveName("widget", "linux", "x64"), /Unknown target/);
});

test("catalog points each architecture at its own release archive", () => {
  const root = mkdtempSync(join(tmpdir(), "pixo-plugin-catalog-"));
  try {
    const plugin = join(root, "plugins", "widget");
    const archives = join(root, "archives");
    mkdirSync(plugin, { recursive: true });
    mkdirSync(join(root, "plugins", "sample"), { recursive: true });
    mkdirSync(archives);
    writeFileSync(join(plugin, "plugin.json"), JSON.stringify(manifest));
    writeFileSync(join(plugin, "Cargo.toml"), "[package]\nname = \"pixo-widget\"\n");
    writeFileSync(join(root, "plugins", "sample", "plugin.json"), JSON.stringify({ ...manifest, name: "sample", order: 20 }));
    const arm = gzipSync("arm");
    const intel = gzipSync("intel");
    writeFileSync(join(archives, "widget-macos-arm64.tar.gz"), arm);
    writeFileSync(join(archives, "widget-macos-x64.tar.gz"), intel);
    const catalog = buildCatalog({ root, repo: "Denxuan/Pixo", tag: "v1.2.3", archivesDir: archives });
    assert.deepEqual(packageablePlugins(root), ["widget"]);
    assert.deepEqual(unpackagedPlugins(root), ["sample"]);
    assert.equal(catalog.manifestVersion, 1);
    assert.equal(catalog.plugins.length, 1);
    assert.equal(catalog.plugins[0].order, 10);
    assert.equal(catalog.plugins[0].downloads["macos-arm64"].sha256, createHash("sha256").update(arm).digest("hex"));
    assert.equal(
      catalog.plugins[0].downloads["macos-x64"].url,
      "https://github.com/Denxuan/Pixo/releases/download/v1.2.3/widget-macos-x64.tar.gz",
    );
    writeFileSync(join(archives, "extra.tar.gz"), gzipSync("extra"));
    assert.throws(() => buildCatalog({ root, repo: "Denxuan/Pixo", tag: "v1.2.3", archivesDir: archives }), /Unexpected plugin archive: extra.tar.gz/);
    rmSync(join(archives, "extra.tar.gz"));
    rmSync(join(archives, "widget-macos-x64.tar.gz"));
    assert.throws(() => buildCatalog({ root, repo: "Denxuan/Pixo", tag: "v1.2.3", archivesDir: archives }), /Missing plugin archive: widget-macos-x64.tar.gz/);
    assert.throws(() => buildCatalog({ root, repo: "Denxuan/Pixo", tag: "1.2.3", archivesDir: archives }), /Invalid tag/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("current plugin manifests make a publishable catalog", () => {
  const root = resolve(".");
  const archives = mkdtempSync(join(tmpdir(), "pixo-plugin-repo-"));
  try {
    const manifests = readdirSync(join(root, "plugins"), { withFileTypes: true })
      .filter(entry => entry.isDirectory() && readdirSync(join(root, "plugins", entry.name)).includes("plugin.json"))
      .map(entry => {
        const manifest = JSON.parse(readFileSync(join(root, "plugins", entry.name, "plugin.json"), "utf8"));
        assert.equal(manifest.name, entry.name);
        return manifest;
      });
    assert.deepEqual(unpackagedPlugins(root), []);
    assert.deepEqual(packageablePlugins(root), manifests.map(m => m.name).sort());
    for (const manifest of manifests) {
      for (const name of requiredArchiveNames(manifest)) writeFileSync(join(archives, name), gzipSync(name));
    }
    const catalog = buildCatalog({ root, repo: "Denxuan/Pixo", tag: "v0.1.6", archivesDir: archives });
    manifests.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    assert.deepEqual(catalog.plugins.map(p => p.name), manifests.map(m => m.name));
    for (const [i, plugin] of catalog.plugins.entries()) {
      const expected = requiredArchiveNames(manifests[i]).map(name =>
        `https://github.com/Denxuan/Pixo/releases/download/v0.1.6/${name}`);
      assert.deepEqual(Object.values(plugin.downloads).map(file => file.url).sort(), expected.sort());
    }
  } finally {
    rmSync(archives, { recursive: true, force: true });
  }
});

test("catalog rejects a manifest the app would refuse", () => {
  const root = mkdtempSync(join(tmpdir(), "pixo-plugin-bad-"));
  try {
    const plugin = join(root, "plugins", "widget");
    const archives = join(root, "archives");
    mkdirSync(plugin, { recursive: true });
    mkdirSync(archives);
    writeFileSync(join(plugin, "Cargo.toml"), "");
    writeFileSync(join(plugin, "plugin.json"), JSON.stringify({ ...manifest, permissions: ["widget:use"] }));
    writeFileSync(join(archives, "widget-macos-arm64.tar.gz"), gzipSync("arm"));
    writeFileSync(join(archives, "widget-macos-x64.tar.gz"), gzipSync("intel"));
    assert.throws(() => buildCatalog({ root, repo: "Denxuan/Pixo", tag: "v1.2.3", archivesDir: archives }), /unknown permission/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a single plugin release keeps the other plugin and rejects a same-version byte change", () => {
  const root = mkdtempSync(join(tmpdir(), "pixo-plugin-one-"));
  try {
    const archives = join(root, "archives");
    mkdirSync(archives);
    writeReleasePlugin(root, "widget", "1.0.0", 10);
    writeReleasePlugin(root, "sample", "1.0.0", 20);
    writeGzip(archives, "widget-macos-arm64.tar.gz", "widget-arm-1");
    writeGzip(archives, "widget-macos-x64.tar.gz", "widget-intel-1");
    writeGzip(archives, "sample-macos-arm64.tar.gz", "sample-arm");
    writeGzip(archives, "sample-macos-x64.tar.gz", "sample-intel");
    const previous = buildCatalog({ root, repo: "Denxuan/Pixo", tag: "plugins", archivesDir: archives });
    assert.match(previous.plugins[0].downloads["macos-arm64"].url, /\/download\/plugins\//);
    rmSync(join(archives, "sample-macos-arm64.tar.gz"));
    rmSync(join(archives, "sample-macos-x64.tar.gz"));
    writeReleasePlugin(root, "widget", "1.1.0", 10);
    writeGzip(archives, "widget-macos-arm64.tar.gz", "widget-arm-2");
    writeGzip(archives, "widget-macos-x64.tar.gz", "widget-intel-2");
    const planned = planPluginRelease({
      root,
      repo: "Denxuan/Pixo",
      previous,
      selected: "widget",
      archivesDir: archives,
      assets: [],
    });
    const sample = planned.catalog.plugins.find((plugin) => plugin.name === "sample");
    assert.deepEqual(sample, previous.plugins.find((plugin) => plugin.name === "sample"));
    assert.match(planned.catalog.plugins.find((plugin) => plugin.name === "widget").downloads["macos-arm64"].url, /^https:\/\/github.com\/Denxuan\/Pixo\/releases\/download\/plugins\/widget-macos-/);
    assert.match(planned.catalog.plugins.find((plugin) => plugin.name === "widget").downloads["macos-x64"].url, /^https:\/\/github.com\/Denxuan\/Pixo\/releases\/download\/plugins\/widget-macos-/);
    assert.deepEqual(planned.upload, ["widget-macos-arm64.tar.gz", "widget-macos-x64.tar.gz"]);
    assert.deepEqual(planned.delete, []);

    const again = planPluginRelease({
      root,
      repo: "Denxuan/Pixo",
      previous: planned.catalog,
      selected: "widget",
      archivesDir: archives,
      assets: [],
    });
    assert.deepEqual(again.upload, []);
    assert.deepEqual(again.delete, []);
    assert.deepEqual(again.catalog.plugins.find((plugin) => plugin.name === "widget"), planned.catalog.plugins.find((plugin) => plugin.name === "widget"));

    const withLinux = structuredClone(planned.catalog);
    const widget = withLinux.plugins.find((plugin) => plugin.name === "widget");
    widget.downloads["linux-amd64"] = {
      url: "https://github.com/Denxuan/Pixo/releases/download/plugins/widget-linux-amd64.tar.gz",
      sha256: "ab".repeat(32),
    };
    writeReleasePlugin(root, "widget", "1.2.0", 10);
    const dropped = planPluginRelease({
      root,
      repo: "Denxuan/Pixo",
      previous: withLinux,
      selected: "widget",
      archivesDir: archives,
      assets: ["extra-macos-arm64.tar.gz", "plugins.json"],
    });
    assert.ok(dropped.delete.includes("widget-linux-amd64.tar.gz"));
    assert.ok(dropped.delete.includes("extra-macos-arm64.tar.gz"));
    assert.equal(dropped.delete.includes("plugins.json"), false);

    writeReleasePlugin(root, "widget", "1.0.0", 10);
    writeGzip(archives, "widget-macos-arm64.tar.gz", "widget-arm-changed");
    writeGzip(archives, "widget-macos-x64.tar.gz", "widget-intel-changed");
    assert.throws(() => planPluginRelease({
      root,
      repo: "Denxuan/Pixo",
      previous,
      selected: "widget",
      archivesDir: archives,
      assets: [],
    }), /bump plugin.json version/);
    rmSync(join(archives, "widget-macos-x64.tar.gz"));
    assert.throws(() => planPluginRelease({
      root,
      repo: "Denxuan/Pixo",
      previous,
      selected: "widget",
      archivesDir: archives,
      assets: [],
    }), /Missing plugin archive/);
    assert.throws(() => planPluginRelease({
      root,
      repo: "other/Pixo",
      previous,
      selected: "widget",
      archivesDir: archives,
      assets: [],
    }), /Refusing to publish plugins from/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  const fresh = mkdtempSync(join(tmpdir(), "pixo-plugin-fresh-"));
  try {
    const archives = join(fresh, "archives");
    mkdirSync(archives);
    writeReleasePlugin(fresh, "widget", "1.0.0", 10);
    writeGzip(archives, "widget-macos-arm64.tar.gz", "arm");
    writeGzip(archives, "widget-macos-x64.tar.gz", "intel");
    const planned = planPluginRelease({
      root: fresh,
      repo: "Denxuan/Pixo",
      previous: null,
      selected: "widget",
      archivesDir: archives,
      assets: [],
    });
    assert.equal(planned.catalog.plugins[0].version, "1.0.0");
    assert.deepEqual(planned.upload, ["widget-macos-arm64.tar.gz", "widget-macos-x64.tar.gz"]);
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
});

test("packaging a plugin for an unsupported system leaves a marker", () => {
  const root = mkdtempSync(join(tmpdir(), "pixo-plugin-pack-"));
  try {
    writeReleasePlugin(root, "widget", "1.0.0", 10);
    const out = join(root, "out");
    assert.deepEqual(packPlugins({ root, system: "linux", arch: "amd64", out, ids: ["widget"] }), ["none-linux-amd64"]);
    assert.equal(readFileSync(join(out, "none-linux-amd64"), "utf8"), "");
    assert.throws(() => packPlugins({ root, system: "macos", arch: "arm64", out, ids: ["missing"] }), /Unknown plugin/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("catalog rejects a tag that is not a release or the plugins prerelease", () => {
  const root = mkdtempSync(join(tmpdir(), "pixo-plugin-tag-"));
  try {
    const archives = join(root, "archives");
    mkdirSync(archives);
    writeReleasePlugin(root, "widget", "1.0.0", 10);
    writeGzip(archives, "widget-macos-arm64.tar.gz", "arm");
    writeGzip(archives, "widget-macos-x64.tar.gz", "intel");
    assert.throws(() => buildCatalog({ root, repo: "Denxuan/Pixo", tag: "1.2.3", archivesDir: archives }), /Invalid tag/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function writeReleasePlugin(root, id, version, order) {
  const dir = join(root, "plugins", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "Cargo.toml"), `[package]\nname = "pixo-${id}"\n`);
  writeFileSync(join(dir, "plugin.json"), JSON.stringify({
    manifestVersion: 1,
    name: id,
    displayName: { "zh-CN": id, en: id },
    description: { "zh-CN": "说明", en: "Description" },
    version,
    order,
    engines: { pixo: "^1.0.0" },
    platforms: ["macos"],
    main: { macos: `libpixo_${id}.dylib` },
    browser: "ui.js",
    permissions: ["path:appdata"],
    process: [],
    contributes: { views: [{ id, icon: "ApiOutlined", category: { id: "tools", "zh-CN": "工具", en: "Tools" } }] },
  }));
}

function writeGzip(dir, name, body) {
  writeFileSync(join(dir, name), gzipSync(body));
}
