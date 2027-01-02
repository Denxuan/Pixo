import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const platform = { darwin: "macos", win32: "windows", linux: "linux" }[process.platform];
let count = 0;
for (const entry of readdirSync("plugins", { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const dir = join("plugins", entry.name);
  if (!readdirSync(dir).includes("plugin.json")) continue;
  const manifest = JSON.parse(readFileSync(join(dir, "plugin.json"), "utf8"));
  if (!manifest.platforms.includes(platform)) continue;
  console.log("Testing", entry.name, "on", platform);
  const result = spawnSync("cargo", ["test", "--locked", "--manifest-path", join(dir, "Cargo.toml")], {
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
  count++;
}
if (!count) throw new Error("No supported plugins found for " + process.platform);
