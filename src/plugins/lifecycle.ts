type Cleanup = () => void | Promise<void>;

export function createPluginScope() {
  const callbacks = new Set<Cleanup>();
  let disposed = false;
  async function run(callback: Cleanup) {
    try { await callback(); } catch (error) { console.error("Plugin cleanup failed", error); }
  }
  function track(callback: Cleanup) {
    if (disposed) void run(callback);
    else callbacks.add(callback);
    return () => {
      if (callbacks.delete(callback)) void run(callback);
    };
  }
  async function dispose() {
    if (disposed) return;
    disposed = true;
    for (const callback of [...callbacks].reverse()) {
      if (callbacks.delete(callback)) await run(callback);
    }
  }
  return { track, dispose, get disposed() { return disposed; } };
}
