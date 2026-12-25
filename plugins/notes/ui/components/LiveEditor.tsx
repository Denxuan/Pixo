import { Crepe } from "@milkdown/crepe";
import crepeCss from "@milkdown/crepe/theme/common/style.css?inline";
import frameCss from "@milkdown/crepe/theme/frame.css?inline";
import frameDarkCss from "@milkdown/crepe/theme/frame-dark.css?inline";

import { openUrl } from "@tauri-apps/plugin-opener";
import { useSettingsStore } from "@/stores/settings";
import { isDarkTheme } from "@/utils/theme";

function ensureCrepeStyles(dark: boolean) {
  if (typeof document === "undefined") return;
  const id = dark ? "pixo-notes-crepe-dark" : "pixo-notes-crepe";
  if (document.querySelector(`style[data-pixo-notes-crepe="${id}"]`)) return;
  const style = document.createElement("style");
  style.dataset.pixoNotesCrepe = id;
  style.textContent = `${crepeCss}\n${dark ? frameDarkCss : frameCss}`;
  document.head.appendChild(style);
}

export default function LiveEditor({
  noteId,
  value,
  label,
  placeholder,
  onChange,
}: {
  noteId: number;
  value: string;
  label: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Crepe | null>(null);
  const onChangeRef = useRef(onChange);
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
  const dark = isDarkTheme(mode, systemDark);
  onChangeRef.current = onChange;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    ensureCrepeStyles(dark);
    const crepe = new Crepe({
      root,
      defaultValue: value,
      preserveSource: true,
      ariaLabel: label,
      features: {
        [Crepe.Feature.ImageBlock]: false,
        [Crepe.Feature.Latex]: false,
        [Crepe.Feature.AI]: false,
        [Crepe.Feature.TopBar]: false,
        [Crepe.Feature.Frontmatter]: false,
      },
      featureConfigs: {
        [Crepe.Feature.Placeholder]: { text: placeholder, mode: "block" },
      },
    });
    crepe.on((listener) => {
      listener.markdownUpdated((_ctx, markdown) => {
        onChangeRef.current(markdown);
      });
    });
    let cancelled = false;
    void crepe.create().then(() => {
      if (cancelled) void crepe.destroy();
    });
    editorRef.current = crepe;

    function onClick(event: MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest("a");
      if (!link) return;
      const href = link.getAttribute("href") || "";
      event.preventDefault();
      if (href.startsWith("https://") || href.startsWith("http://")) {
        void openUrl(href);
      }
    }
    root.addEventListener("click", onClick);
    return () => {
      cancelled = true;
      root.removeEventListener("click", onClick);
      editorRef.current = null;
      void crepe.destroy();
    };
  }, [dark, label, noteId, placeholder]);

  return <div ref={rootRef} className="pixo-notes-live min-h-0 flex-1 overflow-auto" />;
}
