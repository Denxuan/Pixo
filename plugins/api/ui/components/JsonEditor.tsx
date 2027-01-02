import { json } from "@codemirror/lang-json";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";

import { useSettingsStore } from "@pixo/plugin-sdk";
import { inkFrameStyle, isDarkTheme } from "@pixo/plugin-sdk";

export default function JsonEditor({
  value,
  label,
  readOnly = false,
  height = "220px",
  minHeight = "120px",
  language = "json",
  onChange,
}: {
  value: string;
  label: string;
  readOnly?: boolean;
  height?: string;
  minHeight?: string;
  language?: "json" | "text";
  onChange?: (value: string) => void;
}) {
  const { token } = antdTheme.useToken();
  const mode = useSettingsStore((state) => state.mode);
  const systemDark = useSyncExternalStore(
    (onStoreChange) => {
      const query = window.matchMedia("(prefers-color-scheme: dark)");
      query.addEventListener("change", onStoreChange);
      return () => query.removeEventListener("change", onStoreChange);
    },
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
    () => false,
  );

  return (
    <CodeMirror
      value={value}
      height={height}
      minHeight={minHeight}
      theme={isDarkTheme(mode, systemDark) ? "dark" : "light"}
      extensions={[
        ...(language === "json" ? [json()] : []),
        EditorView.lineWrapping,
        EditorView.theme({
          "&": { height: "100%", maxHeight: "100%" },
          ".cm-scroller": { overflow: "auto" },
        }),
      ]}
      indentWithTab
      editable={!readOnly}
      readOnly={readOnly}
      aria-label={label}
      onChange={onChange}
      style={{ height, minHeight: height.endsWith("%") ? 0 : height, overflow: "hidden", ...inkFrameStyle(token, token.borderRadius) }}
    />
  );
}
