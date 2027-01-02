import { expect, test } from "vitest";
import { createPluginScope } from "@/plugins/lifecycle";

test("plugin cleanup runs in reverse order exactly once, including late registrations", async () => {
  const scope = createPluginScope();
  const calls: number[] = [];
  scope.track(() => { calls.push(1); });
  const unsubscribe = scope.track(() => { calls.push(2); });
  scope.track(async () => { calls.push(3); });
  unsubscribe();
  unsubscribe();
  await Promise.all([scope.dispose(), scope.dispose()]);
  scope.track(() => { calls.push(4); });
  expect(calls).toEqual([2, 3, 1, 4]);
});

test("a stalled cleanup cannot prevent other disposers from running", async () => {
  const { vi } = await import("vitest");
  vi.useFakeTimers();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const scope = createPluginScope();
    const cleanup = vi.fn();
    scope.track(cleanup);
    scope.track(() => new Promise<void>(() => {}));
    const done = scope.dispose();
    await vi.advanceTimersByTimeAsync(2100);
    await done;
    expect(cleanup).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
    log.mockRestore();
  }
});

test("native tasks cancel once, preserve timeout errors and release completed scopes", async () => {
  const { vi } = await import("vitest");
  const { startPluginTask } = await import("@/plugins/tasks");
  const scope = createPluginScope();
  const cancel = vi.fn(async () => {});
  const task = startPluginTask(async timeout => {
    expect(timeout).toBe(50);
    throw { code: "timeout" };
  }, { timeoutMs: 50, cancel, progress: async () => 42 }, scope.track);
  expect(await task.progress?.()).toBe(42);
  await expect(task.result).rejects.toEqual({ code: "timeout" });
  const next = startPluginTask(async () => 1, { cancel }, scope.track);
  expect(next.id).not.toBe(task.id);
  expect(await next.result).toBe(1);
  await scope.dispose();
  expect(cancel).toHaveBeenCalledOnce();
});

test("manual cancellation and disposal share one plugin cancellation request", async () => {
  const { vi } = await import("vitest");
  const { startPluginTask } = await import("@/plugins/tasks");
  const scope = createPluginScope();
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  const cancel = vi.fn(async () => finish());
  const task = startPluginTask(() => pending, { cancel }, scope.track);
  await Promise.all([task.cancel(), task.cancel(), scope.dispose(), task.result]);
  expect(cancel).toHaveBeenCalledOnce();
});
