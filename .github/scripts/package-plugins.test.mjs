import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { archiveName, buildCatalog, packageablePlugins, packPlugins, planPluginRelease, requiredArchiveNames, unpackagedPlugins } from "./package-plugins.mjs";

const manifest = {
  manifestVersion: 1,
  name: "ssh",
  displayName: { "zh-CN": "SSH", en: "SSH" },
  description: { "zh-CN": "终端", en: "Terminal" },
  version: "1.0.0",
  order: 10,
  engines: { pixo: "^1.0.0" },
  platforms: ["macos"],
  main: { macos: "libpixo_ssh.dylib" },
  browser: "ui.js",
  permissions: ["path:appdata"],
  process: [],
};

test("plugin archives are named by id, system, and architecture", () => {
  assert.equal(archiveName("ssh", "macos", "arm64"), "ssh-macos-arm64.tar.gz");
  assert.equal(archiveName("brew", "macos", "x64"), "brew-macos-x64.tar.gz");
  assert.deepEqual(requiredArchiveNames({ name: "ssh", platforms: ["linux", "windows"] }), [
    "ssh-linux-amd64.tar.gz",
    "ssh-linux-arm64.tar.gz",
    "ssh-windows-x64.tar.gz",
    "ssh-windows-arm64.tar.gz",
  ]);
  assert.throws(() => archiveName("ssh", "linux", "x64"), /Unknown target/);
});

