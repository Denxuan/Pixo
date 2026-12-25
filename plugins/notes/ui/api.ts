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
export type NoteSummary = { id: number; title: string; preview: string; updatedAt: number };
export type Note = { id: number; title: string; body: string; updatedAt: number };

export const notesStatus = () => call<NotesStatus>("notes.status");
export const notesSetEnabled = (enabled: boolean) => call<NotesStatus>("notes.set_enabled", { enabled });
export const notesList = (query = "") => call<NoteSummary[]>("notes.list", { query });
export const notesGet = (id: number) => call<Note>("notes.get", { id });
export const notesSave = (body: string, id?: number) => call<Note>("notes.save", id ? { id, body } : { body });
export const notesDelete = (id: number) => call<Record<string, never>>("notes.delete", { id });
