import type { PluginUiHost } from "@pixo/plugin-sdk";
import css from "virtual:uno.css?inline";
import notesCss from "@plugins/notes/ui/notes.css?inline";
import en from "@plugins/notes/ui/lang/en.json";
import zhCN from "@plugins/notes/ui/lang/zh-CN.json";
import { setNotesCaller } from "@plugins/notes/ui/api";
import NotesPage from "@plugins/notes/ui/pages/Notes";
import { NotesPlace } from "@plugins/notes/ui/place";


export type NotesUiHost = PluginUiHost;

export function register(host: PluginUiHost) {
  host.addStyle(`${css}\n${notesCss}`);
  setNotesCaller((command, payload) => host.call(command, payload));
  host.i18n.addResourceBundle("zh-CN", "translation", zhCN, true, true);
  host.i18n.addResourceBundle("en", "translation", en, true, true);
  return { Page: NotesPage, place: NotesPlace };
}
