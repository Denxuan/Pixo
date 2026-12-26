type Caller = <T>(command: string, payload?: unknown) => Promise<T>;

let caller: Caller | null = null;

export function setNotesCaller(next: Caller | null) {
  caller = next;
}

export class NotesRequestError extends Error {
  readonly code: string;
  readonly params: Record<string, unknown>;

  constructor(code: string, params: Record<string, unknown> = {}) {
    super(code);
    this.name = "NotesRequestError";
    this.code = code;
    this.params = params;
  }
}

export function toNotesError(error: unknown): NotesRequestError {
  if (error instanceof NotesRequestError) return error;
  if (typeof error === "string") {
    try {
      return toNotesError(JSON.parse(error));
    } catch {
      return new NotesRequestError("unknown");
    }
  }
  if (error && typeof error === "object" && "code" in error) {
    const record = error as { code?: unknown; params?: unknown };
    const params = record.params && typeof record.params === "object" ? record.params as Record<string, unknown> : {};
    return new NotesRequestError(String(record.code), params);
  }
  return new NotesRequestError("unknown");
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!caller) throw new NotesRequestError("unknown");
  try {
    return await caller<T>(command, args);
  } catch (error) {
    throw toNotesError(error);
  }
}

export type NotesStatus = { enabled: boolean; dbPath: string };
export type NoteSummary = { id: number; title: string; preview: string; updatedAt: number; groupId?: number | null; path?: string | null };
export type FileNode = { name: string; path: string; dir: boolean; children: FileNode[] };
export type NotesWorkspace = { workspace: string | null; tree: FileNode[]; recent: NoteSummary[]; pending: Note[] };
export type Note = { id: number; title: string; body: string; updatedAt: number; path?: string | null; groupId?: number | null; missingFile?: boolean };
export type NoteGroup = { id: number; name: string };

export const notesStatus = () => call<NotesStatus>("notes.status");
export const notesSetEnabled = (enabled: boolean) => call<NotesStatus>("notes.set_enabled", { enabled });
export const notesList = (query = "") => call<NoteSummary[]>("notes.list", { query });
export const notesGet = (id: number) => call<Note>("notes.get", { id });
export const notesSave = (body: string, id?: number, groupId?: number | null) => call<Note>("notes.save", id ? { id, body } : groupId ? { body, groupId } : { body });
export const notesImport = (title: string) => call<Note & { cancelled?: boolean }>("notes.import", { title });
export const notesOpenPath = (path: string) => call<Note>("notes.open_path", { path });
export const notesOpenFolder = (title: string) => call<NotesWorkspace & { cancelled?: boolean }>("notes.open_folder", { title });
export const notesWorkspace = () => call<NotesWorkspace>("notes.workspace");
export const notesCreateFile = (title: string, path?: string | null) => call<Note & { cancelled?: boolean }>("notes.create_file", path ? { title, body: "", path } : { title, body: "" });
export const notesExportPending = (id: number, title: string) => call<Note & { cancelled?: boolean }>("notes.export_pending", { id, title });
export const notesSaveImage = (id: number, name: string, data: string) => call<{ path: string }>("notes.save_image", { id, title: name, body: data });
export const notesDelete = (id: number) => call<Record<string, never>>("notes.delete", { id });
export const notesImage = (id: number, src: string) => call<{ url: string }>("notes.image", { id, src });
export const notesGroups = () => call<NoteGroup[]>("notes.groups");
export const notesGroupCreate = (name: string) => call<NoteGroup>("notes.group_create", { title: name });
export const notesGroupRename = (id: number, name: string) => call<NoteGroup>("notes.group_rename", { id, title: name });
export const notesGroupDelete = (id: number) => call<Record<string, never>>("notes.group_delete", { id });
export const notesSetGroup = (id: number, groupId: number | null) => call<Note>("notes.set_group", { id, groupId });
