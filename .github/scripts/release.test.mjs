import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { collectReleaseAssets, expectReleaseAssets, macosCaskFilename, releaseFilename } from "./release-assets.mjs";

test("release tag writes its version into the project files", () => {
  const dir = mkdtempSync(join(tmpdir(), "pixo-version-"));
  try {
    const tauriDir = join(dir, "src-tauri");
    mkdirSync(tauriDir);
    writeFileSync(join(dir, "package.json"), '{\n  "name": "pixo",\n  "version": "0.0.1"\n}\n');
    writeFileSync(join(tauriDir, "tauri.conf.json"), '{\n  "productName": "pixo",\n  "version": "0.0.1"\n}\n');
    writeFileSync(join(tauriDir, "Cargo.toml"), '[package]\nname = "pixo"\nversion = "0.0.1"\n\n[dependencies]\nserde = { version = "1" }\n');
    writeFileSync(join(tauriDir, "Cargo.lock"), '[[package]]\nname = "pixo"\nversion = "0.0.1"\n');
    const script = resolve(".github/scripts/release-version.mjs");
    const run = (tag) => execFileSync(process.execPath, [script], {
      cwd: dir, env: { ...process.env, GITHUB_REF_NAME: tag }, stdio: "pipe",
    }).toString().trim();
    assert.equal(run("v1.4.0"), "1.4.0");
    assert.equal(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version, "1.4.0");
    assert.equal(JSON.parse(readFileSync(join(tauriDir, "tauri.conf.json"), "utf8")).version, "1.4.0");
    assert.match(readFileSync(join(tauriDir, "Cargo.toml"), "utf8"), /\[package\][\s\S]*?^version = "1\.4\.0"/m);
    assert.match(readFileSync(join(tauriDir, "Cargo.toml"), "utf8"), /serde = \{ version = "1" \}/);
    assert.match(readFileSync(join(tauriDir, "Cargo.lock"), "utf8"), /name = "pixo"\nversion = "1\.4\.0"/);
    writeFileSync(join(tauriDir, "Cargo.lock"), '[[package]]\r\nname = "pixo"\r\nversion = "0.0.1"\r\n');
    assert.equal(run("v1.5.0"), "1.5.0");
    assert.match(readFileSync(join(tauriDir, "Cargo.lock"), "utf8"), /name = "pixo"\r\nversion = "1\.5\.0"/);
    assert.throws(() => run("v1.2.3-rc1"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cask includes the actual archive checksum and release URL", () => {
  const dir = mkdtempSync(join(tmpdir(), "pixo-cask-"));
  try {
    const arm = join(dir, "arm.dmg");
    const intel = join(dir, "intel.dmg");
    writeFileSync(arm, "arm archive");
    writeFileSync(intel, "intel archive");
    const script = resolve(".github/scripts/generate-cask.mjs");
    execFileSync(process.execPath, [script, "1.2.3", "owner/Pixo", arm, intel], { cwd: dir });
    const cask = readFileSync(join(dir, "Casks/pixo.rb"), "utf8");
    assert.ok(cask.includes('app "Pixo.app"'));
    assert.ok(cask.includes(createHash("sha256").update("arm archive").digest("hex")));
    assert.ok(cask.includes(createHash("sha256").update("intel archive").digest("hex")));
    assert.equal(macosCaskFilename("arm64"), releaseFilename("macos", "arm64", "1.2.3", "dmg").replace("1.2.3", "#{version}"));
    assert.equal(macosCaskFilename("x64"), releaseFilename("macos", "x64", "1.2.3", "dmg").replace("1.2.3", "#{version}"));
    assert.match(cask, /on_arm do\n\s+sha256 "[0-9a-f]{64}"\n\s+url "https:\/\/github.com\/owner\/Pixo\/releases\/download\/v#\{version\}\/pixo-macos-arm64-#\{version\}\.dmg"/);
    assert.match(cask, /on_intel do\n\s+sha256 "[0-9a-f]{64}"\n\s+url "https:\/\/github.com\/owner\/Pixo\/releases\/download\/v#\{version\}\/pixo-macos-x64-#\{version\}\.dmg"/);
    assert.throws(() => execFileSync(process.execPath, [script, "1.2.3", "invalid/repo/extra", arm, intel], { cwd: dir, stdio: "pipe" }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("release assets are named by system, architecture, and version", () => {
  const script = resolve(".github/scripts/release-assets.mjs");
  const cases = [
    ["Pixo_0.1.36_aarch64.dmg", "macos", "arm64", "dmg", "pixo-macos-arm64-0.1.36.dmg"],
    ["pixo_0.1.36_x64.dmg", "macos", "x64", "dmg", "pixo-macos-x64-0.1.36.dmg"],
    ["pixo_0.1.36_amd64.deb", "linux", "amd64", "deb", "pixo-linux-amd64-0.1.36.deb"],
    ["pixo_0.1.36_amd64.AppImage", "linux", "amd64", "AppImage", "pixo-linux-amd64-0.1.36.AppImage"],
    ["pixo_0.1.36_arm64.deb", "linux", "arm64", "deb", "pixo-linux-arm64-0.1.36.deb"],
    ["pixo_0.1.36_aarch64.AppImage", "linux", "arm64", "AppImage", "pixo-linux-arm64-0.1.36.AppImage"],
    ["pixo_0.1.36_x64-setup.exe", "windows", "x64", "exe", "pixo-windows-x64-0.1.36.exe"],
    ["pixo_0.1.36_x64_en-US.msi", "windows", "x64", "msi", "pixo-windows-x64-0.1.36.msi"],
    ["pixo_0.1.36_arm64-setup.exe", "windows", "arm64", "exe", "pixo-windows-arm64-0.1.36.exe"],
    ["pixo_0.1.36_arm64_en-US.msi", "windows", "arm64", "msi", "pixo-windows-arm64-0.1.36.msi"],
  ];
  const root = mkdtempSync(join(tmpdir(), "pixo-assets-"));
  try {
    for (const [source, system, arch, ext, published] of cases) {
      assert.equal(releaseFilename(system, arch, "0.1.36", ext), published);
      const printed = execFileSync(process.execPath, [script, "name", "--system", system, "--arch", arch, "--version", "0.1.36", "--ext", ext], { encoding: "utf8" }).trim();
      assert.equal(printed, published);
      const bundle = join(root, `${system}-${arch}`, "bundle");
      const out = join(root, `${system}-${arch}`, "out");
      mkdirSync(bundle, { recursive: true });
      writeFileSync(join(bundle, source), source);
      if (system === "linux") {
        const sibling = source.endsWith(".deb")
          ? source.replace(/_(amd64|arm64)\.deb$/, (_, bundleArch) => `_${bundleArch === "arm64" ? "aarch64" : bundleArch}.AppImage`)
          : source.replace(/_(amd64|aarch64)\.AppImage$/, (_, bundleArch) => `_${bundleArch === "aarch64" ? "arm64" : bundleArch}.deb`);
        writeFileSync(join(bundle, sibling), sibling);
      }
      if (system === "windows") {
        const sibling = ext === "exe" ? source.replace("-setup.exe", "_en-US.msi") : source.replace("_en-US.msi", "-setup.exe");
        writeFileSync(join(bundle, sibling), sibling);
      }
      const names = collectReleaseAssets({ system, arch, version: "0.1.36", bundle, out });
      assert.ok(names.includes(published));
      assert.equal(readFileSync(join(out, published), "utf8"), source);
    }
    const appImage = join(root, "linux-amd64", "out", "pixo-linux-amd64-0.1.36.AppImage");
    if (process.platform !== "win32") assert.equal(statSync(appImage).mode & 0o777, 0o755);

    const mismatch = join(root, "mismatch");
    mkdirSync(join(mismatch, "deb"), { recursive: true });
    writeFileSync(join(mismatch, "deb", "pixo_0.1.36_amd64.deb"), "deb");
    writeFileSync(join(mismatch, "deb", "pixo_9.9.9_amd64.AppImage"), "image");
    assert.throws(() => collectReleaseAssets({ system: "linux", arch: "amd64", version: "0.1.36", bundle: mismatch, out: join(mismatch, "out") }), /version 9\.9\.9/);

    const foreign = join(root, "foreign");
    mkdirSync(join(foreign, "deb"), { recursive: true });
    writeFileSync(join(foreign, "deb", "pixo_0.1.36_amd64.deb"), "deb");
    writeFileSync(join(foreign, "deb", "pixo_0.1.36_amd64.AppImage"), "image");
    assert.throws(() => collectReleaseAssets({ system: "linux", arch: "arm64", version: "0.1.36", bundle: foreign, out: join(foreign, "out") }), /Unexpected bundle pixo_0\.1\.36_amd64/);

    const duplicate = join(root, "duplicate");
    mkdirSync(join(duplicate, "msi"), { recursive: true });
    mkdirSync(join(duplicate, "nsis"), { recursive: true });
    writeFileSync(join(duplicate, "nsis", "pixo_0.1.36_x64-setup.exe"), "exe");
    writeFileSync(join(duplicate, "msi", "pixo_0.1.36_x64_en-US.msi"), "msi");
    writeFileSync(join(duplicate, "msi", "pixo_0.1.36_x64_zh-CN.msi"), "msi");
    assert.throws(() => collectReleaseAssets({ system: "windows", arch: "x64", version: "0.1.36", bundle: duplicate, out: join(duplicate, "out") }), /Duplicate bundle/);

    const universal = join(root, "universal");
    mkdirSync(universal);
    writeFileSync(join(universal, "pixo_0.1.36_universal.dmg"), "dmg");
    assert.throws(() => collectReleaseAssets({ system: "macos", arch: "arm64", version: "0.1.36", bundle: universal, out: join(universal, "out") }), /Unrecognized bundle files: pixo_0\.1\.36_universal\.dmg/);

    const tools = join(root, "tools");
    mkdirSync(join(tools, "appimage"), { recursive: true });
    writeFileSync(join(tools, "appimage", "pixo_0.1.36_amd64.deb"), "deb");
    writeFileSync(join(tools, "appimage", "pixo_0.1.36_amd64.AppImage"), "image");
    writeFileSync(join(tools, "appimage", "linuxdeploy-07333c6-x86_64.AppImage"), "tool");
    writeFileSync(join(tools, "appimage", "linuxdeploy-07333c6-aarch64.AppImage"), "tool");
    writeFileSync(join(tools, "appimage", "linuxdeploy-plugin-appimage.AppImage"), "tool");
    const toolNames = collectReleaseAssets({ system: "linux", arch: "amd64", version: "0.1.36", bundle: tools, out: join(tools, "out") });
    assert.deepEqual(toolNames, ["pixo-linux-amd64-0.1.36.AppImage", "pixo-linux-amd64-0.1.36.deb"]);

    const unknown = join(root, "unknown");
    mkdirSync(unknown);
    writeFileSync(join(unknown, "pixo_0.1.36_riscv64.AppImage"), "image");
    writeFileSync(join(unknown, "pixo_0.1.36_arm64.deb"), "deb");
    assert.throws(() => collectReleaseAssets({ system: "linux", arch: "arm64", version: "0.1.36", bundle: unknown, out: join(unknown, "out") }), /Unrecognized bundle files: pixo_0\.1\.36_riscv64\.AppImage/);

    const release = join(root, "release");
    mkdirSync(release);
    for (const [, , , , published] of cases) writeFileSync(join(release, published), published);
    expectReleaseAssets(release, "0.1.36");
    rmSync(join(release, "pixo-windows-arm64-0.1.36.msi"));
    assert.throws(() => expectReleaseAssets(release, "0.1.36"), /do not match/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("plugin packages publish separately from the app", () => {
  const release = readFileSync(new URL("../workflows/release.yml", import.meta.url), "utf8");
  const plugins = readFileSync(new URL("../workflows/plugins.yml", import.meta.url), "utf8");
  const publish = readFileSync(new URL("./publish-plugins.sh", import.meta.url), "utf8");
  const copy = readFileSync(new URL("./copy-plugin-catalog.sh", import.meta.url), "utf8");
  assert.equal(release.includes("package-plugins.mjs pack"), false);
  assert.match(release, /copy-plugin-catalog\.sh release-assets/);
  assert.match(copy, /gh release download plugins/);
  assert.match(copy, /plugins\.json/);
  assert.match(plugins, /workflow_dispatch:/);
  assert.match(plugins, /cancel-in-progress:\s*false/);
  assert.match(plugins, /group:\s*plugin-release/);
  assert.match(plugins, /publish-plugins\.sh/);
  assert.match(publish, /--prerelease/);
  assert.match(publish, /--latest=false/);
  assert.match(publish, /Plugin packages for Pixo\./);
  assert.doesNotMatch(plugins, /tags:/);
});

test("macOS ships a two-appearance prism and a static volume icon", () => {
  const read = (path) => readFileSync(new URL("../../src-tauri/" + path, import.meta.url));
  const { bundle } = JSON.parse(read("tauri.macos.conf.json"));
  const document = bundle.icon.find((path) => path.endsWith(".icon"));
  const icon = JSON.parse(read(document + "/icon.json"));
  const fills = icon["fill-specializations"];
  const light = fills.find((item) => !item.appearance).value.solid;
  const dark = fills.find((item) => item.appearance === "dark").value.solid;
  assert.match(light, /^extended-srgb:0\.98/);
  assert.match(dark, /^extended-srgb:0\.07/);
  const layer = read(document + "/Assets/" + icon.groups[0].layers[0]["image-name"]);
  assert.equal(layer.readUInt32BE(16), 1024);
  assert.equal(layer.readUInt32BE(20), 1024);
  assert.equal(read(bundle.icon.find((path) => path.endsWith(".icns"))).toString("ascii", 0, 4), "icns");
});
