import { expect, test, vi } from "vitest";
import { localCommand } from "@/plugins/isolated";
import { installPluginExternals, loadPluginSurface, invalidatePluginSurfaces } from "@/plugins/surface";
import { pluginInstall } from "@/api/plugins";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", async (original) => ({
  ...await original<typeof import("@tauri-apps/api/core")>(),
  invoke: vi.fn(),
}));

test("the isolated bridge only accepts local command names", () => {
  expect(localCommand("tool", "tool.status")).toBe(true);
  for (const name of ["ssh.status", "tool.", "tool.a.b", "tool.Upper", null, ["tool.status"]]) {
    expect(localCommand("tool", name)).toBe(false);
  }
});

test("legacy SDK access cannot mutate host settings or call arbitrary Tauri commands", async () => {
  installPluginExternals({ id: "docker" });
  const { __PIXO_EXTERNALS__: external } = globalThis as typeof globalThis & {
    __PIXO_EXTERNALS__: { invoke: typeof invoke; useSettingsStore: { getState(): object } };
  };
  expect(Object.keys(external.useSettingsStore.getState())).toEqual(["mode"]);
  expect(external.useSettingsStore).not.toHaveProperty("setState");
  await expect(external.invoke("plugin_remove", { id: "notes" })).rejects.toMatchObject({ code: "permission_denied" });
  await expect(external.invoke("plugin_call", { id: "ssh", command: "ssh.connect" })).rejects.toMatchObject({ code: "permission_denied" });
  expect(invoke).not.toHaveBeenCalled();
  await external.invoke("plugin_call", { id: "ssh", command: "ssh.status" });
  expect(invoke).toHaveBeenCalledWith("plugin_call", expect.objectContaining({ id: "ssh", command: "ssh.status" }));
});

test("isolated bundles never reach the host module importer", async () => {
  const id = "isolated-demo";
  const create = vi.spyOn(URL, "createObjectURL");
  try {
    vi.mocked(invoke).mockResolvedValueOnce("export function mount() {}");
    const result = await loadPluginSurface({
      id, isolated: true, name: id, description: "", version: "1", order: 1,
      process: [], permissions: [], navGroup: "", route: "/" + id, icon: "", uiPath: "",
      category: "", categoryId: "", ready: true,
    }, { t: key => key, navigate: vi.fn(), i18n: { addResourceBundle: vi.fn() } });
    expect(result.status).toBe("ready");
    expect(create).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith("plugin_ui", { id, isolated: true });
  } finally {
    invalidatePluginSurfaces(id);
    create.mockRestore();
  }
});

test("installation submits the exact approval snapshot", async () => {
  const entry = {
    id: "notes", name: "Notes", version: "1.0.0", order: 1, description: "",
    permissions: ["path:appdata"], process: [], categoryId: "", category: "", icon: "",
    sha256: "a".repeat(64), url: "", verified: true, isolated: false,
  };
  await pluginInstall(entry, "en");
  expect(invoke).toHaveBeenCalledWith("plugin_install", {
    id: entry.id, language: "en",
    approval: { version: entry.version, sha256: entry.sha256, permissions: entry.permissions, process: [], verified: true },
  });
});
