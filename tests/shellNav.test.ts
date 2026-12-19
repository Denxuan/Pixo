import { canGoBack, homeMatches, shellPane } from "@/utils/shellNav";
import { expect, test } from "vitest";

const plugins = [
  { id: "ssh", route: "/ssh" },
  { id: "docker", route: "/docker" },
];

test("shell panes cover tools, plugins, and settings", () => {
  expect(shellPane("/", plugins)).toBe("home");
  expect(shellPane("/clipboard/settings", plugins)).toBe("clipboard");
  expect(shellPane("/settings/data", plugins)).toBe("settings");
  expect(shellPane("/settings/plugins", plugins)).toBe("plugins");
  expect(shellPane("/ssh", plugins)).toBe("plugin:ssh");
  expect(shellPane("/missing", plugins)).toBeNull();
});

test("history back is available after the first entry", () => {
  expect(canGoBack({ idx: 0 })).toBe(false);
  expect(canGoBack({ idx: 2 })).toBe(true);
  expect(canGoBack(null)).toBe(false);
});

test("home search matches title or description", () => {
  expect(homeMatches("ssh", "SSH", "连接远程主机")).toBe(true);
  expect(homeMatches("远程", "SSH", "连接远程主机")).toBe(true);
  expect(homeMatches("brew", "SSH", "连接远程主机")).toBe(false);
  expect(homeMatches("  ", "SSH", "连接远程主机")).toBe(true);
});
