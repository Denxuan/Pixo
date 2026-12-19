import { accentColor, appTheme, illustrationConfig, illustrationPalette, inkFrameStyle, inkShadow, isDarkTheme, SHELL_BACKGROUND } from "@/utils/theme";
import { expect, test } from "vitest";

test("manual themes override the system and system follows it", () => {
  expect(isDarkTheme("dark", false)).toBe(true);
  expect(isDarkTheme("light", true)).toBe(false);
  expect(isDarkTheme("system", true)).toBe(true);
  expect(isDarkTheme("system", false)).toBe(false);
});

test("system theme uses macOS materials and swaps surfaces in the dark", () => {
  const light = appTheme(false);
  const dark = appTheme(true);
  expect(light.token).toMatchObject({
    colorPrimary: "#007AFF",
    colorBorder: "rgba(0, 0, 0, 0.08)",
    colorBorderSecondary: "rgba(0, 0, 0, 0.06)",
    colorBgLayout: SHELL_BACKGROUND.light,
    lineWidth: 1,
    borderRadius: 6,
    fontSize: 13,
    controlHeight: 28,
  });
  expect(dark.token).toMatchObject({
    colorPrimary: "#0A84FF",
    colorBorder: illustrationPalette(true).stroke,
    colorBgLayout: SHELL_BACKGROUND.dark,
    lineWidth: 1,
  });
  expect(dark.token?.colorBorder).not.toBe(light.token?.colorBorder);
  expect(light.token?.colorBorder).not.toBe(light.token?.colorText);
  expect(light.token?.colorBorderSecondary).not.toBe(light.token?.colorBorder);
  expect(light.components?.Layout).toMatchObject({ bodyBg: "#F5F5F7", lightSiderBg: "#E8E8ED" });
  expect(dark.components?.Layout).toMatchObject({ bodyBg: "#1C1C1E", lightSiderBg: "#2C2C2E" });
  expect(light.components?.Menu).toMatchObject({ itemSelectedBg: "#007AFF", itemSelectedColor: "#FFFFFF", itemHeight: 28 });
  expect(dark.components?.Menu).toMatchObject({ itemSelectedBg: "#0A84FF", darkItemSelectedBg: "#0A84FF" });
  expect(light.components?.Card).toMatchObject({ boxShadow: "none" });
  expect(dark.components?.Card).toMatchObject({ boxShadow: "none" });
  expect(illustrationConfig(true).button?.classNames).toMatchObject({ root: "pixo-ink-button" });
  expect(illustrationConfig(true).segmented?.classNames).toMatchObject({ root: "pixo-ink-segmented" });
  expect(accentColor(false)).toBe("#007AFF");
  expect(accentColor(true)).toBe("#0A84FF");
  expect(inkShadow("#1D1D1F", 0)).toBe("none");
  expect(inkFrameStyle({ lineWidth: 1, colorBorder: "rgba(0, 0, 0, 0.08)" }, 10)).toEqual({
    border: "1px solid rgba(0, 0, 0, 0.08)",
    borderRadius: 10,
    boxShadow: "none",
  });
});
