import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { archiveName, buildCatalog, packageablePlugins, requiredArchiveNames, unpackagedPlugins } from "./package-plugins.mjs";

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
    assert.deepEqual(packageablePlugins(root), ["brew", "docker", "ssh"]);
    assert.deepEqual(unpackagedPlugins(root), []);
    for (const id of packageablePlugins(root)) {
      const manifest = JSON.parse(readFileSync(join(root, "plugins", id, "plugin.json"), "utf8"));
      for (const name of requiredArchiveNames(manifest)) writeFileSync(join(archives, name), gzipSync(name));
    }
    const catalog = buildCatalog({ root, repo: "Denxuan/Pixo", tag: "v0.1.6", archivesDir: archives });
    assert.deepEqual(catalog.plugins.map((plugin) => plugin.name), ["ssh", "docker", "brew"]);
    assert.equal(Object.keys(catalog.plugins[0].downloads).length, 6);
    assert.equal(Object.keys(catalog.plugins[1].downloads).length, 6);
    assert.deepEqual(Object.keys(catalog.plugins[2].downloads), ["macos-arm64", "macos-x64"]);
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
