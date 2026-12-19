import { listen } from "@tauri-apps/api/event";

import {
  clipboardClear,
  clipboardCopy,
  clipboardDelete,
  clipboardGetSettings,
  clipboardList,
  clipboardReadNow,
  clipboardSetPaused,
  clipboardSetPinned,
  clipboardStatus,
  clipboardUpdateSettings,
  toClipboardError,
  type ClipboardRequestError,
} from "@/api/clipboard";
import type { ClipFilter, ClipSummary, ClipboardSettings, ClipboardSettingsUpdate, ClipboardStatus, CopyResult } from "@/types/clipboard";
import { CLIP_LIST_PAGE_SIZE, QUIET_COPY_MS, quietCopySuppressed } from "@/utils/clipboardGesture";
import { isDesktop } from "@/utils/desktop";

function promoteClip(items: ClipSummary[], id: number): ClipSummary[] {
  const index = items.findIndex((item) => item.id === id);
  if (index < 0) return items;
  const item = { ...items[index], lastCopiedAt: Date.now() };
  const rest = items.filter((entry) => entry.id !== id);
  const at = item.pinned ? 0 : rest.findIndex((entry) => !entry.pinned);
  rest.splice(at < 0 ? rest.length : at, 0, item);
  return rest;
}

function filterQuery(filter: ClipFilter): { kind?: "text" | "image" | "files"; pinnedOnly: boolean } {
  if (filter === "pinned") return { pinnedOnly: true };
  if (filter === "all") return { pinnedOnly: false };
  return { kind: filter, pinnedOnly: false };
}

const UNDO_DELETE_MS = 6000;

function insertClip(list: ClipSummary[], item: ClipSummary, index: number) {
  if (list.some((entry) => entry.id === item.id)) return list;
  const next = [...list];
  next.splice(Math.min(Math.max(index, 0), next.length), 0, item);
  return next;
}

