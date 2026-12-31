import { afterEach, expect, test, vi } from "vitest";
import {
  finishOptions,
  applyStep,
  missing,
  protectedRow,
  restore,
  reviewSteps,
  satisfies,
  amount,
} from "../ui/workflows";
import { due, configure, startSchedule, lastResult } from "../ui/schedule";
import type { Caller, Workspace, Release } from "../ui/model";

const project: Workspace = {
  revision: 3,
  directory: "/test",
  found: true,
  versions: { go: "1.22.5" },
  shared: { versions: { go: "1.22.4" }, locked: [] },
  local: { versions: { go: "1.22.5" }, locked: [] },
  detected: {
    go: { version: "1.22", source: "go.mod" },
    nodejs: { version: "22", source: ".nvmrc" },
    java: { version: "21", source: ".java-version" },
  },
};
const node: Release = { tool: "nodejs", version: "22.2.0", current: true };
const go: Release = { tool: "go", version: "1.22.5", current: false };

test("install only missing project requirements, preferring resolved SDK pins", () => {
  expect(missing(project, [node, { ...go, version: "1.22.2" }])).toEqual([
    { action: "install", tool: "java", version: "21" },
    { action: "install", tool: "go", version: "1.22.5" },
  ]);
  expect(missing(project, [node, go, { tool: "java", version: "21.0.4-tem", current: false }])).toEqual([]);
  expect(satisfies("java", "21-zulu", "21.0.1-tem")).toBe(false);
  expect(satisfies("nodejs", "2", "22.0.1")).toBe(false);
});
test("migration skips existing versions, defaults require separate opt-in", () => {
  expect(restore([node, go, go], [node], false)).toEqual([{ action: "install", tool: "go", version: "1.22.5" }]);
  expect(restore([node, go], [go], true).map((i) => i.action)).toEqual(["install", "set_default"]);
  expect(restore([node, go], [node, go], true)).toEqual([]);
});
test("cleaner protects defaults, external, project, local and unmeasured releases", () => {
  const row = { ...go, path: "/test", managed: true, bytes: 500 };
  expect(protectedRow(row)).toBe(false);
  for (const change of [{ current: true }, { managed: false }, { bytes: null }, { path: "" }])
    expect(protectedRow({ ...row, ...change })).toBe(true);
  expect(protectedRow(row, project)).toBe(true);
  expect(protectedRow({ ...row, version: "1.22.4" }, project)).toBe(true);
  expect(protectedRow({ ...row, version: "1.21.8" }, project)).toBe(false);
  expect(amount(1048576, "en")).toContain("MB");
});
test("batch preflight resolves partial pins and refuses changed targets before execution", async () => {
  const request = { tool: "go" as const, version: "1.22", action: "install" as const };
  const response = { ...request, version: "1.22.5", path: "/go" };
  const fn = vi.fn().mockResolvedValue(response);
  const call: Caller = fn;
  const [review] = await reviewSteps(call, [request], []);
  expect(review.plan).toEqual(response);
  expect(await reviewSteps(call, [request], [go])).toEqual([]);
  await expect(reviewSteps(call, [request], [], true)).rejects.toEqual({ code: "expired" });
  fn.mockResolvedValueOnce({ ...response, path: "/changed" });
  await expect(applyStep(call, review)).rejects.toEqual({ code: "expired" });
  expect(fn.mock.calls.every(([command]) => command === "sdk.plan")).toBe(true);
  await applyStep(call, review);
  expect(fn).toHaveBeenLastCalledWith("sdk.apply", { request, plan: response, confirm: true });
});
test("restore waits to plan a new default until its install is complete", async () => {
  const fn = vi.fn().mockResolvedValue({ ...node, action: "install", path: "/sdk" });
  const plans = await reviewSteps(fn, restore([node], [], true), [], true);
  expect(fn).toHaveBeenCalledTimes(1);
  expect(plans.map((r) => r.request.action)).toEqual(["install", "set_default"]);
});
test("scheduler is opt-in, handles time jumps and rejects unknown intervals", () => {
  expect(due(0, 0, 1)).toBe(false);
  expect(due(1, 0, 1)).toBe(false);
  expect(due(6, 1, 21600000)).toBe(false);
  expect(due(6, 1, 21600001)).toBe(true);
  expect(due(24, 100, 90)).toBe(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
test("scheduled checks deduplicate timers, send only an update count, never install", async () => {
  vi.useFakeTimers();
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  });
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setInterval }));
  vi.stubGlobal("Notification", undefined);
  const fn = vi.fn(async (cmd: string) =>
    cmd === "sdk.status"
      ? { enabled: true }
      : cmd === "sdk.installed"
        ? { items: [go] }
        : { items: [{ tool: "go", available: true }] },
  );
  const call = fn as Caller;
  startSchedule(call, () => "1", vi.fn());
  startSchedule(call, () => "1", vi.fn());
  expect(fn).not.toHaveBeenCalled();
  configure(6);
  await vi.advanceTimersByTimeAsync(60001);
  expect(lastResult().result).toBe("1");
  expect(fn.mock.calls.map((r) => r[0])).toEqual(["sdk.status", "sdk.installed", "sdk.updates", "sdk.notify"]);
  configure(0);
  await vi.advanceTimersByTimeAsync(7 * 3600000);
  expect(fn).toHaveBeenCalledTimes(4);
});

test("finish is opt-in for removal and honors the installed SDK and project", () => {
  const items = [
    { ...node, managed: true },
    { ...node, managed: true, current: false, version: "22.10.0" },
  ];
  expect(finishOptions(false, items, "nodejs", "22.10.0")).toBeUndefined();
  expect(finishOptions(true, items, "nodejs", "22.10.0")).toMatchObject({
    previous: node.version,
    migrate: true,
    canPrune: true,
    prune: false,
  });
  expect(finishOptions(true, items, "nodejs", "22.10.0", project)?.canPrune).toBe(false);
  expect(finishOptions(true, [node, items[1]], "nodejs", "22.10.0")).toBeUndefined();
  expect(finishOptions(true, items, "nodejs", "23")).toBeUndefined();
});
test("downgrades keep the source and only Maven and Node get migration", () => {
  const versions = [
    { ...go, current: true, managed: true },
    { ...go, version: "1.20.0", managed: true },
  ];
  expect(finishOptions(true, versions, "go", "1.20.0")).toMatchObject({ migrate: false, canPrune: false });
  expect(
    finishOptions(
      true,
      versions.map((v) => ({ ...v, tool: "maven" })),
      "maven",
      "1.20.0",
    )?.migrate,
  ).toBe(true);
});
