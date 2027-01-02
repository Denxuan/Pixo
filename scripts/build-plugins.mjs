import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pluginsDir = path.join(root, "plugins");
const selected = process.argv.find(arg => arg.startsWith("--plugin="))?.slice("--plugin=".length);
const directories = readdirSync(pluginsDir, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && (selected === undefined || entry.name === selected))
  .map(entry => path.join(pluginsDir, entry.name))
  .filter(dir => ["plugin.json", "Cargo.toml", "vite.config.ts"].every(file => existsSync(path.join(dir, file))))
  .sort();

if (selected !== undefined && directories.length !== 1) throw new Error("Plugin not found: " + selected);

const viteBin = path.join(root, "node_modules/vite/bin/vite.js");
const native = process.argv.includes("--native");
const platform = {darwin: "macos", win32: "windows", linux: "linux"}[process.platform];
for (const dir of directories) {
  const config = path.join(dir, "vite.config.ts");
  const manifest = JSON.parse(readFileSync(path.join(dir, "plugin.json"), "utf8"));
  if (manifest.name !== path.basename(dir)) throw new Error("Plugin directory mismatch " + dir);
  if (native) {
    if (!manifest.platforms.includes(platform)) continue;
    console.log("Building local plugin", manifest.name);
    const build = spawnSync("cargo", ["build", "--target-dir", path.join(dir, "target")], {
      cwd: dir,
      stdio: "inherit",
    });
    if (build.error) throw build.error;
    if (build.status !== 0) process.exit(build.status ?? 1);
  }
  const result = spawnSync(process.execPath, [viteBin, "build", "--config", config], {
    cwd: dir,
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
