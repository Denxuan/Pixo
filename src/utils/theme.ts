import type { CSSProperties } from "react";
import type { ConfigProviderProps, ThemeConfig } from "antd";

import type { ThemeMode } from "../stores/settings";

const FONT = "-apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei UI\", \"Microsoft YaHei\", \"Noto Sans CJK SC\", Ubuntu, Cantarell, sans-serif";

export const ILLUSTRATION = {
  line: 1,
  radius: 6,
  radiusLG: 10,
  radiusSM: 6,
  shadow: 0,
  shadowSm: 0,
  controlHeight: 28,
  controlHeightSM: 24,
  controlHeightLG: 32,
} as const;

type Palette = {
  ink: string;
  text: string;
  muted: string;
  paper: string;
  container: string;
  elevated: string;
  sider: string;
  trigger: string;
  card: string;
  stroke: string;
  strokeSoft: string;
  slider: string;
  progressRemaining: string;
  tooltipBg: string;
  selectedBg: string;
  selectedText: string;
  hoverBg: string;
  notifySuccess: string;
  notifyError: string;
  notifyInfo: string;
  notifyWarning: string;
};

export const ACCENT = "#007AFF";
export const ACCENT_DARK = "#0A84FF";

const LIGHT: Palette = {
  ink: "#1C1C1E",
  text: "#1C1C1E",
  muted: "#636366",
  paper: "#EBEBEF",
  container: "#FFFFFF",
  elevated: "#FFFFFF",
  sider: "#E4E4E8",
  trigger: "#D2D2D7",
  card: "#FFFFFF",
  stroke: "rgba(28, 28, 30, 0.10)",
  strokeSoft: "rgba(28, 28, 30, 0.06)",
  slider: ACCENT,
  progressRemaining: "#D6E6FF",
  tooltipBg: "rgba(28, 28, 30, 0.92)",
  selectedBg: ACCENT,
  selectedText: "#FFFFFF",
  hoverBg: "rgba(28, 28, 30, 0.045)",
  notifySuccess: "#F6FFED",
  notifyError: "#FFF1F0",
  notifyInfo: "#E6F4FF",
  notifyWarning: "#FFFBE6",
};

const DARK: Palette = {
  ink: "#F2F2F7",
  text: "#F2F2F7",
  muted: "#A1A1A6",
  paper: "#121214",
  container: "#1C1C1F",
  elevated: "#26262A",
  sider: "#1C1C1F",
  trigger: "#2C2C30",
  card: "#1C1C1F",
  stroke: "rgba(255, 255, 255, 0.10)",
  strokeSoft: "rgba(255, 255, 255, 0.06)",
  slider: ACCENT_DARK,
  progressRemaining: "#1C3358",
  tooltipBg: "rgba(18, 18, 20, 0.96)",
  selectedBg: ACCENT_DARK,
  selectedText: "#FFFFFF",
  hoverBg: "rgba(255, 255, 255, 0.06)",
  notifySuccess: "#162312",
  notifyError: "#2A1215",
  notifyInfo: "#111A2C",
  notifyWarning: "#2B2111",
};

export const SHELL_BACKGROUND = { light: LIGHT.paper, dark: DARK.paper } as const;

export function isDarkTheme(mode: ThemeMode, systemDark: boolean): boolean {
  return mode === "dark" || (mode === "system" && systemDark);
}

export function illustrationPalette(dark: boolean): Palette {
  return dark ? DARK : LIGHT;
}

export function accentColor(dark: boolean): string {
  return dark ? ACCENT_DARK : ACCENT;
}

export function inkShadow(color: string, offset: number = ILLUSTRATION.shadow): string {
  return offset > 0 ? `${offset}px ${offset}px 0 ${color}` : "none";
}

export function inkFrameStyle(token: { lineWidth: number; colorBorder: string }, radius: number, offset: number = 0): CSSProperties {
  return {
    border: `${token.lineWidth}px solid ${token.colorBorder}`,
    borderRadius: radius,
    boxShadow: offset > 0 ? inkShadow(token.colorBorder, offset) : "none",
  };
}

