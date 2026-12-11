import type { KeyboardEvent, PointerEvent, ReactNode } from "react";

const DEFAULT_PANE = 288;
const MIN_PANE = 200;
const MIN_DETAIL = 320;
const STORED_LIMIT = 1600;

function paneBounds(container: number): { min: number; max: number } {
  if (!Number.isFinite(container) || container <= 0) {
    return { min: MIN_PANE, max: STORED_LIMIT };
  }
  const max = Math.max(160, container - MIN_DETAIL);
  const min = Math.min(MIN_PANE, max);
  return { min, max: Math.max(min, max) };
}

function clampPane(width: number, container: number): number {
  const { min, max } = paneBounds(container);
  const value = Number.isFinite(width) ? width : DEFAULT_PANE;
  return Math.round(Math.min(max, Math.max(min, value)));
}

function storedPane(storageKey: string): number {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored == null || stored.trim() === "") return DEFAULT_PANE;
    const value = Number(stored);
    if (!Number.isFinite(value)) return DEFAULT_PANE;
    return clampPane(value, 0);
  } catch {
    return DEFAULT_PANE;
  }
}

function rememberPane(storageKey: string, width: number) {
  try {
    localStorage.setItem(storageKey, String(width));
  } catch {
    // The width still applies for this visit when storage is blocked.
  }
}

export default function EndpointSplit({
  start,
  end,
  storageKey = "pixo-docker-endpoint-pane",
  labelKey = "zdx.label.docker.resizeEndpoints",
}: {
  start: ReactNode;
  end: ReactNode;
  storageKey?: string;
  labelKey?: string;
}) {
  const { t } = useTranslation();
  const paneRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const [paneWidth, setPaneWidth] = useState(() => storedPane(storageKey));
  const [containerWidth, setContainerWidth] = useState(0);
  const [hot, setHot] = useState(false);
  const [focused, setFocused] = useState(false);
  const [resizing, setResizing] = useState(false);
  const savedWidth = useRef(paneWidth);
  const drag = useRef<{ pointerId: number; x: number; width: number } | null>(null);
  const bounds = paneBounds(containerWidth);

  useEffect(() => {
    const node = paneRef.current;
    if (!node) return;
    const apply = () => {
      const container = node.getBoundingClientRect().width;
      if (container < 1) return;
      setContainerWidth(container);
      if (drag.current) return;
      setPaneWidth(clampPane(savedWidth.current, container));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!resizing) return;
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
    };
  }, [resizing]);

  function commit(width: number) {
    const container = paneRef.current?.getBoundingClientRect().width ?? 0;
    const next = clampPane(width, container);
    savedWidth.current = next;
    setPaneWidth(next);
    rememberPane(storageKey, next);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The drag still tracks move events when the browser cannot capture this pointer.
    }
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      width: asideRef.current?.getBoundingClientRect().width ?? paneWidth,
    };
    setResizing(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const startDrag = drag.current;
    const container = paneRef.current?.getBoundingClientRect().width ?? 0;
    if (!startDrag || startDrag.pointerId !== event.pointerId || container < 1) return;
    setPaneWidth(clampPane(startDrag.width + event.clientX - startDrag.x, container));
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const startDrag = drag.current;
    if (!startDrag || startDrag.pointerId !== event.pointerId) return;
    drag.current = null;
    setResizing(false);
    setHot(event.currentTarget.matches(":hover"));
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (Math.abs(event.clientX - startDrag.x) < 2) return;
    commit(startDrag.width + event.clientX - startDrag.x);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = asideRef.current?.getBoundingClientRect().width ?? paneWidth;
    const step = event.shiftKey ? 48 : 16;
    if (event.key === "ArrowLeft") commit(current - step);
    else if (event.key === "ArrowRight") commit(current + step);
    else if (event.key === "Home") commit(bounds.min);
    else if (event.key === "End") commit(bounds.max);
    else return;
    event.preventDefault();
  }

  return (
    <div ref={paneRef} className="flex h-full min-h-0 min-w-0 flex-1">
      <aside ref={asideRef} className="flex h-full min-h-0 shrink-0 flex-col overflow-hidden" style={{ width: paneWidth }}>
        {start}
      </aside>
      <div className="relative z-10 w-2 shrink-0">
        <div
          aria-hidden
          className={hot || resizing || focused
            ? "pointer-events-none absolute inset-y-2 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            : "pointer-events-none absolute inset-y-2 left-1/2 w-0.5 -translate-x-1/2 rounded-full bg-border"}
        />
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t(labelKey)}
          aria-valuemin={bounds.min}
          aria-valuemax={bounds.max}
          aria-valuenow={paneWidth}
          tabIndex={0}
          className="absolute inset-y-0 -left-1 w-4 cursor-col-resize touch-none select-none"
          style={{ outline: "none" }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onPointerEnter={() => setHot(true)}
          onPointerLeave={() => { if (!drag.current) setHot(false); }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onDoubleClick={() => commit(DEFAULT_PANE)}
          onKeyDown={onKeyDown}
        />
      </div>
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        {end}
      </section>
    </div>
  );
}
