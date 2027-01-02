import { signDownloads } from "./plugin-signatures.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { arch as hostArch, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MAX_BYTES = 80 * 1024 * 1024;
const PERMISSIONS = ["dialog:allow-open", "path:appdata", "opener:allow-reveal-item-in-dir", "opener:allow-open-url"];

export const RELEASE_ARCHES = {
  macos: ["arm64", "x64"],
  linux: ["amd64", "arm64"],
  windows: ["x64", "arm64"],
};

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export function packageablePlugins(root) {
  return pluginDirs(root).filter((name) => existsSync(join(root, "plugins", name, "Cargo.toml")));
}

export function unpackagedPlugins(root) {
  return pluginDirs(root).filter((name) => !existsSync(join(root, "plugins", name, "Cargo.toml")));
}

function pluginDirs(root) {
  const dir = join(root, "plugins");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, "plugin.json")))
    .map((entry) => entry.name)
    .sort();
}

export function archiveName(id, system, arch) {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) throw new Error(`Invalid plugin id: ${id}`);
  if (!RELEASE_ARCHES[system]?.includes(arch)) throw new Error(`Unknown target: ${system} ${arch}`);
  return `${id}-${system}-${arch}.tar.gz`;
}

export function requiredArchiveNames(manifest) {
  const names = [];
  for (const system of manifest.platforms) {
    const arches = RELEASE_ARCHES[system];
    if (!arches) throw new Error(`Unknown platform ${system} for ${manifest.name}`);
    for (const arch of arches) names.push(archiveName(manifest.name, system, arch));
  }
  return names;
}

export function nativeLibrary(manifest, system) {
  const main = manifest.main;
  const name = typeof main === "string" ? main : main?.[system];
  const suffix = system === "macos" ? ".dylib" : system === "linux" ? ".so" : ".dll";
  if (typeof name !== "string" || name.includes("/") || name.includes("\\") || !name.endsWith(suffix)) {
    throw new Error(`${manifest.name} has no ${system} library name`);
  }
  return name;
}

