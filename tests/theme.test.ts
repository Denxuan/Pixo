import { inkFrameStyle, inkShadow, isDarkTheme, SHELL_BACKGROUND, shellToken } from "@/utils/theme";
import { expect, test } from "vitest";

test("manual themes override the system and system follows it", () => {
  expect(isDarkTheme("dark", false)).toBe(true);
  expect(isDarkTheme("light", true)).toBe(false);
  expect(isDarkTheme("system", true)).toBe(true);
  expect(isDarkTheme("system", false)).toBe(false);
});

test("shell theme uses a neutral desktop palette", () => {
  const light = shellToken(false);
  const dark = shellToken(true);
  expect(light.colorBgLayout).toBe(SHELL_BACKGROUND.light);
  expect(dark.colorBgLayout).toBe(SHELL_BACKGROUND.dark);
  expect(light.colorBorder).toBe("#e4e4e7");
  expect(dark.colorBorder).toBe("#27272a");
  expect(light.colorPrimary).toBe("#18181b");
  expect(dark.colorPrimary).toBe("#fafafa");
  expect(light.borderRadius).toBe(8);
  expect(light.lineWidth).toBe(1);
  expect(light.colorBorder).not.toBe(dark.colorBorder);
  expect(light.colorBorder).not.toBe(light.colorText);
  expect(inkShadow("#18181b", 2)).toBe("2px 2px 0 #18181b");
  expect(inkFrameStyle({ lineWidth: 1, colorBorder: "#e4e4e7" }, 10)).toEqual({
    border: "1px solid #e4e4e7",
    borderRadius: 10,
    boxShadow: "none",
  });
});
