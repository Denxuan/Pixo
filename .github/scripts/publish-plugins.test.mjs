import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { realpathSync, copyFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCatalog, packageablePlugins, requiredArchiveNames } from "./package-plugins.mjs";

// Exercise the real release scripts against isolated fixtures, regardless of the workspace contents.
const root = realpathSync(mkdtempSync(join(tmpdir(), "pixo-release-fixtures-")));
after(() => rmSync(root, { recursive: true, force: true }));
const scriptDir = join(root, ".github", "scripts");
mkdirSync(scriptDir, { recursive: true });
for (const script of ["publish-plugins.sh", "package-plugins.mjs", "plugin-signatures.mjs"]) {
  copyFileSync(new URL(script, import.meta.url), join(scriptDir, script));
}
const publishScript = join(scriptDir, "publish-plugins.sh");
for (const [order, name] of ["primary", "secondary"].entries()) {
  const dir = join(root, "plugins", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "Cargo.toml"), "[package]\n");
  writeFileSync(join(dir, "plugin.json"), JSON.stringify({
    manifestVersion: 1, name, order, version: "1.0.0", engines: { pixo: "^1.0.0" },
    displayName: { "zh-CN": name, en: name }, description: { "zh-CN": name, en: name },
    main: "libfixture.dylib", browser: "ui.js", platforms: ["macos"], permissions: [], process: [],
  }));
}
const copyScript = new URL("./copy-plugin-catalog.sh", import.meta.url).pathname;

const fakeGh = `#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.GH_LOG, JSON.stringify(args) + "\\n");
const mode = process.env.GH_MODE;
const text = args.join(" ");
function die(message) {
  process.stderr.write(message + "\\n");
  process.exit(1);
}
if (text.startsWith("release view plugins")) {
  if (mode === "plugins-missing" || mode === "copy-missing" || mode === "copy-stable-error") die("release not found");
  if (mode === "view-error" || mode === "copy-view-error") die("HTTP 500");
  const assets = process.env.GH_ASSETS ? JSON.parse(process.env.GH_ASSETS) : [];
  process.stdout.write(JSON.stringify({ assets: assets.map((name) => ({ name })) }));
  process.exit(0);
}
if (text.startsWith("release view")) {
  process.stdout.write(JSON.stringify({ isPrerelease: false, tagName: "v1.2.3" }));
  process.exit(0);
}
if (text.startsWith("release download")) {
  if (mode === "copy-stable-error") die("HTTP 500");
  const dir = args[args.indexOf("-D") + 1];
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(process.env.GH_FIXTURE, path.join(dir, "plugins.json"));
  process.exit(0);
}
if (text.startsWith("release create") || text.startsWith("release upload") || text.startsWith("release edit") || text.startsWith("release delete-asset")) {
  process.exit(0);
}
die("unexpected gh command: " + text);
`;

function prepare({ mode, fixture, assets }) {
  const cwd = mkdtempSync(join(tmpdir(), "pixo-publish-"));
  const bin = join(cwd, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), fakeGh);
  chmodSync(join(bin, "gh"), 0o755);
  return {
    cwd,
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      PLUGIN: "primary",
      GITHUB_REPOSITORY: "Denxuan/Pixo",
      GH_MODE: mode,
      GH_LOG: join(cwd, "gh.log"),
      GH_FIXTURE: fixture ?? "",
      GH_ASSETS: assets ? JSON.stringify(assets) : "",
    },
  };
}

function run(script, options) {
  const setup = prepare(options);
  const result = spawnSync("bash", [script, ...(options.args ?? [])], {
    cwd: setup.cwd,
    encoding: "utf8",
    env: setup.env,
  });
  result.cwd = setup.cwd;
  return result;
}

function calls(cwd) {
  const text = readFileSync(join(cwd, "gh.log"), "utf8").trim();
  return text ? text.split("\n").map((line) => JSON.parse(line)) : [];
}

function finish(result) {
  rmSync(result.cwd, { recursive: true, force: true });
}

function selectedArchives(dir, body) {
  mkdirSync(dir, { recursive: true });
  const manifest = JSON.parse(readFileSync(join(root, "plugins", "primary", "plugin.json"), "utf8"));
  for (const name of requiredArchiveNames(manifest)) writeFileSync(join(dir, name), gzipSync(`${body}:${name}`));
}

function stableCatalog() {
  const archives = mkdtempSync(join(tmpdir(), "pixo-stable-catalog-"));
  try {
    for (const id of packageablePlugins(root)) {
      const manifest = JSON.parse(readFileSync(join(root, "plugins", id, "plugin.json"), "utf8"));
      for (const name of requiredArchiveNames(manifest)) writeFileSync(join(archives, name), gzipSync(`stable:${name}`));
    }
    return buildCatalog({ root, repo: "Denxuan/Pixo", tag: "v1.2.3", archivesDir: archives });
  } finally {
    rmSync(archives, { recursive: true, force: true });
  }
}

function uploaded(args) {
  return args.some((arg) => arg === "upload" || arg === "create");
}

