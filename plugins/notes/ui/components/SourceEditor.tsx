import { markdown } from "@codemirror/lang-markdown";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";

import { useSettingsStore } from "@/stores/settings";
import { inkFrameStyle, isDarkTheme } from "@/utils/theme";

export default function SourceEditor({
  value,
  label,
  onChange,
}: {
  value: string;
  label: string;
  onChange: (value: string) => void;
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
      height="100%"
      minHeight="100%"
      theme={isDarkTheme(mode, systemDark) ? "dark" : "light"}
      extensions={[
        markdown(),
        EditorView.lineWrapping,
        EditorView.theme({
          "&": { height: "100%", maxHeight: "100%" },
          ".cm-scroller": { overflow: "auto" },
        }),
      ]}
      indentWithTab
      aria-label={label}
      onChange={onChange}
      style={{ height: "100%", minHeight: 0, overflow: "hidden", ...inkFrameStyle(token, token.borderRadius) }}
    />
  );
}
