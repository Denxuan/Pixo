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
  plugins: [
    AutoImport({
      dts: false,
      imports: [
        { react: ["useState", "useEffect", "useLayoutEffect", "useRef"] },
        { "react-i18next": ["useTranslation"] },
        { "react-router": ["useLocation", "useNavigate"] },
        { antd: ["Alert", "Button", "Dropdown", "Drawer", "Flex", "Input", "Modal", "Segmented", "Spin", "Table", "Tag", "Typography"] },
        { "@ant-design/icons": ["EllipsisOutlined"] },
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
      { find: "@/components/WorkspaceMenu", replacement: path.join(pluginRoot, "../../src/components/WorkspaceMenu.tsx") },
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
      { find: /^@\/hooks\/useHostOs$/, replacement: shim("host-os.ts") },
      { find: /^@\/utils\/desktop$/, replacement: shim("desktop.ts") },
      { find: /^@\/utils\/toolToggle$/, replacement: shim("tool-toggle.ts") },
      { find: /^@plugins\/brew/, replacement: pluginRoot },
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
