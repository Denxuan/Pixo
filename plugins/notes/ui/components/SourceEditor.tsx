import { markdown } from "@codemirror/lang-markdown";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";

import type { EditorBridge } from "@plugins/notes/ui/find";
import { useSettingsStore } from "@pixo/plugin-sdk";
import { isDarkTheme } from "@pixo/plugin-sdk";

export default function SourceEditor({
  value,
  label,
  onChange,
  onReady,
}: {
  value: string;
  label: string;
  onChange: (value: string) => void;
  onReady: (bridge: EditorBridge | null) => void;
}) {
  const viewRef = useRef<EditorView | null>(null);
  const cursor = useRef({ index: -1 });
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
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

  useEffect(() => {
    onReadyRef.current({
      find(query, direction, reset) {
        const view = viewRef.current;
        const needle = query.trim().toLocaleLowerCase();
        if (!view || !needle) {
          cursor.current.index = -1;
          return { current: 0, total: 0 };
        }
        const hay = view.state.doc.toString().toLocaleLowerCase();
        const hits: number[] = [];
        let from = 0;
        while (from <= hay.length) {
          const at = hay.indexOf(needle, from);
          if (at < 0) break;
          hits.push(at);
          from = at + Math.max(needle.length, 1);
        }
        if (hits.length === 0) {
          cursor.current.index = -1;
          return { current: 0, total: 0 };
        }
        if (reset || cursor.current.index < 0) cursor.current.index = direction === 1 ? 0 : hits.length - 1;
        else cursor.current.index = (cursor.current.index + direction + hits.length) % hits.length;
        const start = hits[cursor.current.index];
        view.dispatch({ selection: { anchor: start, head: start + needle.length }, scrollIntoView: true });
        view.focus();
        return { current: cursor.current.index + 1, total: hits.length };
      },
      revealHeading(index) {
        const view = viewRef.current;
        if (!view) return;
        const lines = view.state.doc.toString().split("\n");
        let seen = -1;
        let fence = false;
        let lineNumber = 1;
        for (const line of lines) {
          if (/^\s*```/.test(line)) fence = !fence;
          else if (!fence && /^(#{1,6})\s+/.test(line)) {
            seen += 1;
            if (seen === index) break;
          }
          lineNumber += 1;
        }
        if (seen !== index) return;
        const pos = view.state.doc.line(Math.min(lineNumber, view.state.doc.lines)).from;
        view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
        view.focus();
      },
    });
    return () => onReadyRef.current(null);
  }, []);

  return (
    <div className="pixo-notes-source">
      <CodeMirror
        value={value}
        height="100%"
        minHeight="100%"
        theme={isDarkTheme(mode, systemDark) ? "dark" : "light"}
        onCreateEditor={(view) => {
          viewRef.current = view;
        }}
        extensions={[
          markdown(),
          EditorView.lineWrapping,
          EditorView.theme({
            "&": { height: "100%", maxHeight: "100%", background: "transparent" },
            ".cm-scroller": { overflow: "auto" },
          }),
        ]}
        indentWithTab
        aria-label={label}
        onChange={onChange}
        basicSetup={{ foldGutter: false, lineNumbers: false }}
      />
    </div>
  );
}
