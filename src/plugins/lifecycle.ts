type Cleanup = () => void | Promise<void>;

export async function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("ui_timeout")), ms);
  });
  try {
    return await Promise.race([work, expired]);
  } finally {
    clearTimeout(timer);
  }
}

export function createPluginScope() {
  const callbacks = new Set<Cleanup>();
  let disposed = false;
  let draining: Promise<void> | undefined;
  async function run(callback: Cleanup) {
    try {
      await withDeadline(Promise.resolve(callback()), 2000);
    } catch (error) {
      console.error("Plugin cleanup failed", error);
    }
  }
  function track(callback: Cleanup) {
    if (disposed) void run(callback);
    else callbacks.add(callback);
    return () => {
      if (callbacks.delete(callback)) void run(callback);
    };
  }
  function dispose() {
    disposed = true;
    draining ??= Promise.resolve().then(async () => {
      for (const callback of [...callbacks].reverse()) {
        if (callbacks.delete(callback)) await run(callback);
      }
    });
    return draining;
  }
  return { track, dispose, get disposed() { return disposed; } };
}
