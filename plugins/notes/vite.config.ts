import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import AutoImport from "unplugin-auto-import/vite";
import UnoCSS from "unocss/vite";
import { presetWind3 } from "unocss";
// @ts-expect-error type error without @types/node package
import path from "node:path";
// @ts-expect-error type error without @types/node package
import { fileURLToPath } from "node:url";

const pluginRoot = path.dirname(fileURLToPath(import.meta.url));
const shim = (name: string) => path.join(pluginRoot, "shims", name);

export default defineConfig({
  root: pluginRoot,
  // Crepe's own UI still uses Vue's bundler build, which reads these at load time.
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
    __VUE_OPTIONS_API__: "true",
    __VUE_PROD_DEVTOOLS__: "false",
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: "false",
  },
  plugins: [
    AutoImport({
      dts: false,
      imports: [
        { react: ["useState", "useEffect", "useMemo", "useRef", "useSyncExternalStore"] },
        { "react-i18next": ["useTranslation"] },
        { "react-router": ["useLocation"] },
        {
          antd: [
            ["theme", "antdTheme"],
            "Alert",
            "Button",
            "Dropdown",
            "Empty",
            "Input",
            "Modal",
            "Segmented",
            "Tooltip",
            "Typography",
          ],
        },
      ],
    }),
    UnoCSS({
      presets: [presetWind3({ dark: "class" })],
      content: {
        filesystem: [
          path.join(pluginRoot, "ui/**/*.{ts,tsx}"),
          path.join(pluginRoot, "shims/**/*.{ts,tsx}"),
        ],
      },
    }),
    react(),
  ],
  resolve: {
    alias: [
      { find: "@/components/PaneGrip", replacement: path.join(pluginRoot, "../../src/components/PaneGrip.tsx") },
      { find: /^react$/, replacement: shim("react.ts") },
      { find: /^react\/jsx-runtime$/, replacement: shim("jsx-runtime.ts") },
      { find: /^react\/jsx-dev-runtime$/, replacement: shim("jsx-runtime.ts") },
      { find: /^antd$/, replacement: shim("antd.ts") },
      { find: /^@ant-design\/icons$/, replacement: shim("icons.ts") },
      { find: /^react-i18next$/, replacement: shim("i18n.ts") },
      { find: /^react-router$/, replacement: shim("router.ts") },
      { find: /^@tauri-apps\/api\/event$/, replacement: shim("event.ts") },
      { find: /^@tauri-apps\/plugin-opener$/, replacement: shim("opener.ts") },
      { find: /^@\/components\/Page$/, replacement: shim("page.tsx") },
      { find: /^@\/components\/ToolState$/, replacement: shim("tool-state.tsx") },
      { find: /^@\/components\/SettingGroup$/, replacement: shim("setting-group.tsx") },
      { find: /^@\/stores\/settings$/, replacement: shim("settings.ts") },
      { find: /^@\/utils\/theme$/, replacement: shim("theme.ts") },
      { find: /^@plugins\/notes/, replacement: pluginRoot },
    ],
  },
  build: {
    outDir: "target/ui",
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: {
      entry: path.join(pluginRoot, "ui/register.tsx"),
      formats: ["es"],
      fileName: () => "ui.js",
    },
    rollupOptions: {
      output: { codeSplitting: false },
    },
  },
});
