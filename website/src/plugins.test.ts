import assert from "node:assert/strict";
import test from "node:test";

import { localized, parseCatalog } from "./plugins.ts";

const catalog = {
  manifestVersion: 1,
  plugins: [
    {
      name: "docker",
      displayName: { "zh-CN": "Docker", en: "Docker" },
      description: { "zh-CN": "管理本机和远程的容器", en: "Manage local and remote containers" },
      version: "1.1.5",
      platforms: ["macos", "windows", "linux"],
      order: 20,
      permissions: ["path:appdata"],
      process: ["docker"],
    },
    {
      name: "ssh",
      displayName: { "zh-CN": "SSH", en: "SSH" },
      description: { "zh-CN": "连接远程主机", en: "Connect to a remote host" },
      version: "1.1.9",
      platforms: ["macos"],
      order: 10,
      permissions: ["path:appdata"],
      process: [],
    },
  ],
};

test("sorts catalog plugins by order", () => {
  assert.deepEqual(parseCatalog(catalog).map((plugin) => plugin.name), ["ssh", "docker"]);
});

test("reads the label for the current language", () => {
  assert.equal(localized({ "zh-CN": "接口", en: "API" }, "en"), "API");
  assert.equal(localized({ "zh-CN": "接口" }, "en"), "接口");
});

test("rejects a catalog without a plugin list", () => {
  assert.throws(() => parseCatalog({}), /invalid_catalog/);
});
