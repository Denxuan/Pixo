// Wake the Rust scheduler on filesystem changes. It owns dependency resolution,
// debouncing across builds and the final source check before publication.
import { watch, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const roots = ["plugins", "plugin-sdk"].map(dir => fileURLToPath(new URL("../" + dir, import.meta.url)));
const watchers = new Map();
const ignored = name => name.startsWith(".") || ["node_modules", "target", "dist"].includes(name);
let timer, fallback;
function changed(kind, file) {
  if (file && ignored(file)) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!fallback) reconcile();
    process.stdout.write("change\n");
  }, 230);
}

function walk(dir, visit, file) {
  try {
    visit(dir);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (ignored(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path, visit, file);
      else if (entry.isFile()) file?.(path);
    }
  } catch (error) {
    if (error.code !== "ENOENT" && !fallback) degrade(error);
  }
}

// Some sandboxes and machines with low file descriptor limits refuse fs.watch.
function fingerprint() {
  const files = [];
  for (const root of roots) walk(root, dir => files.push(dir), path => {
    const stat = statSync(path);
    files.push(path, stat.mtimeMs, stat.size);
  });
  return JSON.stringify(files);
}
function degrade(error) {
  if (fallback) return;
  console.error("Plugin watch fallback:", error.message);
  fallback = true;
  for (const watcher of watchers.values()) watcher.close();
  watchers.clear();
  let previous = fingerprint();
  changed();
  setInterval(() => {
    const current = fingerprint();
    if (previous !== current) changed();
    previous = current;
  }, 1200);
}
function reconcile() {
  if (fallback) return;
  const seen = new Set();
  for (const root of roots) walk(root, dir => {
    if (fallback) return;
    if (!watchers.has(dir)) {
      const watcher = watch(dir, changed);
      watcher.on("error", degrade);
      watchers.set(dir, watcher);
    }
    seen.add(dir);
  });
  for (const [dir, watcher] of watchers) if (!seen.has(dir)) {
    watcher.close();
    watchers.delete(dir);
  }
}
process.stdin.resume();
process.stdin.on("end", () => process.exit(0));
reconcile();
// The first host scan can finish before these watches are attached.
// Cover changes during startup even when the new snapshot becomes our baseline.
changed();
setInterval(reconcile, 30000).unref();
