import { expect, test } from "vitest";

import { pluginListenName, readSurface } from "@/plugins/surface";

test("a plugin surface keeps the settings pieces it returns", () => {
  function Page() {
    return null;
  }
  function place() {
    return null;
  }
  function activity() {
    return "open";
  }
  const surface = readSurface({ id: "widget", order: 10 }, { Page, place, activity, export: "nope" });
  expect(surface.id).toBe("widget");
  expect(surface.order).toBe(10);
  expect(surface.Page).toBe(Page);
  expect(surface.place).toBe(place);
  expect(surface.activity).toBe(activity);
  expect(surface.export).toBeUndefined();
  expect(surface.session).toBeUndefined();
});

test("a plugin event keeps the id written in the name", () => {
  expect(pluginListenName("sample", "demo://snapshot")).toBe("demo://snapshot");
  expect(pluginListenName("sample", "enabled")).toBe("sample://enabled");
  expect(pluginListenName("demo", "window://drag")).toBe("window://drag");
  expect(pluginListenName("sample", "Not Valid")).toBeNull();
  expect(pluginListenName("../widget", "enabled")).toBeNull();
});

test("a rejected candidate leaves the active surface intact and cleans up its own resources", async () => {
  const { vi } = await import("vitest");
  const { prepareCandidate, loadPluginSurface, invalidatePluginSurfaces } = await import("@/plugins/surface");
  const id = "fixture-" + Date.now();
  const actions: string[] = [];
  const env = {
    t: (key: string) => key,
    navigate: (action: string) => { actions.push(action); },
    i18n: { addResourceBundle() {} },
  };
  const plugin = {
    id, workspaceRevision: 1, version: "1", name: id, order: 1, description: "", permissions: [],
    process: [], route: "/" + id, navGroup: "", categoryId: "", category: "", icon: "", uiPath: "", ready: true,
  };
  const url = vi.spyOn(URL, "createObjectURL");
  const moduleUrl = (body: string) => "data:text/javascript," + encodeURIComponent(
    "export function register(host) {" + body + "}",
  );
  try {
    url.mockReturnValueOnce(moduleUrl(`
      host.onCommit(() => host.navigate("published"));
      return { Page() {}, deactivate(){host.navigate("stop")}, dispose(){host.navigate("dispose")} };
    `));
    await prepareCandidate(id, 1, "", env);
    expect(actions).toEqual([]);
    const initial = await loadPluginSurface(plugin, env);
    expect(initial.status).toBe("ready");
    url.mockReturnValueOnce(moduleUrl(`
      host.onDispose(() => host.navigate("discard"));
      host.onCommit(() => host.navigate("bad"));
      throw new Error("registration failure");
    `));
    await expect(prepareCandidate(id, 2, "", env)).rejects.toThrow("registration failure");
    expect(await loadPluginSurface(plugin, env)).toBe(initial);
    expect(actions).toEqual(["published", "discard"]);
    invalidatePluginSurfaces(id);
    await vi.waitFor(() => expect(actions).toEqual(["published", "discard", "stop", "dispose"]));
  } finally {
    invalidatePluginSurfaces(id);
    url.mockRestore();
  }
});

test("a hanging candidate times out and cannot publish late styles or callbacks", async () => {
  const { vi } = await import("vitest");
  const { prepareCandidate, discardCandidate } = await import("@/plugins/surface");
  const actions: string[] = [];
  const env = {
    t: (key: string) => key,
    navigate: (action: string) => { actions.push(action); },
    i18n: { addResourceBundle() {} },
  };
  const url = vi.spyOn(URL, "createObjectURL").mockReturnValueOnce("data:text/javascript," +
    encodeURIComponent(`export function register(host) {
      host.onDispose(() => host.navigate("released"));
      host.onCommit(() => host.navigate("late"));
      host.navigate("started");
      return new Promise(() => {});
    }`));
  vi.useFakeTimers();
  try {
    const timeout = expect(prepareCandidate("slow", 77, "", env)).rejects.toThrow("ui_timeout");
    await vi.waitFor(() => expect(actions).toEqual(["started"]));
    await vi.advanceTimersByTimeAsync(15_000);
    await timeout;
    discardCandidate(77);
    expect(actions).toEqual(["started", "released"]);
  } finally {
    discardCandidate(77);
    url.mockRestore();
    vi.useRealTimers();
  }
});
