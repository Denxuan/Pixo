import assert from "node:assert/strict";
import test from "node:test";

import { detectKind, findAsset, versionFromTag } from "./release.ts";

const assets = [
  { name: "pixo-macos-arm64-1.0.26.dmg", browser_download_url: "https://example.test/mac-arm" },
  { name: "pixo-macos-x64-1.0.26.dmg", browser_download_url: "https://example.test/mac-x64" },
  { name: "pixo-windows-x64-1.0.26.exe", browser_download_url: "https://example.test/win" },
  { name: "pixo-linux-amd64-1.0.26.AppImage", browser_download_url: "https://example.test/linux" },
  { name: "plugins.json", browser_download_url: "https://example.test/plugins" },
];

test("picks the installer that matches the current release name", () => {
  assert.equal(findAsset(assets, "macos-arm64")?.browser_download_url, "https://example.test/mac-arm");
  assert.equal(findAsset(assets, "windows-x64")?.name, "pixo-windows-x64-1.0.26.exe");
  assert.equal(findAsset(assets, "linux-amd64-appimage")?.name, "pixo-linux-amd64-1.0.26.AppImage");
  assert.equal(findAsset(assets, "windows-arm64"), undefined);
});

test("detects the visitor platform from the browser string", () => {
  assert.equal(detectKind("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel"), "macos-arm64");
  assert.equal(detectKind("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", "MacIntel", "x86"), "macos-x64");
  assert.equal(detectKind("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win32"), "windows-x64");
  assert.equal(detectKind("Mozilla/5.0 (X11; Linux x86_64)", "Linux x86_64"), "linux-amd64-appimage");
  assert.equal(detectKind("Mozilla/5.0 (X11; Linux aarch64)", "Linux aarch64"), "linux-arm64-appimage");
});

test("strips the v prefix from a release tag", () => {
  assert.equal(versionFromTag("v1.0.26"), "1.0.26");
});
