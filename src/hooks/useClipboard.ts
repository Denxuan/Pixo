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
import type { ClipFilter, ClipSummary, ClipboardSettings, ClipboardSettingsUpdate, ClipboardStatus } from "@/types/clipboard";
import { mergeHistory, quietCopy, readHistoryRange, suppressCopyEcho, type HistoryChange } from "@/utils/clipboardHistory";
import { clipboardErrorText } from "@/utils/clipboardMessage";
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
  const statusRequest = useRef(0);
  const [loadError, setLoadError] = useState<ClipboardRequestError | null>(null);
  const [settingsError, setSettingsError] = useState<ClipboardRequestError | null>(null);
  const loadRef = useRef<(cursor?: string, preserve?: boolean, extra?: number) => Promise<void>>(async () => {});
  const clearQuery = useCallback(() => {
    setQuery("");
    setDebouncedQuery("");
  }, []);
  const quietCopies = useRef(new Map<number, number>());
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
  const pendingDeleteRef = useRef<number | null>(null);
  const deleteTimer = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = useCallback(async (cursor?: string, preserve = true, extra = 0) => {
    if (!isDesktop()) {
      setLoading(false);
      return;
    }
    const token = ++request.current;
    setLoading(true);
    try {
      const selected = filterQuery(filter);
      const count = preserve ? itemsRef.current.length + extra + Number(pendingDeleteRef.current != null) : 0;
      const page = await readHistoryRange(
        (after, limit) => clipboardList({ query: debouncedQuery, ...selected, cursor: after, limit }),
        cursor, count, () => token === request.current,
      );
      if (!page || token !== request.current) return;
      const hidden = pendingDeleteRef.current;
      setItems((current) => mergeHistory(current, page.items, hidden, cursor));
      setNextCursor(page.nextCursor);
      if (!cursor) {
        const revision = ++statusRequest.current;
        const next = await clipboardStatus();
        if (token !== request.current || revision !== statusRequest.current) return;
        setStatus(next);
      }
      setLoadError(null);
    } catch (caught) {
      if (token !== request.current) return;
      setLoadError(toClipboardError(caught));
    } finally {
      if (token === request.current) setLoading(false);
    }
  }, [debouncedQuery, filter]);

  loadRef.current = load;

  async function commitPendingDelete() {
    const id = pendingDeleteRef.current;
    if (id == null) return;
    pendingDeleteRef.current = null;
    window.clearTimeout(deleteTimer.current);
    setPendingDeleteId(null);
    try {
      await clipboardDelete([id]);
    } catch (caught) {
      await loadRef.current(undefined, true, 1);
      throw toClipboardError(caught);
    }
  }

  useEffect(() => () => {
    window.clearTimeout(deleteTimer.current);
    const id = pendingDeleteRef.current;
    pendingDeleteRef.current = null;
    ++request.current;
    ++statusRequest.current;
    if (id != null) void clipboardDelete([id]).catch((caught: unknown) => {
      Modal.error({ content: clipboardErrorText(i18n.t, toClipboardError(caught)) });
    });
  }, []);

  useEffect(() => {
    setNextCursor(null);
    void load(undefined, false);
  }, [load]);

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;
    const stops: Array<() => void> = [];
    void clipboardGetSettings().then((current) => {
      if (alive) setSettings(current);
    }).catch((caught: unknown) => {
      if (alive) setSettingsError(toClipboardError(caught));
    });
    void listen<HistoryChange>("clipboard://changed", ({ payload }) => {
      if (!alive || suppressCopyEcho(quietCopies.current, payload, Date.now())) return;
      const extra = payload.id && payload.reason !== "removed" && !itemsRef.current.some(item => item.id === payload.id) ? 1 : 0;
      void loadRef.current(undefined, true, extra);
    }).then((stop) => {
      if (alive) stops.push(stop);
      else stop();
    }).catch((caught: unknown) => { if (alive) setError(toClipboardError(caught)); });
    void listen<ClipboardStatus>("clipboard://status", (event) => {
      if (!alive) return;
      ++statusRequest.current;
      setStatus(event.payload);
    }).then((stop) => {
      if (alive) stops.push(stop);
      else stop();
    }).catch((caught: unknown) => { if (alive) setError(toClipboardError(caught)); });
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
    error: error ?? loadError ?? settingsError,
    setError,
    reload: () => load(),
    loadMore: () => nextCursor && !loading ? load(nextCursor) : Promise.resolve(),
    refreshStatus: () => run(async () => {
      const revision = ++statusRequest.current;
      const next = await clipboardStatus();
      if (revision === statusRequest.current) setStatus(next);
      return next;
    }),
    copyItem: (id: number, options?: { plain?: boolean; paste?: boolean; reorder?: boolean }) => run(async () => {
      const copy = () => clipboardCopy(id, options);
      if (options?.reorder === false) return quietCopy(quietCopies.current, id, copy);
      quietCopies.current.delete(id);
      const result = await copy();
      setItems((current) => promoteClip(current, id));
      return result;
    }),
    pinItem: (id: number, pinned: boolean) => run(async () => {
      await clipboardSetPinned(id, pinned);
      setItems((current) => current.map((item) => item.id === id ? { ...item, pinned, pinKey: pinned ? item.pinKey : null } : item));
    }),
    pendingDeleteId,
    deleteItem: (id: number) => run(async () => {
      if (pendingDeleteRef.current != null && pendingDeleteRef.current !== id) await commitPendingDelete();
      if (pendingDeleteRef.current === id) return;
      if (!itemsRef.current.some(item => item.id === id)) return;
      pendingDeleteRef.current = id;
      setPendingDeleteId(id);
      setItems((current) => current.filter((entry) => entry.id !== id));
      window.clearTimeout(deleteTimer.current);
      deleteTimer.current = window.setTimeout(() => {
        void commitPendingDelete().catch((caught: unknown) => setError(toClipboardError(caught)));
      }, UNDO_DELETE_MS);
    }),
    undoDelete: () => {
      if (pendingDeleteRef.current == null) return;
      window.clearTimeout(deleteTimer.current);
      pendingDeleteRef.current = null;
      setPendingDeleteId(null);
      void loadRef.current(undefined, true, 1);
    },
    clearHistory: (keepPinned = true) => run(async () => {
      await commitPendingDelete();
      await clipboardClear(keepPinned);
      await loadRef.current(undefined, false);
    }),
    readNow: () => run(() => clipboardReadNow()),
    setPaused: (paused: boolean, minutes?: number) => run(async () => {
      const revision = ++statusRequest.current;
      const next = await clipboardSetPaused(paused, minutes);
      if (revision === statusRequest.current) setStatus(next);
    }),
    loadSettings: () => run(async () => {
      const current = await clipboardGetSettings();
      setSettingsError(null);
      setSettings(current);
      return current;
    }),
    saveSettings: (update: ClipboardSettingsUpdate) => run(async () => {
      const saved = await clipboardUpdateSettings(update);
      setSettingsError(null);
      setSettings(saved);
      const revision = ++statusRequest.current;
      const next = await clipboardStatus();
      if (revision === statusRequest.current) setStatus(next);
      return saved;
    }),
  };
}