export function appTheme(dark: boolean): Omit<ThemeConfig, "algorithm"> {
  const palette = illustrationPalette(dark);
  const accent = accentColor(dark);
  return {
    token: {
      colorPrimary: accent,
      colorSuccess: dark ? "#30D158" : "#34C759",
      colorWarning: dark ? "#FFD60A" : "#FF9F0A",
      colorError: dark ? "#FF453A" : "#FF3B30",
      colorInfo: accent,
      colorTextBase: palette.text,
      colorText: palette.text,
      colorTextSecondary: palette.muted,
      colorLink: accent,
      colorBorder: palette.stroke,
      colorBorderSecondary: palette.strokeSoft,
      colorBgBase: palette.paper,
      colorBgLayout: palette.paper,
      colorBgContainer: palette.container,
      colorBgElevated: palette.elevated,
      colorTextLightSolid: "#FFFFFF",
      fontFamily: FONT,
      fontSize: 13,
      fontWeightStrong: 600,
      lineWidth: ILLUSTRATION.line,
      lineWidthBold: ILLUSTRATION.line,
      borderRadius: ILLUSTRATION.radius,
      borderRadiusLG: ILLUSTRATION.radiusLG,
      borderRadiusSM: ILLUSTRATION.radiusSM,
      controlHeight: ILLUSTRATION.controlHeight,
      controlHeightSM: ILLUSTRATION.controlHeightSM,
      controlHeightLG: ILLUSTRATION.controlHeightLG,
    },
    components: {
      Button: {
        primaryShadow: "none",
        dangerShadow: "none",
        defaultShadow: "none",
        fontWeight: 500,
      },
      Modal: { boxShadow: "none" },
      Card: {
        boxShadow: "none",
        colorBgContainer: palette.card,
      },
      Tooltip: {
        colorBorder: palette.stroke,
        colorBgSpotlight: palette.tooltipBg,
        borderRadius: ILLUSTRATION.radiusSM,
      },
      Select: { optionSelectedBg: "transparent" },
      Slider: {
        dotBorderColor: palette.slider,
        dotActiveBorderColor: palette.slider,
        colorPrimaryBorder: palette.slider,
        colorPrimaryBorderHover: palette.slider,
      },
      Notification: {
        colorSuccessBg: palette.notifySuccess,
        colorErrorBg: palette.notifyError,
        colorInfoBg: palette.notifyInfo,
        colorWarningBg: palette.notifyWarning,
      },
      Layout: {
        bodyBg: palette.paper,
        footerBg: palette.paper,
        headerBg: palette.container,
        headerColor: palette.text,
        siderBg: palette.sider,
        lightSiderBg: palette.sider,
        triggerBg: palette.trigger,
        triggerColor: palette.text,
        lightTriggerBg: palette.trigger,
        lightTriggerColor: palette.text,
      },
      Menu: {
        activeBarBorderWidth: 0,
        itemBg: "transparent",
        subMenuItemBg: "transparent",
        itemHeight: 28,
        itemMarginInline: 8,
        itemMarginBlock: 1,
        itemBorderRadius: ILLUSTRATION.radius,
        groupTitleFontSize: 11,
        groupTitleColor: palette.muted,
        itemColor: palette.text,
        itemHoverColor: palette.text,
        itemHoverBg: palette.hoverBg,
        itemSelectedBg: palette.selectedBg,
        itemSelectedColor: palette.selectedText,
        darkItemBg: "transparent",
        darkSubMenuItemBg: "transparent",
        darkGroupTitleColor: palette.muted,
        darkItemColor: palette.text,
        darkItemHoverColor: palette.text,
        darkItemHoverBg: palette.hoverBg,
        darkItemSelectedBg: palette.selectedBg,
        darkItemSelectedColor: palette.selectedText,
      },
      Tabs: { horizontalMargin: "0 0 12px 0" },
      Table: {
        headerBg: "transparent",
        headerColor: palette.muted,
        headerSplitColor: "transparent",
        borderColor: palette.strokeSoft,
        rowHoverBg: palette.hoverBg,
        headerBorderRadius: 0,
      },
      Alert: { withDescriptionPadding: "12px 16px" },
      Progress: {
        circleTextColor: palette.text,
        defaultColor: accent,
        remainingColor: palette.progressRemaining,
      },
    },
  };
}

const field = { classNames: { root: "pixo-ink-field" } };
const popup = { classNames: { root: "pixo-ink-popup" } };

export function illustrationConfig(dark: boolean): Omit<ConfigProviderProps, "children"> {
  return {
    theme: appTheme(dark),
    button: {
      autoInsertSpace: false,
      classNames: { root: "pixo-ink-button" },
    },
    modal: { classNames: { container: "pixo-ink-box" } },
    drawer: { classNames: { section: "pixo-ink-box" } },
    alert: { className: "pixo-ink-border" },
    colorPicker: { arrow: false, classNames: { root: "pixo-ink-box" } },
    popover: { classNames: { container: "pixo-ink-box" } },
    popconfirm: { classNames: { container: "pixo-ink-box" } },
    tooltip: {
      arrow: false,
      classNames: { root: "pixo-ink-tooltip", container: "pixo-ink-box" },
    },
    notification: {
      classNames: { root: "pixo-ink-notice", title: "pixo-ink-title" },
    },
    dropdown: popup,
    select: {
      classNames: {
        root: "pixo-ink-field",
        popup: { root: "pixo-ink-popup" },
      },
    },
    input: field,
    inputPassword: field,
    textArea: field,
    inputNumber: {
      classNames: { root: "pixo-ink-field", actions: "pixo-ink-actions" },
    },
    segmented: { classNames: { root: "pixo-ink-segmented" } },
    progress: {
      classNames: { rail: "pixo-progress-rail", track: "pixo-progress-track" },
      styles: { rail: { height: 8 }, track: { height: 8 } },
    },
  };
}
