import type { CSSProperties } from "react";

import type { ThemeMode } from "../stores/settings";

export const SHELL_BACKGROUND = { light: "#fafafa", dark: "#09090b" } as const;

export type ShellToken = {
  colorPrimary: string;
  colorPrimaryBg: string;
  colorSuccess: string;
  colorWarning: string;
  colorError: string;
  colorInfo: string;
  colorText: string;
  colorTextSecondary: string;
  colorTextTertiary: string;
  colorTextQuaternary: string;
  colorTextLightSolid: string;
  colorBorder: string;
  colorBorderSecondary: string;
  colorBgLayout: string;
  colorBgContainer: string;
  colorBgElevated: string;
  colorFillSecondary: string;
  colorFillQuaternary: string;
  colorLink: string;
  fontSize: number;
  fontSizeSM: number;
  fontSizeLG: number;
  lineWidth: number;
  borderRadius: number;
  borderRadiusLG: number;
  borderRadiusSM: number;
};

const LIGHT: ShellToken = {
  colorPrimary: "#18181b",
  colorPrimaryBg: "#f4f4f5",
  colorSuccess: "#16a34a",
  colorWarning: "#d97706",
  colorError: "#dc2626",
  colorInfo: "#2563eb",
  colorText: "#09090b",
  colorTextSecondary: "#71717a",
  colorTextTertiary: "#a1a1aa",
  colorTextQuaternary: "#d4d4d8",
  colorTextLightSolid: "#fafafa",
  colorBorder: "#e4e4e7",
  colorBorderSecondary: "#f4f4f5",
  colorBgLayout: SHELL_BACKGROUND.light,
  colorBgContainer: "#ffffff",
  colorBgElevated: "#ffffff",
  colorFillSecondary: "#f4f4f5",
  colorFillQuaternary: "#fafafa",
  colorLink: "#18181b",
  fontSize: 14,
  fontSizeSM: 12,
  fontSizeLG: 16,
  lineWidth: 1,
  borderRadius: 8,
  borderRadiusLG: 10,
  borderRadiusSM: 6,
};

const DARK: ShellToken = {
  colorPrimary: "#fafafa",
  colorPrimaryBg: "#27272a",
  colorSuccess: "#4ade80",
  colorWarning: "#fbbf24",
  colorError: "#f87171",
  colorInfo: "#60a5fa",
  colorText: "#fafafa",
  colorTextSecondary: "#a1a1aa",
  colorTextTertiary: "#71717a",
  colorTextQuaternary: "#52525b",
  colorTextLightSolid: "#18181b",
  colorBorder: "#27272a",
  colorBorderSecondary: "#3f3f46",
  colorBgLayout: SHELL_BACKGROUND.dark,
  colorBgContainer: "#09090b",
  colorBgElevated: "#18181b",
  colorFillSecondary: "#27272a",
  colorFillQuaternary: "#18181b",
  colorLink: "#fafafa",
  fontSize: 14,
  fontSizeSM: 12,
  fontSizeLG: 16,
  lineWidth: 1,
  borderRadius: 8,
  borderRadiusLG: 10,
  borderRadiusSM: 6,
};

export function isDarkTheme(mode: ThemeMode, systemDark: boolean): boolean {
  return mode === "dark" || (mode === "system" && systemDark);
}

export function shellToken(dark: boolean): ShellToken {
  return dark ? DARK : LIGHT;
}

export function inkShadow(color: string, offset = 2): string {
  return `${offset}px ${offset}px 0 ${color}`;
}

export function inkFrameStyle(token: { lineWidth: number; colorBorder: string }, radius: number, offset = 0): CSSProperties {
  return {
    border: `${token.lineWidth}px solid ${token.colorBorder}`,
    borderRadius: radius,
    boxShadow: offset > 0 ? inkShadow(token.colorBorder, offset) : "none",
  };
}