export function useClipboardHistory() {
  const [status, setStatus] = useState<ClipboardStatus | null>(null);
  const [settings, setSettings] = useState<ClipboardSettings | null>(null);
  const [items, setItems] = useState<ClipSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [filter, setFilter] = useState<ClipFilter>("all");
  const [loading, setLoading] = useState(isDesktop());
  const [error, setError] = useState<ClipboardRequestError | null>(null);
  const request = useRef(0);
  const loadRef = useRef<(cursor?: string) => Promise<void>>(async () => {});
  const clearQuery = useCallback(() => {
    setQuery("");
    setDebouncedQuery("");
  }, []);
  const suppressChangedUntil = useRef(0);
  const quietCopies = useRef(new Map<number, number>());
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
  const pendingDeleteRef = useRef<number | null>(null);
  const undoDeleteRef = useRef<{ item: ClipSummary; index: number } | null>(null);
  const deleteTimer = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = useCallback(async (cursor?: string) => {
    if (!isDesktop()) {
      setLoading(false);
      return;
    }
    const token = ++request.current;
    setLoading(true);
    try {
      const selected = filterQuery(filter);
      const page = await clipboardList({
        query: debouncedQuery,
        kind: selected.kind,
        pinnedOnly: selected.pinnedOnly,
        cursor,
        limit: CLIP_LIST_PAGE_SIZE,
      });
      if (token !== request.current) return;
      const hidden = pendingDeleteRef.current;
      const incoming = hidden == null ? page.items : page.items.filter((item) => item.id !== hidden);
      setItems((current) => cursor ? [...current, ...incoming] : incoming);
      setNextCursor(page.nextCursor);
      if (!cursor) setStatus(await clipboardStatus());
      setError(null);
    } catch (caught) {
      if (token !== request.current) return;
      setError(toClipboardError(caught));
    } finally {
      if (token === request.current) setLoading(false);
    }
  }, [debouncedQuery, filter]);

  loadRef.current = load;

  async function commitPendingDelete() {
    const id = pendingDeleteRef.current;
    const saved = undoDeleteRef.current;
    if (id == null || !saved) return;
    pendingDeleteRef.current = null;
    undoDeleteRef.current = null;
    window.clearTimeout(deleteTimer.current);
    setPendingDeleteId(null);
    try {
      await clipboardDelete([id]);
    } catch (caught) {
      setItems((current) => insertClip(current, saved.item, saved.index));
      throw toClipboardError(caught);
    }
  }

  useEffect(() => () => {
    window.clearTimeout(deleteTimer.current);
    const id = pendingDeleteRef.current;
    pendingDeleteRef.current = null;
    if (id != null) void clipboardDelete([id]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;
    const stops: Array<() => void> = [];
    void clipboardGetSettings().then((current) => {
      if (alive) setSettings(current);
    }).catch(() => undefined);
    void listen<{ id?: number }>("clipboard://changed", (event) => {
      if (Date.now() < suppressChangedUntil.current) return;
      const id = event.payload?.id;
      if (id != null && quietCopySuppressed(quietCopies.current, id, Date.now())) return;
      if (id != null) setItems((current) => promoteClip(current, id));
      void loadRef.current();
    }).then((stop) => {
      if (alive) stops.push(stop);
      else stop();
    });
    void listen<ClipboardStatus>("clipboard://status", (event) => {
      setStatus(event.payload);
    }).then((stop) => {
      if (alive) stops.push(stop);
      else stop();
    });
    return () => {
      alive = false;
      stops.forEach((stop) => stop());
    };
  }, []);

  async function run<T>(action: () => Promise<T>): Promise<T> {
    try {
      const value = await action();
      setError(null);
      return value;
    } catch (caught) {
      const next = toClipboardError(caught);
      if (next.code !== "needs_confirm") setError(next);
      throw next;
    }
  }

  return {
    status,
    settings,
    setSettings,
    items,
    nextCursor,
    query,
    setQuery,
    clearQuery,
    filter,
    setFilter,
    loading,
    error,
    setError,
    reload: () => load(),
    loadMore: () => nextCursor ? load(nextCursor) : Promise.resolve(),
    refreshStatus: () => run(async () => {
      const next = await clipboardStatus();
      setStatus(next);
      return next;
    }),
    copyItem: (id: number, options?: { plain?: boolean; paste?: boolean; reorder?: boolean }) => run(async () => {
      const result = await clipboardCopy(id, options);
      if (options?.reorder === false) quietCopies.current.set(id, Date.now() + QUIET_COPY_MS);
      else {
        quietCopies.current.delete(id);
        setItems((current) => promoteClip(current, id));
      }
      return result;
    }) as Promise<CopyResult>,
    suppressChanged: (ms = 1200) => {
      suppressChangedUntil.current = Date.now() + ms;
    },
    pinItem: (id: number, pinned: boolean) => run(async () => {
      await clipboardSetPinned(id, pinned);
      setItems((current) => current.map((item) => item.id === id ? { ...item, pinned, pinKey: pinned ? item.pinKey : null } : item));
    }),
    pendingDeleteId,
    deleteItem: (id: number) => run(async () => {
      if (pendingDeleteRef.current != null && pendingDeleteRef.current !== id) await commitPendingDelete();
      if (pendingDeleteRef.current === id) return;
      const index = itemsRef.current.findIndex((item) => item.id === id);
      if (index < 0) return;
      const item = itemsRef.current[index];
      pendingDeleteRef.current = id;
      undoDeleteRef.current = { item, index };
      setPendingDeleteId(id);
      setItems((current) => current.filter((entry) => entry.id !== id));
      window.clearTimeout(deleteTimer.current);
      deleteTimer.current = window.setTimeout(() => {
        void commitPendingDelete().catch((caught: unknown) => setError(toClipboardError(caught)));
      }, UNDO_DELETE_MS);
    }),
    undoDelete: () => {
      const saved = undoDeleteRef.current;
      window.clearTimeout(deleteTimer.current);
      pendingDeleteRef.current = null;
      undoDeleteRef.current = null;
      setPendingDeleteId(null);
      if (!saved) return;
      setItems((current) => insertClip(current, saved.item, saved.index));
    },
    clearHistory: (keepPinned = true) => run(async () => {
      await commitPendingDelete();
      await clipboardClear(keepPinned);
      await load();
    }),
    readNow: () => run(() => clipboardReadNow()),
    setPaused: (paused: boolean) => run(async () => {
      setStatus(await clipboardSetPaused(paused));
    }),
    loadSettings: () => run(async () => {
      const current = await clipboardGetSettings();
      setSettings(current);
      return current;
    }),
    saveSettings: (update: ClipboardSettingsUpdate) => run(async () => {
      const saved = await clipboardUpdateSettings(update);
      setSettings(saved);
      setStatus(await clipboardStatus());
      return saved;
    }),
  };
}
