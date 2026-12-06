import { homeForTools, type PluginHome } from "@/utils/toolEntry";
import { expect, test } from "vitest";

const docker: PluginHome = { platforms: ["macos", "windows", "linux"], route: "/docker", order: 20, enabled: false };
const brew: PluginHome = { platforms: ["macos"], route: "/brew", order: 30, enabled: false };
const ready = { clipboard: true, screenshot: false };

test("the home page is the first tool that is on", () => {
  expect(homeForTools({ clipboard: null, screenshot: false }, [docker, brew], "macos")).toBeNull();
  expect(homeForTools(ready, [docker, { ...brew, enabled: null }], "macos")).toBeNull();
  expect(homeForTools(ready, [docker, brew], "linux")).toBe("/clipboard");
  expect(homeForTools({ clipboard: false, screenshot: true }, [docker], "windows")).toBe("/screenshot");
  expect(homeForTools({ clipboard: false, screenshot: false }, [{ ...docker, enabled: true }], "linux")).toBe("/docker");
  expect(homeForTools({ clipboard: false, screenshot: false }, [docker, { ...brew, enabled: true }], "macos")).toBe("/brew");
  expect(homeForTools({ clipboard: false, screenshot: false }, [docker, { ...brew, enabled: true }], "linux")).toBe("/clipboard");
  expect(homeForTools({ clipboard: false, screenshot: false }, [docker, brew], "macos")).toBe("/clipboard");
  expect(homeForTools(ready, [], null)).toBeNull();
});
