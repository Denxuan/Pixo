import { chmodSync, copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const VERSION = String.raw`(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)`;

const BUNDLE_PATTERNS = [
  { system: "linux", ext: "deb", re: new RegExp(String.raw`^pixo_(?<version>${VERSION})_(?<arch>amd64|arm64)\.deb$`) },
  { system: "linux", ext: "AppImage", re: new RegExp(String.raw`^pixo_(?<version>${VERSION})_(?<arch>amd64|arm64|aarch64)\.AppImage$`) },
  { system: "windows", ext: "exe", re: new RegExp(String.raw`^pixo_(?<version>${VERSION})_(?<arch>x64|arm64)-setup\.exe$`) },
  { system: "windows", ext: "msi", re: new RegExp(String.raw`^pixo_(?<version>${VERSION})_(?<arch>x64|arm64)_[A-Za-z0-9-]+\.msi$`) },
  { system: "macos", ext: "dmg", re: new RegExp(String.raw`^[Pp]ixo_(?<version>${VERSION})_(?<arch>aarch64|x64)\.dmg$`) },
];

const RELEASE_ARCH = {
  linux: { aarch64: "arm64" },
  macos: { aarch64: "arm64", x64: "x64" },
};

export const RELEASE_TARGETS = [
  ["macos", "arm64", "dmg"],
  ["macos", "x64", "dmg"],
  ["linux", "amd64", "deb"],
  ["linux", "amd64", "AppImage"],
  ["linux", "arm64", "deb"],
  ["linux", "arm64", "AppImage"],
  ["windows", "x64", "exe"],
  ["windows", "x64", "msi"],
  ["windows", "arm64", "exe"],
  ["windows", "arm64", "msi"],
];

export function macosCaskFilename(arch) {
  if (arch !== "arm64" && arch !== "x64") throw new Error(`Unknown macOS architecture: ${arch}`);
  return `pixo-macos-${arch}-#{version}.dmg`;
}

export function releaseFilename(system, arch, version, ext) {
  const known = RELEASE_TARGETS.some(([itemSystem, itemArch, itemExt]) => itemSystem === system && itemArch === arch && itemExt === ext);
  if (!known) throw new Error(`Unknown release target: ${system} ${arch} ${ext}`);
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw new Error(`Invalid version: ${version}`);
  return `pixo-${system}-${arch}-${version}.${ext}`;
}

export function parseBundleFilename(filename) {
  for (const pattern of BUNDLE_PATTERNS) {
    const match = pattern.re.exec(filename);
    if (!match?.groups) continue;
    const arch = RELEASE_ARCH[pattern.system]?.[match.groups.arch] ?? match.groups.arch;
    return { system: pattern.system, arch, version: match.groups.version, ext: pattern.ext };
  }
  return null;
}

function isBundlerTool(filename) {
  return /^linuxdeploy(?:-.+)?\.AppImage$/i.test(filename);
}

function walk(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(path));
    else if (entry.isFile()) found.push(path);
  }
  return found;
}

export function collectReleaseAssets({ system, arch, version, bundle, out }) {
  const expected = RELEASE_TARGETS
    .filter(([itemSystem, itemArch]) => itemSystem === system && itemArch === arch)
    .map(([itemSystem, itemArch, ext]) => releaseFilename(itemSystem, itemArch, version, ext));
  if (expected.length === 0) throw new Error(`Unknown release target: ${system} ${arch}`);

  const copied = new Map();
  const unrecognized = [];
  for (const path of walk(bundle)) {
    const filename = basename(path);
    const parsed = parseBundleFilename(filename);
    if (!parsed) {
      if (isBundlerTool(filename)) continue;
      if (/\.(deb|AppImage|exe|msi|dmg)$/.test(filename)) unrecognized.push(filename);
      continue;
    }
    if (parsed.system !== system || parsed.arch !== arch) {
      throw new Error(`Unexpected bundle ${filename} for ${system} ${arch}`);
    }
    if (parsed.version !== version) {
      throw new Error(`Bundle ${filename} has version ${parsed.version}, expected ${version}`);
    }
    const name = releaseFilename(parsed.system, parsed.arch, parsed.version, parsed.ext);
    if (copied.has(name)) throw new Error(`Duplicate bundle for ${name}`);
    copied.set(name, path);
  }
  if (unrecognized.length > 0) throw new Error(`Unrecognized bundle files: ${unrecognized.join(", ")}`);

  const missing = expected.filter((name) => !copied.has(name));
  if (missing.length > 0) {
    const found = [...copied.keys()].join(", ") || "none";
    throw new Error(`Missing release files: ${missing.join(", ")}. Found: ${found}`);
  }

  mkdirSync(out, { recursive: true });
  for (const [name, path] of copied) {
    const dest = join(out, name);
    copyFileSync(path, dest);
    if (name.endsWith(".AppImage")) chmodSync(dest, 0o755);
  }
  return [...copied.keys()].sort();
}

export function expectedReleaseFilenames(version) {
  return RELEASE_TARGETS.map(([system, arch, ext]) => releaseFilename(system, arch, version, ext)).sort();
}

export function expectReleaseAssets(dir, version) {
  const expected = expectedReleaseFilenames(version);
  const present = readdirSync(dir).filter((name) => !name.startsWith(".")).sort();
  if (present.join("\n") !== expected.join("\n")) {
    throw new Error(`Release assets do not match.\nExpected:\n${expected.join("\n")}\nFound:\n${present.join("\n")}`);
  }
}

function argValue(argv, name) {
  const index = argv.indexOf(name);
  if (index === -1 || argv[index + 1] === undefined) throw new Error(`Missing ${name}`);
  return argv[index + 1];
}

function main(argv) {
  const command = argv[0];
  if (command === "name") {
    process.stdout.write(`${releaseFilename(argValue(argv, "--system"), argValue(argv, "--arch"), argValue(argv, "--version"), argValue(argv, "--ext"))}\n`);
    return;
  }
  if (command === "collect") {
    const names = collectReleaseAssets({
      system: argValue(argv, "--system"),
      arch: argValue(argv, "--arch"),
      version: argValue(argv, "--version"),
      bundle: argValue(argv, "--bundle"),
      out: argValue(argv, "--out"),
    });
    process.stdout.write(`${names.join("\n")}\n`);
    return;
  }
  if (command === "expect") {
    expectReleaseAssets(argValue(argv, "--dir"), argValue(argv, "--version"));
    return;
  }
  throw new Error("Usage: release-assets.mjs <name|collect|expect> ...");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2));
}
