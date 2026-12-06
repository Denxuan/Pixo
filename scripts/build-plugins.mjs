import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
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
for (const config of configs) {
  const result = spawnSync(process.execPath, [viteBin, "build", "--config", config], {
    cwd: path.dirname(config),
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
