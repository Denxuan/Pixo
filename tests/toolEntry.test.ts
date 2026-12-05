import { homeForTools } from "@/utils/toolEntry";
import { expect, test } from "vitest";

const ready = { clipboard: true, screenshot: false, ssh: false, docker: false, brew: false };

test("the home page is the first tool that is on", () => {
  expect(homeForTools({ clipboard: null, screenshot: false, ssh: false, docker: false, brew: false }, "macos")).toBeNull();
  expect(homeForTools({ ...ready, brew: null }, "macos")).toBeNull();
  expect(homeForTools(ready, "linux")).toBe("/clipboard");
  expect(homeForTools({ ...ready, clipboard: false, screenshot: true }, "windows")).toBe("/screenshot");
  expect(homeForTools({ ...ready, clipboard: false, ssh: true }, "linux")).toBe("/ssh");
  expect(homeForTools({ ...ready, clipboard: false, docker: true }, "linux")).toBe("/docker");
  expect(homeForTools({ clipboard: false, screenshot: false, ssh: false, docker: false, brew: true }, "macos")).toBe("/brew");
  expect(homeForTools({ clipboard: false, screenshot: false, ssh: false, docker: false, brew: true }, "linux")).toBe("/clipboard");
  expect(homeForTools({ clipboard: false, screenshot: false, ssh: false, docker: false, brew: false }, "macos")).toBe("/clipboard");
  expect(homeForTools(ready, null)).toBeNull();
});
