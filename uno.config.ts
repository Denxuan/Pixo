import { defineConfig, presetWind3 } from "unocss";

const color = (name: string) => `hsl(var(--${name}))`;

export default defineConfig({
  presets: [presetWind3({ dark: "class" })],
  theme: {
    colors: {
      border: color("border"),
      input: color("input"),
      ring: color("ring"),
      background: color("background"),
      foreground: color("foreground"),
      primary: { DEFAULT: color("primary"), foreground: color("primary-foreground") },
      secondary: { DEFAULT: color("secondary"), foreground: color("secondary-foreground") },
      destructive: { DEFAULT: color("destructive"), foreground: color("destructive-foreground") },
      muted: { DEFAULT: color("muted"), foreground: color("muted-foreground") },
      accent: { DEFAULT: color("accent"), foreground: color("accent-foreground") },
      popover: { DEFAULT: color("popover"), foreground: color("popover-foreground") },
      card: { DEFAULT: color("card"), foreground: color("card-foreground") },
      sidebar: {
        DEFAULT: color("sidebar"),
        foreground: color("sidebar-foreground"),
        accent: color("sidebar-accent"),
        "accent-foreground": color("sidebar-accent-foreground"),
        border: color("sidebar-border"),
      },
    },
    borderRadius: {
      lg: "var(--radius)",
      md: "calc(var(--radius) - 2px)",
      sm: "calc(var(--radius) - 4px)",
    },
  },
});