test("catalog points each architecture at its own release archive", () => {
  const root = mkdtempSync(join(tmpdir(), "pixo-plugin-catalog-"));
  try {
    const plugin = join(root, "plugins", "ssh");
    const archives = join(root, "archives");
    mkdirSync(plugin, { recursive: true });
    mkdirSync(join(root, "plugins", "docker"), { recursive: true });
    mkdirSync(archives);
    writeFileSync(join(plugin, "plugin.json"), JSON.stringify(manifest));
    writeFileSync(join(plugin, "Cargo.toml"), "[package]\nname = \"pixo-ssh\"\n");
    writeFileSync(join(root, "plugins", "docker", "plugin.json"), JSON.stringify({ ...manifest, name: "docker", order: 20 }));
    const arm = gzipSync("arm");
    const intel = gzipSync("intel");
    writeFileSync(join(archives, "ssh-macos-arm64.tar.gz"), arm);
    writeFileSync(join(archives, "ssh-macos-x64.tar.gz"), intel);
    const catalog = buildCatalog({ root, repo: "Denxuan/Pixo", tag: "v1.2.3", archivesDir: archives });
    assert.deepEqual(packageablePlugins(root), ["ssh"]);
    assert.deepEqual(unpackagedPlugins(root), ["docker"]);
    assert.equal(catalog.manifestVersion, 1);
    assert.equal(catalog.plugins.length, 1);
    assert.equal(catalog.plugins[0].order, 10);
    assert.equal(catalog.plugins[0].downloads["macos-arm64"].sha256, createHash("sha256").update(arm).digest("hex"));
    assert.equal(
      catalog.plugins[0].downloads["macos-x64"].url,
      "https://github.com/Denxuan/Pixo/releases/download/v1.2.3/ssh-macos-x64.tar.gz",
    );
    writeFileSync(join(archives, "notes.tar.gz"), gzipSync("notes"));
    assert.throws(() => buildCatalog({ root, repo: "Denxuan/Pixo", tag: "v1.2.3", archivesDir: archives }), /Unexpected plugin archive: notes.tar.gz/);
    rmSync(join(archives, "notes.tar.gz"));
    rmSync(join(archives, "ssh-macos-x64.tar.gz"));
    assert.throws(() => buildCatalog({ root, repo: "Denxuan/Pixo", tag: "v1.2.3", archivesDir: archives }), /Missing plugin archive: ssh-macos-x64.tar.gz/);
    assert.throws(() => buildCatalog({ root, repo: "Denxuan/Pixo", tag: "1.2.3", archivesDir: archives }), /Invalid tag/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("current plugin manifests make a publishable catalog", () => {
  const root = resolve(".");
  const archives = mkdtempSync(join(tmpdir(), "pixo-plugin-repo-"));
  try {
    assert.deepEqual(packageablePlugins(root), ["api", "brew", "devtools", "docker", "notes", "sdk", "ssh"]);
    assert.deepEqual(unpackagedPlugins(root), []);
    for (const id of packageablePlugins(root)) {
      const manifest = JSON.parse(readFileSync(join(root, "plugins", id, "plugin.json"), "utf8"));
      for (const name of requiredArchiveNames(manifest)) writeFileSync(join(archives, name), gzipSync(name));
    }
    const catalog = buildCatalog({ root, repo: "Denxuan/Pixo", tag: "v0.1.6", archivesDir: archives });
    assert.deepEqual(catalog.plugins.map((plugin) => plugin.name), ["ssh", "docker", "brew", "api", "devtools", "notes", "sdk"]);
    assert.equal(Object.keys(catalog.plugins[0].downloads).length, 6);
    assert.equal(Object.keys(catalog.plugins[1].downloads).length, 6);
    assert.deepEqual(Object.keys(catalog.plugins[2].downloads), ["macos-arm64", "macos-x64"]);
    assert.equal(Object.keys(catalog.plugins[3].downloads).length, 6);
    assert.equal(Object.keys(catalog.plugins[4].downloads).length, 6);
    assert.equal(Object.keys(catalog.plugins[5].downloads).length, 6);
    assert.equal(Object.keys(catalog.plugins[6].downloads).length, 6);
    assert.match(catalog.plugins[0].downloads["linux-amd64"].url, /^https:\/\/github.com\/Denxuan\/Pixo\/releases\/download\/v0\.1\.6\/ssh-linux-amd64\.tar\.gz$/);
  } finally {
    rmSync(archives, { recursive: true, force: true });
  }
});

test("catalog rejects a manifest the app would refuse", () => {
  const root = mkdtempSync(join(tmpdir(), "pixo-plugin-bad-"));
  try {
    const plugin = join(root, "plugins", "ssh");
    const archives = join(root, "archives");
    mkdirSync(plugin, { recursive: true });
    mkdirSync(archives);
    writeFileSync(join(plugin, "Cargo.toml"), "");
    writeFileSync(join(plugin, "plugin.json"), JSON.stringify({ ...manifest, permissions: ["ssh:use"] }));
    writeFileSync(join(archives, "ssh-macos-arm64.tar.gz"), gzipSync("arm"));
    writeFileSync(join(archives, "ssh-macos-x64.tar.gz"), gzipSync("intel"));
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
    writeReleasePlugin(root, "ssh", "1.0.0", 10);
    writeReleasePlugin(root, "docker", "1.0.0", 20);
    writeGzip(archives, "ssh-macos-arm64.tar.gz", "ssh-arm-1");
    writeGzip(archives, "ssh-macos-x64.tar.gz", "ssh-intel-1");
    writeGzip(archives, "docker-macos-arm64.tar.gz", "docker-arm");
    writeGzip(archives, "docker-macos-x64.tar.gz", "docker-intel");
    const previous = buildCatalog({ root, repo: "Denxuan/Pixo", tag: "plugins", archivesDir: archives });
    assert.match(previous.plugins[0].downloads["macos-arm64"].url, /\/download\/plugins\//);
    rmSync(join(archives, "docker-macos-arm64.tar.gz"));
    rmSync(join(archives, "docker-macos-x64.tar.gz"));
    writeReleasePlugin(root, "ssh", "1.1.0", 10);
    writeGzip(archives, "ssh-macos-arm64.tar.gz", "ssh-arm-2");
    writeGzip(archives, "ssh-macos-x64.tar.gz", "ssh-intel-2");
    const planned = planPluginRelease({
      root,
      repo: "Denxuan/Pixo",
      previous,
      selected: "ssh",
      archivesDir: archives,
      assets: [],
    });
    const docker = planned.catalog.plugins.find((plugin) => plugin.name === "docker");
    assert.deepEqual(docker, previous.plugins.find((plugin) => plugin.name === "docker"));
    assert.match(planned.catalog.plugins.find((plugin) => plugin.name === "ssh").downloads["macos-arm64"].url, /^https:\/\/github.com\/Denxuan\/Pixo\/releases\/download\/plugins\/ssh-macos-/);
    assert.match(planned.catalog.plugins.find((plugin) => plugin.name === "ssh").downloads["macos-x64"].url, /^https:\/\/github.com\/Denxuan\/Pixo\/releases\/download\/plugins\/ssh-macos-/);
    assert.deepEqual(planned.upload, ["ssh-macos-arm64.tar.gz", "ssh-macos-x64.tar.gz"]);
    assert.deepEqual(planned.delete, []);

    const again = planPluginRelease({
      root,
      repo: "Denxuan/Pixo",
      previous: planned.catalog,
      selected: "ssh",
      archivesDir: archives,
      assets: [],
    });
    assert.deepEqual(again.upload, []);
    assert.deepEqual(again.delete, []);
    assert.deepEqual(again.catalog.plugins.find((plugin) => plugin.name === "ssh"), planned.catalog.plugins.find((plugin) => plugin.name === "ssh"));

    const withLinux = structuredClone(planned.catalog);
    const ssh = withLinux.plugins.find((plugin) => plugin.name === "ssh");
    ssh.downloads["linux-amd64"] = {
      url: "https://github.com/Denxuan/Pixo/releases/download/plugins/ssh-linux-amd64.tar.gz",
      sha256: "ab".repeat(32),
    };
    writeReleasePlugin(root, "ssh", "1.2.0", 10);
    const dropped = planPluginRelease({
      root,
      repo: "Denxuan/Pixo",
      previous: withLinux,
      selected: "ssh",
      archivesDir: archives,
      assets: ["notes-macos-arm64.tar.gz", "plugins.json"],
    });
    assert.ok(dropped.delete.includes("ssh-linux-amd64.tar.gz"));
    assert.ok(dropped.delete.includes("notes-macos-arm64.tar.gz"));
    assert.equal(dropped.delete.includes("plugins.json"), false);

    writeReleasePlugin(root, "ssh", "1.0.0", 10);
    writeGzip(archives, "ssh-macos-arm64.tar.gz", "ssh-arm-changed");
    writeGzip(archives, "ssh-macos-x64.tar.gz", "ssh-intel-changed");
    assert.throws(() => planPluginRelease({
      root,
      repo: "Denxuan/Pixo",
      previous,
      selected: "ssh",
      archivesDir: archives,
      assets: [],
    }), /bump plugin.json version/);
    rmSync(join(archives, "ssh-macos-x64.tar.gz"));
    assert.throws(() => planPluginRelease({
      root,
      repo: "Denxuan/Pixo",
      previous,
      selected: "ssh",
      archivesDir: archives,
      assets: [],
    }), /Missing plugin archive/);
    assert.throws(() => planPluginRelease({
      root,
      repo: "other/Pixo",
      previous,
      selected: "ssh",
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
    writeReleasePlugin(fresh, "ssh", "1.0.0", 10);
    writeGzip(archives, "ssh-macos-arm64.tar.gz", "arm");
    writeGzip(archives, "ssh-macos-x64.tar.gz", "intel");
    const planned = planPluginRelease({
      root: fresh,
      repo: "Denxuan/Pixo",
      previous: null,
      selected: "ssh",
      archivesDir: archives,
      assets: [],
    });
    assert.equal(planned.catalog.plugins[0].version, "1.0.0");
    assert.deepEqual(planned.upload, ["ssh-macos-arm64.tar.gz", "ssh-macos-x64.tar.gz"]);
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
});

test("packaging a plugin for an unsupported system leaves a marker", () => {
  const root = mkdtempSync(join(tmpdir(), "pixo-plugin-pack-"));
  try {
    writeReleasePlugin(root, "ssh", "1.0.0", 10);
    const out = join(root, "out");
    assert.deepEqual(packPlugins({ root, system: "linux", arch: "amd64", out, ids: ["ssh"] }), ["none-linux-amd64"]);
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
    writeReleasePlugin(root, "ssh", "1.0.0", 10);
    writeGzip(archives, "ssh-macos-arm64.tar.gz", "arm");
    writeGzip(archives, "ssh-macos-x64.tar.gz", "intel");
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
