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
const repoRoot = path.resolve(pluginRoot, "../..");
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
      { find: /^react$/, replacement: shim("react.ts") },
      { find: /^react\/jsx-runtime$/, replacement: shim("jsx-runtime.ts") },
      { find: /^react\/jsx-dev-runtime$/, replacement: shim("jsx-runtime.ts") },
      { find: /^antd$/, replacement: shim("antd.ts") },
      { find: /^@ant-design\/icons$/, replacement: shim("icons.ts") },
      { find: /^react-i18next$/, replacement: shim("i18n.ts") },
      { find: /^react-router$/, replacement: shim("router.ts") },
      { find: /^@\/components\/Page$/, replacement: shim("page.tsx") },
      { find: /^@\/components\/ToolState$/, replacement: shim("tool-state.tsx") },
      { find: /^@\/components\/SettingGroup$/, replacement: shim("setting-group.tsx") },
      { find: /^@\/stores\/settings$/, replacement: shim("settings.ts") },
      { find: /^@\/stores\/sshAppearance$/, replacement: path.join(pluginRoot, "ui/lib/sshAppearanceStore.ts") },
      { find: /^@\/api\/ssh$/, replacement: path.join(pluginRoot, "ui/api.ts") },
      { find: /^@\/types\/ssh$/, replacement: path.join(pluginRoot, "ui/types.ts") },
      { find: /^@\/components\/ssh\//, replacement: `${path.join(pluginRoot, "ui/components")}/` },
      { find: /^@\/utils\/sshAppearance$/, replacement: path.join(pluginRoot, "ui/lib/sshAppearance.ts") },
      { find: /^@\/utils\/sshMessage$/, replacement: path.join(pluginRoot, "ui/lib/sshMessage.ts") },
      { find: /^@\/utils\/sshTabs$/, replacement: path.join(pluginRoot, "ui/lib/sshTabs.ts") },
      { find: /^@\/utils\/sshSessions$/, replacement: path.join(pluginRoot, "ui/lib/sshSessions.ts") },
      { find: /^@\/utils\/sshTransfer$/, replacement: path.join(pluginRoot, "ui/lib/sshTransfer.ts") },
      { find: /^@\/utils\/sshTerminalKey$/, replacement: path.join(pluginRoot, "ui/lib/sshTerminalKey.ts") },
      { find: /^@\/utils\/sshDrop$/, replacement: path.join(pluginRoot, "ui/lib/sshDrop.ts") },
      { find: /^@\/utils\/sshLayout$/, replacement: path.join(pluginRoot, "ui/lib/sshLayout.ts") },
      { find: /^@\/utils\/sshLinks$/, replacement: path.join(pluginRoot, "ui/lib/sshLinks.ts") },
      { find: /^@\/utils\/sshQuote$/, replacement: path.join(pluginRoot, "ui/lib/sshQuote.ts") },
      { find: /^@\/utils\/sshOutput$/, replacement: path.join(pluginRoot, "ui/lib/sshOutput.ts") },
      { find: /^@\//, replacement: `${repoRoot}/src/` },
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
