import { Crepe } from "@milkdown/crepe";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";
import crepeCss from "@milkdown/crepe/theme/common/style.css?inline";
import frameCss from "@milkdown/crepe/theme/frame.css?inline";
import frameDarkCss from "@milkdown/crepe/theme/frame-dark.css?inline";

import { openUrl } from "@tauri-apps/plugin-opener";
import { notesImage, notesSaveImage } from "@plugins/notes/ui/api";
import { readFileBase64 } from "@plugins/notes/ui/image";
import notesCss from "@plugins/notes/ui/notes.css?inline";
import { normalizeNoteBody } from "@plugins/notes/ui/body";
import { findInElement, revealHeadingIn, type EditorBridge } from "@plugins/notes/ui/find";
import { useSettingsStore } from "@pixo/plugin-sdk";
import { isDarkTheme } from "@pixo/plugin-sdk";

function crepeLocale(t: (key: string) => string, placeholder: string) {
  return {
    "placeholder.text": placeholder,
    "format.bold": t("zdx.label.notes.bold"),
    "format.italic": t("zdx.label.notes.italic"),
    "format.strikethrough": t("zdx.label.notes.strikethrough"),
    "format.inlineCode": t("zdx.label.notes.inlineCode"),
    "format.link": t("zdx.label.notes.link"),
    "link.placeholder": t("zdx.placeholder.notes.link"),
    "link.copy": t("zdx.label.notes.copyLink"),
    "link.edit": t("zdx.label.notes.editLink"),
    "link.remove": t("zdx.label.notes.removeLink"),
    "code.searchLanguage": t("zdx.placeholder.notes.searchLanguage"),
    "code.noResult": t("zdx.text.notes.noLanguageResult"),
    "code.noLanguage": t("zdx.text.notes.plainText"),
    "code.copy": t("zdx.label.notes.copyCode"),
    "code.edit": t("zdx.label.notes.editCode"),
    "code.hide": t("zdx.label.notes.hideCode"),
    "code.preview": t("zdx.label.notes.previewCode"),
    "code.previewLoading": t("zdx.text.notes.previewLoading"),
    "table.addRow": t("zdx.label.notes.addRow"),
    "table.addColumn": t("zdx.label.notes.addColumn"),
    "table.deleteRow": t("zdx.label.notes.deleteRow"),
    "table.deleteColumn": t("zdx.label.notes.deleteColumn"),
    "table.alignLeft": t("zdx.label.notes.alignLeft"),
    "table.alignCenter": t("zdx.label.notes.alignCenter"),
    "table.alignRight": t("zdx.label.notes.alignRight"),
  };
}

function ensureCrepeStyles(dark: boolean) {
  if (typeof document === "undefined") return;
  const id = dark ? "pixo-notes-crepe-dark" : "pixo-notes-crepe";
  if (!document.querySelector(`style[data-pixo-notes-crepe="${id}"]`)) {
    const style = document.createElement("style");
    style.dataset.pixoNotesCrepe = id;
    style.textContent = `${crepeCss}\n${dark ? frameDarkCss : frameCss}`;
    document.head.appendChild(style);
  }
  // Crepe CSS is appended after the page stylesheet, so the writing rules have to follow it.
  const existing = document.querySelector("style[data-pixo-notes-editor]");
  const editorStyle = existing instanceof HTMLStyleElement ? existing : document.createElement("style");
  editorStyle.dataset.pixoNotesEditor = "";
  editorStyle.textContent = notesCss;
  document.head.appendChild(editorStyle);
}

function CrepeEditor({
  noteId,
  value,
  label,
  placeholder,
  dark,
  language,
  locale,
  onChange,
}: {
  noteId: number;
  value: string;
  label: string;
  placeholder: string;
  dark: boolean;
  language: string;
  locale: Record<string, string>;
  onChange: (value: string) => void;
}) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEditor((root) => {
    ensureCrepeStyles(dark);
    const crepe = new Crepe({
      root,
      defaultValue: normalizeNoteBody(value),
      preserveSource: true,
      ariaLabel: label,
      locale,
      features: {
        [Crepe.Feature.ImageBlock]: true,
        [Crepe.Feature.Latex]: false,
        [Crepe.Feature.AI]: false,
        [Crepe.Feature.TopBar]: false,
        [Crepe.Feature.Frontmatter]: false,
        [Crepe.Feature.BlockEdit]: false,
        [Crepe.Feature.Toolbar]: false,
      },
      featureConfigs: {
        [Crepe.Feature.Placeholder]: { text: placeholder, mode: "block" },
        [Crepe.Feature.ImageBlock]: {
          proxyDomURL: async (url: string) => {
            if (/^https?:\/\//i.test(url) || url.startsWith("data:") || url.startsWith("blob:")) return url;
            try {
              return (await notesImage(noteId, url)).url;
            } catch {
              return url;
            }
          },
          onUpload: async (file: File) => {
            const data = await readFileBase64(file);
            return (await notesSaveImage(noteId, file.name || "image.png", data)).path;
          },
        },
      },
    });
    crepe.on((listener) => {
      listener.markdownUpdated((_ctx, markdown) => {
        onChangeRef.current(normalizeNoteBody(markdown));
      });
    });
    return crepe;
  }, [dark, label, language, locale, noteId, placeholder]);

  return <Milkdown />;
}

export default function LiveEditor({
  noteId,
  revision = 0,
  value,
  label,
  placeholder,
  onChange,
  onReady,
}: {
  noteId: number;
  revision?: number;
  value: string;
  label: string;
  placeholder: string;
  onChange: (value: string) => void;
  onReady: (bridge: EditorBridge | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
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
  const dark = isDarkTheme(mode, systemDark);
  const language = i18n.language || "zh-CN";
  const locale = useMemo(() => crepeLocale(t, placeholder), [language, placeholder, t]);

  useEffect(() => {
    onReadyRef.current({
      find(query, direction, reset) {
        const root = rootRef.current?.querySelector<HTMLElement>(".ProseMirror");
        if (!root) return { current: 0, total: 0 };
        return findInElement(root, query, direction, reset, cursor.current);
      },
      revealHeading(index) {
        const root = rootRef.current?.querySelector<HTMLElement>(".ProseMirror");
        if (root) revealHeadingIn(root, index);
      },
    });
    return () => onReadyRef.current(null);
  }, []);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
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
    return () => root.removeEventListener("click", onClick);
  }, []);

  return (
    <div ref={rootRef} className="pixo-notes-live">
      <MilkdownProvider key={`${noteId}:${revision}:${dark ? "dark" : "light"}:${language}`}>
        <CrepeEditor
          noteId={noteId}
          value={value}
          label={label}
          placeholder={placeholder}
          dark={dark}
          language={language}
          locale={locale}
          onChange={onChange}
        />
      </MilkdownProvider>
    </div>
  );
}
