import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pluginsDir = path.join(root, "plugins");
const configs = readdirSync(pluginsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => path.join(pluginsDir, entry.name, "vite.config.ts"))
  .filter((config) => existsSync(config))
  .sort();

if (configs.length === 0) {
  console.log("no plugin vite config");
  process.exit(0);
}

const viteBin = path.join(root, "node_modules/vite/bin/vite.js");
const native = process.argv.includes("--native");
const platform = {darwin: "macos", win32: "windows", linux: "linux"}[process.platform];
for (const config of configs) {
  if (native) {
    const dir = path.dirname(config);
    const manifest = JSON.parse(readFileSync(path.join(dir, "plugin.json"), "utf8"));
    if (!manifest.platforms.includes(platform)) continue;
    if (manifest.name !== path.basename(dir)) throw new Error("Plugin directory mismatch " + dir);
    console.log("Building local plugin", manifest.name);
    const build = spawnSync("cargo", ["build", "--target-dir", path.join(dir, "target")], {
      cwd: dir,
      stdio: "inherit",
    });
    if (build.error) throw build.error;
    if (build.status !== 0) process.exit(build.status ?? 1);
  }
  const result = spawnSync(process.execPath, [viteBin, "build", "--config", config], {
    cwd: path.dirname(config),
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
