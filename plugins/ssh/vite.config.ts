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
        {
          react: ["useState", "useEffect", "useRef", "useCallback", "useMemo", "useSyncExternalStore"],
        },
        { "react-i18next": ["useTranslation"] },
        { "react-router": ["useLocation", "useNavigate"] },
        {
          antd: [
            ["theme", "antdTheme"],
            "Alert",
            "Button",
            "Checkbox",
            "Collapse",
            "Drawer",
            "Dropdown",
            "Empty",
            "Flex",
            "Form",
            "Input",
            "InputNumber",
            "List",
            "Modal",
            "Popconfirm",
            "Segmented",
            "Select",
            "Spin",
            "Switch",
            "Tabs",
            "Tag",
            "Tooltip",
            "Typography",
          ],
        },
        {
          "@ant-design/icons": [
            "AimOutlined",
            "ArrowLeftOutlined",
            "ApiOutlined",
            "CloseOutlined",
            "CloudOutlined",
            "CloudServerOutlined",
            "CodeOutlined",
            "DatabaseOutlined",
            "DeleteOutlined",
            "DesktopOutlined",
            "DisconnectOutlined",
            "EditOutlined",
            "FileAddOutlined",
            "FileOutlined",
            "FolderAddOutlined",
            "FontColorsOutlined",
            "ImportOutlined",
            "KeyOutlined",
            "FolderOutlined",
            "PlusOutlined",
            "ReloadOutlined",
            "SearchOutlined",
            "SettingOutlined",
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
      { find: "@pixo/plugin-sdk", replacement: path.resolve(pluginRoot, "../../plugin-sdk/runtime.ts") },
      { find: /^react$/, replacement: shim("react.ts") },
      { find: /^react\/jsx-runtime$/, replacement: shim("jsx-runtime.ts") },
      { find: /^react\/jsx-dev-runtime$/, replacement: shim("jsx-runtime.ts") },
      { find: /^antd$/, replacement: shim("antd.ts") },
      { find: /^@ant-design\/icons$/, replacement: shim("icons.ts") },
      { find: /^react-i18next$/, replacement: shim("i18n.ts") },
      { find: /^react-router$/, replacement: shim("router.ts") },
      { find: /^@plugins\/ssh/, replacement: pluginRoot },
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
