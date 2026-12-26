import css from "virtual:uno.css?inline";
import notesCss from "@plugins/notes/ui/notes.css?inline";
import en from "@plugins/notes/ui/lang/en.json";
import zhCN from "@plugins/notes/ui/lang/zh-CN.json";
import { setNotesCaller } from "@plugins/notes/ui/api";
import NotesPage from "@plugins/notes/ui/pages/Notes";
import { NotesPlace } from "@plugins/notes/ui/place";

type HostI18n = {
  addResourceBundle: (language: string, namespace: string, resources: object, deep?: boolean, overwrite?: boolean) => void;
};

export type NotesUiHost = {
  call: <T = unknown>(command: string, payload?: unknown) => Promise<T>;
  i18n: HostI18n;
};

export function register(host: NotesUiHost) {
  if (typeof document !== "undefined" && !document.querySelector("style[data-pixo-notes]")) {
    const style = document.createElement("style");
    style.dataset.pixoNotes = "";
    style.textContent = `${css}\n${notesCss}`;
    document.head.appendChild(style);
  }
  setNotesCaller((command, payload) => host.call(command, payload));
  host.i18n.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return { Page: NotesPage, place: NotesPlace };
}