test("a missing plugins release keeps plugins from the latest stable catalog", () => {
  const previous = stableCatalog();
  const kept = previous.plugins.filter((plugin) => plugin.name !== "primary").map((plugin) => structuredClone(plugin));
  previous.plugins.find((plugin) => plugin.name === "primary").version = "0.0.1";
  const fixtureDir = mkdtempSync(join(tmpdir(), "pixo-fixture-"));
  const fixture = join(fixtureDir, "plugins.json");
  writeFileSync(fixture, JSON.stringify(previous));
  const setup = prepare({ mode: "plugins-missing", fixture });
  try {
    selectedArchives(join(setup.cwd, "plugin-assets"), "new");
    const published = spawnSync("bash", [publishScript], { cwd: setup.cwd, encoding: "utf8", env: setup.env });
    assert.equal(published.status, 0, published.stderr);
    const catalog = JSON.parse(readFileSync(join(setup.cwd, "plugins.json"), "utf8"));
    for (const plugin of kept) {
      assert.deepEqual(catalog.plugins.find((item) => item.name === plugin.name), plugin);
    }
    const seen = calls(setup.cwd);
    const create = seen.find((args) => args[1] === "create");
    assert.ok(create);
    assert.equal(create.includes("--prerelease"), true);
    assert.equal(create.includes("--latest=false"), true);
    assert.equal(create.some((arg) => arg.includes("secondary-")), false);
    assert.equal(seen.some((args) => args[1] === "upload" && args[2] === "plugins"), false);
    assert.ok(seen.some((args) => args[1] === "upload" && args[2] === "v1.2.3" && args.includes("--clobber")));
  } finally {
    rmSync(setup.cwd, { recursive: true, force: true });
    rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test("a plugins release lookup error does not upload", () => {
  const result = run(publishScript, { mode: "view-error" });
  try {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /HTTP 500/);
    assert.equal(calls(result.cwd).some(uploaded), false);
  } finally {
    finish(result);
  }
});

test("a same-version archive change does not upload", () => {
  const previous = stableCatalog();
  const fixtureDir = mkdtempSync(join(tmpdir(), "pixo-fixture-"));
  const fixture = join(fixtureDir, "plugins.json");
  writeFileSync(fixture, JSON.stringify(previous));
  const setup = prepare({ mode: "plugins-present", fixture });
  try {
    selectedArchives(join(setup.cwd, "plugin-assets"), "changed");
    const published = spawnSync("bash", [publishScript], { cwd: setup.cwd, encoding: "utf8", env: setup.env });
    assert.notEqual(published.status, 0);
    assert.match(published.stderr, /bump plugin.json version/);
    assert.equal(calls(setup.cwd).some(uploaded), false);
  } finally {
    rmSync(setup.cwd, { recursive: true, force: true });
    rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test("a missing archive does not upload", () => {
  const fixtureDir = mkdtempSync(join(tmpdir(), "pixo-fixture-"));
  const fixture = join(fixtureDir, "plugins.json");
  writeFileSync(fixture, JSON.stringify({ manifestVersion: 1, plugins: [] }));
  const setup = prepare({ mode: "plugins-present", fixture });
  try {
    selectedArchives(join(setup.cwd, "plugin-assets"), "partial");
    rmSync(join(setup.cwd, "plugin-assets", "primary-macos-x64.tar.gz"));
    const published = spawnSync("bash", [publishScript], { cwd: setup.cwd, encoding: "utf8", env: setup.env });
    assert.notEqual(published.status, 0);
    assert.match(published.stderr, /Missing plugin archive/);
    assert.equal(calls(setup.cwd).some(uploaded), false);
  } finally {
    rmSync(setup.cwd, { recursive: true, force: true });
    rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test("plugin publish deletes only archives that are on the plugins release", () => {
  const previous = stableCatalog();
  previous.plugins.find((plugin) => plugin.name === "primary").version = "0.0.1";
  previous.plugins.push({
    name: "gone",
    version: "1.0.0",
    order: 90,
    downloads: {
      "macos-arm64": {
        url: "https://github.com/Denxuan/Pixo/releases/download/v1.2.3/gone-macos-arm64.tar.gz",
        sha256: "ab".repeat(32),
      },
    },
  });
  const fixtureDir = mkdtempSync(join(tmpdir(), "pixo-fixture-"));
  const fixture = join(fixtureDir, "plugins.json");
  writeFileSync(fixture, JSON.stringify(previous));
  const setup = prepare({ mode: "plugins-present", fixture, assets: ["secondary-macos-arm64.tar.gz", "orphan-macos-arm64.tar.gz"] });
  try {
    selectedArchives(join(setup.cwd, "plugin-assets"), "kept");
    const published = spawnSync("bash", [publishScript], { cwd: setup.cwd, encoding: "utf8", env: setup.env });
    assert.equal(published.status, 0, published.stderr);
    const deleted = calls(setup.cwd).filter((args) => args[1] === "delete-asset").map((args) => args[3]);
    assert.deepEqual(deleted, ["orphan-macos-arm64.tar.gz"]);
  } finally {
    rmSync(setup.cwd, { recursive: true, force: true });
    rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test("an app release stops when the plugins catalog cannot be read", () => {
  const result = run(copyScript, { mode: "copy-view-error", args: ["release-assets"] });
  try {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /HTTP 500/);
    assert.equal(existsSync(join(result.cwd, "release-assets", "plugins.json")), false);
  } finally {
    finish(result);
  }
});

test("an app release keeps the previous catalog when the plugins release does not exist yet", () => {
  const fixtureDir = mkdtempSync(join(tmpdir(), "pixo-fixture-"));
  const fixture = join(fixtureDir, "plugins.json");
  writeFileSync(fixture, "{\"manifestVersion\":1}\\n");
  const result = run(copyScript, { mode: "copy-missing", fixture, args: ["release-assets"] });
  try {
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(join(result.cwd, "release-assets", "plugins.json"), "utf8"), "{\"manifestVersion\":1}\\n");
  } finally {
    finish(result);
    rmSync(fixtureDir, { recursive: true, force: true });
  }
});

test("an app release stops when copying the previous catalog fails", () => {
  const result = run(copyScript, { mode: "copy-stable-error", args: ["release-assets"] });
  try {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /HTTP 500/);
    assert.equal(existsSync(join(result.cwd, "release-assets", "plugins.json")), false);
  } finally {
    finish(result);
  }
});
