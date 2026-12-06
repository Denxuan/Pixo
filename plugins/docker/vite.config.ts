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
        { react: ["useState", "useEffect", "useRef", "useCallback", "useId", "useSyncExternalStore"] },
        { "react-i18next": ["useTranslation"] },
        { "react-router": ["useLocation", "useNavigate"] },
        {
          antd: [
            ["theme", "antdTheme"],
            "Alert",
            "AutoComplete",
            "Button",
            "Checkbox",
            "Drawer",
            "Dropdown",
            "Empty",
            "Flex",
            "Form",
            "Input",
            "Modal",
            "Progress",
            "Radio",
            "Segmented",
            "Select",
            "Space",
            "Spin",
            "Switch",
            "Table",
            "Tabs",
            "Tag",
            "Tooltip",
            "Typography",
          ],
        },
        {
          "@ant-design/icons": [
            "ArrowUpOutlined",
            "ClearOutlined",
            "CloseOutlined",
            "CloudDownloadOutlined",
            "CloudServerOutlined",
            "CodeOutlined",
            "DeleteOutlined",
            "EditOutlined",
            "EllipsisOutlined",
            "EyeOutlined",
            "FileTextOutlined",
            "FolderOpenOutlined",
            "FolderOutlined",
            "ImportOutlined",
            "InfoCircleOutlined",
            "LinkOutlined",
            "PlayCircleOutlined",
            "PlusOutlined",
            "PoweroffOutlined",
            "RedoOutlined",
            "ReloadOutlined",
            "RightOutlined",
            "SettingOutlined",
            "SyncOutlined",
            "UploadOutlined",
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
      { find: /^react$/, replacement: shim("react.ts") },
      { find: /^react\/jsx-runtime$/, replacement: shim("jsx-runtime.ts") },
      { find: /^react\/jsx-dev-runtime$/, replacement: shim("jsx-runtime.ts") },
      { find: /^antd$/, replacement: shim("antd.ts") },
      { find: /^@ant-design\/icons$/, replacement: shim("icons.ts") },
      { find: /^react-i18next$/, replacement: shim("i18n.ts") },
      { find: /^react-router$/, replacement: shim("router.ts") },
      { find: /^@tauri-apps\/api\/core$/, replacement: shim("channel.ts") },
      { find: /^@tauri-apps\/api\/event$/, replacement: shim("event.ts") },
      { find: /^@tauri-apps\/plugin-opener$/, replacement: shim("opener.ts") },
      { find: /^@\/components\/Page$/, replacement: shim("page.tsx") },
      { find: /^@\/components\/ToolState$/, replacement: shim("tool-state.tsx") },
      { find: /^@\/components\/SettingGroup$/, replacement: shim("setting-group.tsx") },
      { find: /^@\/components\/ssh\//, replacement: `${path.resolve(pluginRoot, "../ssh/ui/components")}/` },
      { find: /^@\/api\/ssh$/, replacement: shim("ssh.ts") },
      { find: /^@\/utils\/desktop$/, replacement: shim("desktop.ts") },
      { find: /^@\/utils\/toolToggle$/, replacement: shim("tool-toggle.ts") },
      { find: /^@\/utils\/theme$/, replacement: shim("theme.ts") },
      { find: /^@\/utils\/sshAppearance$/, replacement: path.resolve(pluginRoot, "../ssh/ui/lib/sshAppearance.ts") },
      { find: /^@\/utils\/sshMessage$/, replacement: path.resolve(pluginRoot, "../ssh/ui/lib/sshMessage.ts") },
      { find: /^@\/utils\/sshLayout$/, replacement: path.resolve(pluginRoot, "../ssh/ui/lib/sshLayout.ts") },
      { find: /^@\/types\/ssh$/, replacement: path.resolve(pluginRoot, "../ssh/ui/types.ts") },
      { find: /^@\/stores\/settings$/, replacement: shim("settings.ts") },
      { find: /^@\/stores\/sshAppearance$/, replacement: path.resolve(pluginRoot, "../ssh/ui/lib/sshAppearanceStore.ts") },
      { find: /^@plugins\/docker/, replacement: pluginRoot },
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