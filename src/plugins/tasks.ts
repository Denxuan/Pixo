// Native plugins already expose command-specific cancellation and progress.
// Keep those contracts and let the caller supply the command arguments.
export type TaskOptions<P> = {
  timeoutMs?: number;
  cancel: () => Promise<void>;
  progress?: () => Promise<P>;
};

export type PluginTask<T, P> = {
  id: number;
  result: Promise<T>;
  cancel: () => Promise<void>;
  progress?: () => Promise<P>;
};

let nextTask = 0;

export function startPluginTask<T, P>(
  run: (timeoutMs?: number) => Promise<T>,
  options: TaskOptions<P>,
  track: (cleanup: () => Promise<void>) => () => void,
): PluginTask<T, P> {
  const id = ++nextTask;
  let finished = false;
  let cancellation: Promise<void> | undefined;
  function cancel(): Promise<void> {
    if (finished) return Promise.resolve();
    cancellation ??= Promise.resolve().then(options.cancel).catch(error => {
      cancellation = undefined;
      throw error;
    });
    return cancellation;
  }
  const release = track(cancel);
  const result = Promise.resolve().then(() => run(options.timeoutMs)).catch((error: unknown) => {
    if (error && typeof error === "object" && "code" in error && error.code === "timeout") {
      // Cancellation can fail or race a completed native operation. Preserve the timeout.
      void cancel().catch(reason => console.error("Plugin cancellation failed", reason));
    }
    throw error;
  }).finally(() => {
    finished = true;
    release();
  });
  return { id, result, cancel, progress: options.progress };
}