export function buildCatalog({ root, repo, tag, archivesDir }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`Invalid repository: ${repo}`);
  if (!/^(plugins|v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*))$/.test(tag)) throw new Error(`Invalid tag: ${tag}`);
  const archives = readdirSync(archivesDir).filter((name) => !name.startsWith(".")).sort();
  const plugins = packageablePlugins(root);
  const expected = new Map();
  const manifests = new Map();
  for (const id of plugins) {
    const manifest = readManifest(join(root, "plugins", id, "plugin.json"), id);
    manifests.set(id, manifest);
    for (const name of requiredArchiveNames(manifest)) expected.set(name, id);
  }
  for (const name of archives) {
    if (!expected.has(name)) throw new Error(`Unexpected plugin archive: ${name}`);
  }
  for (const name of expected.keys()) {
    if (!archives.includes(name)) throw new Error(`Missing plugin archive: ${name}`);
  }
  const downloads = new Map();
  for (const name of archives) {
    const bytes = readFileSync(join(archivesDir, name));
    if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw new Error(`${name} is not a gzip archive`);
    if (bytes.length > MAX_BYTES) throw new Error(`${name} is larger than 80MB`);
    const id = expected.get(name);
    const key = name.slice(id.length + 1, -".tar.gz".length);
    const list = downloads.get(id) ?? [];
    list.push({
      key,
      url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    downloads.set(id, list);
  }
  const entries = plugins.map((id) => catalogEntry(manifests.get(id), downloads.get(id) ?? []));
  entries.sort((left, right) => left.order - right.order || left.name.localeCompare(right.name));
  return { manifestVersion: 1, plugins: entries };
}

function catalogEntry(manifest, files) {
  const downloads = {};
  for (const file of [...files].sort((left, right) => left.key.localeCompare(right.key))) {
    downloads[file.key] = { url: file.url, sha256: file.sha256 };
  }
  const view = manifest.contributes?.views?.[0];
  return {
    name: manifest.name,
    displayName: manifest.displayName,
    description: manifest.description,
    version: manifest.version,
    engines: manifest.engines,
    platforms: manifest.platforms,
    order: manifest.order,
    permissions: manifest.permissions,
    process: manifest.process,
    ...(typeof view?.icon === "string" ? { icon: view.icon } : {}),
    ...(validCategory(view?.category) ? { category: view.category } : {}),
    downloads,
  };
}

const RELEASE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const RELEASE_ASSET = /^[a-z][a-z0-9-]{0,31}-(macos|linux|windows)-(arm64|x64|amd64)\.tar\.gz$/;

function parseRelease(version) {
  if (!RELEASE_VERSION.test(version)) return null;
  return version.split(".").map((part) => Number(part));
}

function isNewerRelease(current, latest) {
  const next = parseRelease(latest);
  if (!next) return false;
  const previous = parseRelease(current);
  if (!previous) return true;
  for (let index = 0; index < next.length; index += 1) {
    if (next[index] !== previous[index]) return next[index] > previous[index];
  }
  return false;
}

function sameRelease(left, right) {
  const current = parseRelease(left);
  const latest = parseRelease(right);
  return Boolean(current && latest && current.every((part, index) => part === latest[index]));
}

function archiveBasename(url) {
  return String(url).split("?")[0].split("/").pop();
}

function sameDownloads(previous, files) {
  const keys = Object.keys(previous ?? {}).sort();
  const nextKeys = files.map((file) => file.key).sort();
  if (keys.join("\n") !== nextKeys.join("\n")) return false;
  return files.every((file) => previous[file.key]?.sha256 === file.sha256);
}

export function planPluginRelease({ root, repo, previous, selected, archivesDir, assets = [] }) {
  if (repo !== "Denxuan/Pixo") throw new Error(`Refusing to publish plugins from ${repo}`);
  const packageable = packageablePlugins(root);
  if (selected !== "all" && !packageable.includes(selected)) throw new Error(`Unknown plugin: ${selected}`);
  const selectedIds = selected === "all" ? packageable : [selected];
  const archives = readdirSync(archivesDir).filter((name) => name.endsWith(".tar.gz")).sort();
  const required = new Map();
  const manifests = new Map();
  for (const id of selectedIds) {
    const manifest = readManifest(join(root, "plugins", id, "plugin.json"), id);
    if (!parseRelease(manifest.version)) throw new Error(`${id} has an invalid version`);
    manifests.set(id, manifest);
    for (const name of requiredArchiveNames(manifest)) required.set(name, id);
  }
  for (const name of archives) {
    if (!required.has(name)) throw new Error(`Unexpected plugin archive: ${name}`);
  }
  for (const name of required.keys()) {
    if (!archives.includes(name)) throw new Error(`Missing plugin archive: ${name}`);
  }
  const previousPlugins = Array.isArray(previous?.plugins) ? previous.plugins : [];
  const previousByName = new Map(previousPlugins.map((item) => [item.name, item]));
  const upload = [];
  const selectedEntries = [];
  for (const id of selectedIds) {
    const manifest = manifests.get(id);
    const names = requiredArchiveNames(manifest);
    const files = names.map((name) => {
      const bytes = readFileSync(join(archivesDir, name));
      if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw new Error(`${name} is not a gzip archive`);
      return {
        key: name.slice(id.length + 1, -".tar.gz".length),
        url: `https://github.com/${repo}/releases/download/plugins/${name}`,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      };
    });
    const prior = previousByName.get(id);
    if (!prior || isNewerRelease(prior.version, manifest.version)) {
      selectedEntries.push(catalogEntry(manifest, files));
      upload.push(...names);
      continue;
    }
    if (sameRelease(prior.version, manifest.version) && sameDownloads(prior.downloads, files)) {
      selectedEntries.push(prior);
      continue;
    }
    throw new Error(`bump plugin.json version for ${id}`);
  }
  const kept = previousPlugins.filter((item) => packageable.includes(item.name) && !selectedIds.includes(item.name));
  const plugins = [...selectedEntries, ...kept].sort((left, right) => left.order - right.order || left.name.localeCompare(right.name));
  const referenced = new Set();
  for (const plugin of plugins) {
    for (const file of Object.values(plugin.downloads ?? {})) referenced.add(archiveBasename(file.url));
  }
  const removed = new Set();
  for (const plugin of previousPlugins) {
    if (plugins.includes(plugin)) continue;
    for (const file of Object.values(plugin.downloads ?? {})) {
      const name = archiveBasename(file.url);
      if (name && !referenced.has(name)) removed.add(name);
    }
  }
  for (const name of assets) {
    if (RELEASE_ASSET.test(name) && !referenced.has(name)) removed.add(name);
  }
  return { catalog: { manifestVersion: 1, plugins }, upload: [...upload].sort(), delete: [...removed].sort() };
}

function readManifest(path, id) {
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  if (manifest.manifestVersion !== 1) throw new Error(`${id} manifestVersion must be 1`);
  if (manifest.name !== id) throw new Error(`${id} manifest name is ${manifest.name}`);
  if (typeof manifest.version !== "string" || manifest.version.length === 0 || manifest.version.length > 32) {
    throw new Error(`${id} has an invalid version`);
  }
  if (!engineMatches(manifest.engines)) throw new Error(`${id} does not target Pixo 1`);
  if (!Number.isInteger(manifest.order) || manifest.order < 0 || manifest.order > 100000) {
    throw new Error(`${id} needs an integer order`);
  }
  if (!Array.isArray(manifest.platforms) || manifest.platforms.length === 0 || !unique(manifest.platforms)) {
    throw new Error(`${id} has invalid platforms`);
  }
  if (manifest.platforms.some((system) => !RELEASE_ARCHES[system])) throw new Error(`${id} has an unknown platform`);
  if (!localized(manifest.displayName) || !localized(manifest.description)) throw new Error(`${id} needs zh-CN and en text`);
  if (!Array.isArray(manifest.permissions) || !unique(manifest.permissions) || manifest.permissions.some((item) => !PERMISSIONS.includes(item))) {
    throw new Error(`${id} has an unknown permission`);
  }
  if (!Array.isArray(manifest.process) || !unique(manifest.process) || manifest.process.some((item) => !validProcess(item))) {
    throw new Error(`${id} has an invalid process name`);
  }
  if (typeof manifest.browser !== "string" || !manifest.browser.endsWith(".js") || manifest.browser.includes("/") || manifest.browser.includes("\\")) {
    throw new Error(`${id} has an invalid browser entry`);
  }
  const views = manifest.contributes?.views;
  if (views !== undefined && (!Array.isArray(views) || views.length !== 1 || !validIcon(views[0]?.icon) || !validCategory(views[0]?.category))) {
    throw new Error(`${id} needs one view with an Ant Design icon and a category`);
  }
  return manifest;
}

function validCategory(category) {
  return category
    && typeof category.id === "string"
    && /^[a-z][a-z0-9-]{0,31}$/.test(category.id)
    && validCategoryLabel(category["zh-CN"])
    && validCategoryLabel(category.en);
}

function validCategoryLabel(text) {
  return typeof text === "string" && text.trim().length > 0 && [...text].length <= 24 && !/[\u0000-\u001f]/.test(text);
}

function validIcon(icon) {
  return typeof icon === "string"
    && icon.length <= 64
    && /^[A-Z][A-Za-z0-9]+$/.test(icon)
    && ["Outlined", "Filled", "TwoTone"].some((suffix) => icon.length > suffix.length && icon.endsWith(suffix));
}

function engineMatches(engines) {
  const text = typeof engines?.pixo === "string" ? engines.pixo.trim().replace(/^[\^~]/, "") : "";
  const major = text.split(".")[0];
  return major === "1" && text.length > 0 && /^[0-9.]+$/.test(text);
}

function localized(value) {
  return typeof value?.["zh-CN"] === "string" && value["zh-CN"].length > 0 && typeof value.en === "string" && value.en.length > 0;
}

function unique(items) {
  return new Set(items).size === items.length;
}

function validProcess(name) {
  return typeof name === "string"
    && name.length > 0
    && name.length <= 32
    && !name.includes("/")
    && !name.includes("\\")
    && /^[A-Za-z0-9._-]+$/.test(name);
}

export function packPlugins({ root, system, arch, out, ids }) {
  if (!RELEASE_ARCHES[system]?.includes(arch)) throw new Error(`Unknown target: ${system} ${arch}`);
  const packageable = packageablePlugins(root);
  if (ids) {
    for (const id of ids) {
      if (!packageable.includes(id)) throw new Error(`Unknown plugin: ${id}`);
    }
  }
  const selected = packageable.filter((id) => {
    if (ids && !ids.includes(id)) return false;
    const manifest = JSON.parse(readFileSync(join(root, "plugins", id, "plugin.json"), "utf8"));
    return Array.isArray(manifest.platforms) && manifest.platforms.includes(system);
  });
  if (selected.length === 0) {
    if (!ids) throw new Error(`No plugins to package for ${system}`);
    mkdirSync(out, { recursive: true });
    const marker = `none-${system}-${arch}`;
    writeFileSync(join(out, marker), "");
    return [marker];
  }
  const native = system === "macos" ? null : arch === "amd64" ? "x64" : arch;
  if (native && hostArch() !== native) throw new Error(`Refusing to package ${system} ${arch} on ${hostArch()}`);
  const skipped = unpackagedPlugins(root);
  if (skipped.length > 0) console.log(`Skipping plugins without a native crate: ${skipped.join(", ")}`);
  mkdirSync(out, { recursive: true });
  const written = [];
  for (const id of selected) {
    const pluginDir = join(root, "plugins", id);
    const manifest = readManifest(join(pluginDir, "plugin.json"), id);
    buildUi(root, pluginDir);
    const releaseDir = cargoBuild(root, pluginDir, system, arch);
    const library = nativeLibrary(manifest, system);
    const ui = join(pluginDir, "target", "ui", manifest.browser);
    const binary = join(releaseDir, library);
    if (!existsSync(ui)) throw new Error(`Missing ${ui}`);
    if (!existsSync(binary)) throw new Error(`Missing ${binary}`);
    const dest = join(out, archiveName(id, system, arch));
    writeArchive([
      ["plugin.json", join(pluginDir, "plugin.json")],
      [manifest.browser, ui],
      [library, binary],
    ], dest);
    written.push(basename(dest));
  }
  return written.sort();
}

function buildUi(root, pluginDir) {
  const viteBin = join(root, "node_modules/vite/bin/vite.js");
  const result = spawnSync(process.execPath, [viteBin, "build", "--config", join(pluginDir, "vite.config.ts")], {
    cwd: pluginDir,
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function cargoBuild(root, pluginDir, system, arch) {
  const targetDir = join(root, "src-tauri", "target");
  const triple = system === "macos" ? (arch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin") : "";
  const args = ["build", "--release", "--manifest-path", join(pluginDir, "Cargo.toml")];
  if (triple) args.push("--target", triple);
  const result = spawnSync("cargo", args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, CARGO_TARGET_DIR: targetDir },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
  return triple ? join(targetDir, triple, "release") : join(targetDir, "release");
}

function writeArchive(files, dest) {
  const stage = mkdtempSync(join(tmpdir(), "pixo-plugin-"));
  try {
    for (const [name, source] of files) cpSync(source, join(stage, name));
    // macOS bsdtar otherwise adds AppleDouble entries for extended attributes.
    const result = spawnSync("tar", ["-czf", dest, "-C", stage, ...files.map(([name]) => name).sort()], {
      stdio: "inherit",
      env: { ...process.env, COPYFILE_DISABLE: "1" },
    });
    if (result.status !== 0) process.exit(result.status ?? 1);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  const size = statSync(dest).size;
  if (size === 0 || size > MAX_BYTES) throw new Error(`${basename(dest)} is ${size} bytes`);
}

function writeNameList(path, names) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, names.length > 0 ? `${names.join("\n")}\n` : "");
}

function argValue(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1 || argv[index + 1] === undefined) throw new Error(`Missing ${name}`);
  return argv[index + 1];
}

function main(argv) {
  const command = argv[0];
  if (command === "pack") {
    const plugin = argv.includes("--plugin") ? argValue(argv, "--plugin") : undefined;
    const names = packPlugins({
      root: repoRoot,
      system: argValue(argv, "--system"),
      arch: argValue(argv, "--arch"),
      out: argValue(argv, "--out"),
      ids: plugin && plugin !== "all" ? [plugin] : undefined,
    });
    process.stdout.write(`${names.join("\n")}\n`);
    return;
  }
  if (command === "validate") {
    const repo = argValue(argv, "--repo");
    const plugin = argValue(argv, "--plugin");
    if (repo !== "Denxuan/Pixo") throw new Error(`Refusing to publish plugins from ${repo}`);
    if (plugin !== "all" && !packageablePlugins(repoRoot).includes(plugin)) throw new Error(`Unknown plugin: ${plugin}`);
    return;
  }
  if (command === "release") {
    const previousPath = argValue(argv, "--previous");
    const assetsPath = argValue(argv, "--assets");
    const previous = existsSync(previousPath) ? JSON.parse(readFileSync(previousPath, "utf8")) : null;
    const assets = existsSync(assetsPath) ? readFileSync(assetsPath, "utf8").split(/\r?\n/).filter((line) => line.length > 0) : [];
    const result = planPluginRelease({
      root: repoRoot,
      repo: argValue(argv, "--repo"),
      previous,
      selected: argValue(argv, "--plugin"),
      archivesDir: argValue(argv, "--archives"),
      assets,
    });
    const out = argValue(argv, "--out");
    mkdirSync(dirname(out), { recursive: true });
    signDownloads(result.catalog, argValue(argv, "--plugin"), process.env.PIXO_PLUGIN_SIGNING_KEY, process.env.PIXO_PLUGIN_PUBLIC_KEY);
    writeFileSync(out, `${JSON.stringify(result.catalog, null, 2)}\n`);
    writeNameList(argValue(argv, "--upload-list"), result.upload);
    writeNameList(argValue(argv, "--delete-list"), result.delete);
    return;
  }
  if (command === "catalog") {
    const document = buildCatalog({
      root: repoRoot,
      repo: argValue(argv, "--repo"),
      tag: argValue(argv, "--tag"),
      archivesDir: argValue(argv, "--archives"),
    });
    const out = argValue(argv, "--out");
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(document, null, 2)}\n`);
    return;
  }
  throw new Error("Usage: package-plugins.mjs <pack|catalog|validate|release> ...");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2));
}
