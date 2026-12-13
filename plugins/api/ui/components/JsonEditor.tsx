import { json } from "@codemirror/lang-json";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";

import { useSettingsStore } from "@/stores/settings";
import { inkFrameStyle, isDarkTheme } from "@/utils/theme";

const extensions = [json(), EditorView.lineWrapping];

export default function JsonEditor({
  value,
  label,
  readOnly = false,
  onChange,
}: {
  value: string;
  label: string;
  readOnly?: boolean;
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
      height="220px"
      minHeight="120px"
      theme={isDarkTheme(mode, systemDark) ? "dark" : "light"}
      extensions={extensions}
      indentWithTab
      editable={!readOnly}
      readOnly={readOnly}
      aria-label={label}
      onChange={onChange}
      style={{ overflow: "hidden", ...inkFrameStyle(token, token.borderRadius) }}
    />
  );
}
