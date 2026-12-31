import { splitImage } from "@/api/screenshot";
import { listen } from "@tauri-apps/api/event";
import { LogicalPosition, getCurrentWindow } from "@tauri-apps/api/window";

import { screenshotCancel, screenshotFinish, screenshotGetSettings, screenshotScrollCopy, screenshotScrollRetry, screenshotScrollSave, screenshotScrollSetAuto, screenshotScrollSetSpeed, screenshotScrollStop, toScreenshotError } from "@/api/screenshot";
import { PreviewViewport, ZoomButtons, usePreviewZoom } from "@/components/PreviewZoom";
import { draggedOrigin } from "@/utils/screenshotGeometry";
import { screenshotErrorText } from "@/utils/screenshotMessage";
import { clampScrollSpeed, isScrollReason, scrollCanRetry, type ScrollReason } from "@/utils/scrollHud";

type ScrollResult = {
  preview: string;
  width: number;
  height: number;
  reason: ScrollReason;
};

export default function ScreenshotScrollHud() {
  const { t } = useTranslation();
  const [height, setHeight] = useState(0);
  const [preview, setPreview] = useState("");
  const [result, setResult] = useState<ScrollResult | null>(null);
  const [notice, setNotice] = useState("");
  const [auto, setAuto] = useState(false);
  const [driving, setDriving] = useState(false);
  const [inputFailed, setInputFailed] = useState(false);
  const [permission, setPermission] = useState(false);
  const [pointerOut, setPointerOut] = useState(false);
  const [matchLost, setMatchLost] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [grown, setGrown] = useState(0);
  const [dragging, setDragging] = useState(false);
  const finished = useRef(false);
  const busy = useRef(false);
  const touchedAuto = useRef(false);
  const session = useRef<number | null>(null);
  const generation = useRef(0);
  const zoom = usePreviewZoom();

  useEffect(() => {
    let alive = true;
    let stopBegin: (() => void) | undefined;
    let stopProgress: (() => void) | undefined;
    let stopResult: (() => void) | undefined;
    let stopStatus: (() => void) | undefined;
    const accept = (next: number) => {
      if (!Number.isFinite(next)) return false;
      if (generation.current === 0) generation.current = next;
      return next === generation.current;
    };
    void listen<{ sessionId: number; generation: number }>("screenshot://scroll-begin", (event) => {
      if (!alive || !Number.isFinite(event.payload.generation)) return;
      if (event.payload.generation < generation.current) return;
      generation.current = event.payload.generation;
      session.current = event.payload.sessionId;
      finished.current = false;
      busy.current = false;
      zoom.reset();
      setResult(null);
      setPreview("");
      setHeight(0);
      setGrown(0);
      setNotice("");
      setDriving(false);
      setPermission(false);
      setPointerOut(false);
      setMatchLost(false);
    }).then((unlisten) => {
      if (alive) stopBegin = unlisten;
      else unlisten();
    });
    void listen<{ sessionId: number; generation: number; height: number; preview?: string | null }>("screenshot://scroll", (event) => {
      if (!alive || !accept(event.payload.generation) || finished.current) return;
      setHeight((current) => {
        setGrown(Math.max(0, event.payload.height - current));
        return event.payload.height;
      });
      if (event.payload.preview) setPreview(`data:image/png;base64,${event.payload.preview}`);
    }).then((unlisten) => {
      if (alive) stopProgress = unlisten;
      else unlisten();
    });
    void listen<{ sessionId: number; generation: number; preview?: string | null; width: number; height: number; reason?: string }>("screenshot://scroll-result", (event) => {
      if (!alive || !accept(event.payload.generation)) return;
      session.current = event.payload.sessionId;
      finished.current = true;
      zoom.reset();
      setResult({
        preview: event.payload.preview ? `data:image/png;base64,${event.payload.preview}` : "",
        width: event.payload.width,
        height: event.payload.height,
        reason: isScrollReason(event.payload.reason) ? event.payload.reason : "normal",
      });
    }).then((unlisten) => {
      if (alive) stopResult = unlisten;
      else unlisten();
    });
    void listen<{ sessionId: number; generation: number; auto: boolean; driving: boolean; permission: boolean; inputFailed: boolean; pointerOut: boolean; matchLost: boolean; speed: number }>("screenshot://scroll-status", (event) => {
      if (!alive || !accept(event.payload.generation) || finished.current) return;
      setAuto(Boolean(event.payload.auto));
      setDriving(Boolean(event.payload.driving));
      setPermission(Boolean(event.payload.permission));
      setInputFailed(Boolean(event.payload.inputFailed));
      setPointerOut(Boolean(event.payload.pointerOut));
      setMatchLost(Boolean(event.payload.matchLost));
      setSpeed(clampScrollSpeed(event.payload.speed));
    }).then((unlisten) => {
      if (alive) stopStatus = unlisten;
      else unlisten();
    });
    void screenshotGetSettings().then((settings) => {
      if (alive && !touchedAuto.current) setAuto(Boolean(settings.scrollAuto));
    }).catch(() => undefined);
    return () => {
      alive = false;
      stopBegin?.();
      stopProgress?.();
      stopResult?.();
      stopStatus?.();
    };
  }, []);

  async function toggleAuto() {
    const next = !auto;
    touchedAuto.current = true;
    setAuto(next);
    try {
      await screenshotScrollSetAuto(next);
    } catch (caught) {
      setAuto(!next);
      setNotice(screenshotErrorText(t, toScreenshotError(caught)));
    }
  }

  async function copyResult() {
    const id = session.current;
    if (busy.current || id == null) return;
    busy.current = true;
    try {
      const copied = await screenshotScrollCopy(id);
      if (session.current !== id) return;
      if (copied.history === "skipped_too_large") {
        setNotice(t("zdx.text.screenshot.copiedNoHistory"));
        await new Promise(resolve => window.setTimeout(resolve, 1200));
        if (session.current !== id) return;
      }
      await screenshotFinish(id);
    } catch (caught) {
      if (session.current !== id) return;
      busy.current = false;
      setNotice(screenshotErrorText(t, toScreenshotError(caught)));
    }
  }

  async function downloadResult(part?:number) {
    const id = session.current;
    if (busy.current || id == null) return;
    busy.current = true;
    try {
      if(part){
        const total=await splitImage(part,undefined,id);
        if(session.current===id)setNotice(t("zdx.text.screenshot.partsSaved",{total}));
        return;
      }
      const saved = await screenshotScrollSave(id);
      if (session.current !== id) return;
      setNotice(t("zdx.text.screenshot.saved", { path: saved.path }));
    } catch (caught) {
      if (session.current === id) setNotice(screenshotErrorText(t, toScreenshotError(caught)));
    } finally {
      if (session.current === id) busy.current = false;
    }
  }

  function cancelResult() {
    if (session.current != null) void screenshotCancel(session.current).catch(caught => setNotice(screenshotErrorText(t, toScreenshotError(caught))));
  }

  async function retryResult() {
    const id = session.current;
    if (busy.current || id == null) return;
    busy.current = true;
    try {
      finished.current = false;
      setResult(null);
      await screenshotScrollRetry(id);
    } catch (caught) {
      if (session.current !== id) return;
      setNotice(screenshotErrorText(t, toScreenshotError(caught)));
    } finally {
      if (session.current === id) busy.current = false;
    }
  }

  async function changeSpeed(next: number) {
    const value = clampScrollSpeed(next);
    setSpeed(value);
    try {
      await screenshotScrollSetSpeed(value);
    } catch (caught) {
      setNotice(screenshotErrorText(t, toScreenshotError(caught)));
    }
  }

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    const surface = event.currentTarget;
    surface.setPointerCapture(event.pointerId);
    const origin = { x: event.screenX, y: event.screenY };
    const win = getCurrentWindow();
    let pointer = origin;
    let start = { x: 0, y: 0 };
    let ready = false;
    let stopped = false;
    let sending = false;
    let latest: { x: number; y: number } | null = null;
    const send = () => {
      if (sending || !latest || stopped) return;
      sending = true;
      const next = latest;
      latest = null;
      void win.setPosition(new LogicalPosition(next.x, next.y)).catch(() => {
        if (!stopped) setNotice(t("zdx.text.screenshot.error.unknown"));
      }).finally(() => {
        sending = false;
        if (!stopped) send();
      });
    };
    const move = (ev: PointerEvent) => {
      pointer = { x: ev.screenX, y: ev.screenY };
      if (!ready) return;
      latest = draggedOrigin(start, origin, pointer);
      send();
    };
    const end = () => {
      if (!stopped && ready && latest) {
        const next = latest;
        latest = null;
        void win.setPosition(new LogicalPosition(next.x, next.y)).catch(() => undefined);
      }
      stopped = true;
      setDragging(false);
      surface.removeEventListener("pointermove", move);
      surface.removeEventListener("pointerup", end);
      surface.removeEventListener("pointercancel", end);
      if (surface.hasPointerCapture(event.pointerId)) surface.releasePointerCapture(event.pointerId);
    };
    surface.addEventListener("pointermove", move);
    surface.addEventListener("pointerup", end);
    surface.addEventListener("pointercancel", end);
    setDragging(true);
    void Promise.all([win.outerPosition(), win.scaleFactor()]).then(([position, factor]) => {
      if (stopped) return;
      start = position.toLogical(factor || 1);
      ready = true;
      if (pointer.x === origin.x && pointer.y === origin.y) return;
      latest = draggedOrigin(start, origin, pointer);
      send();
    }).catch(() => {
      if (!stopped) setNotice(t("zdx.text.screenshot.error.unknown"));
      end();
    });
  }

  const shell = dragging
    ? "flex h-full w-full cursor-grabbing select-none flex-col bg-[#1c1c1c] text-white outline-none"
    : "flex h-full w-full cursor-grab select-none flex-col bg-[#1c1c1c] text-white outline-none";

  if (result) {
    return (
      <div
        className={shell}
        tabIndex={0}
        role="dialog"
        aria-label={t("zdx.label.screenshot.scrollDrag")}
        onPointerDown={onPointerDown}
        onKeyDown={(event) => {
          if (zoom.onKeyDown(event)) return;
          if (event.key === "Escape") {
            event.preventDefault();
            cancelResult();
            return;
          }
          if (event.key === "Enter" && !(event.target instanceof HTMLButtonElement)) {
            event.preventDefault();
            void copyResult();
          }
        }}
      >
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <PreviewViewport zoom={zoom} align="start">
            {result.preview ? (
              <img alt={t("zdx.text.screenshot.scrollResult")} className="max-h-full max-w-full" draggable={false} src={result.preview} />
            ) : (
              <p className="flex h-full items-center justify-center px-4 text-center text-sm">{t("zdx.text.screenshot.scrollResult")}</p>
            )}
          </PreviewViewport>
          <div className="absolute top-2 right-2 flex cursor-default gap-1 rounded-lg p-1" style={{ background: "rgba(28, 28, 28, 0.92)" }}>
            <ZoomButtons zoom={zoom} />
            <Popover trigger="click" title={t("zdx.label.screenshot.split")} content={<Flex vertical gap={6}>
            {[1080,1920,4096,8192,16384].filter(n=>Math.ceil(result.height/n)<=100&&n<result.height).map(n=><Button key={n} onClick={()=>void downloadResult(n)}>{t("zdx.label.screenshot.partPreset",{height:n,total:Math.ceil(result.height/n)})}</Button>)}
            {result.height<=1080&&<Button onClick={()=>void downloadResult(Math.max(128,Math.ceil(result.height/2)))}>{t("zdx.label.screenshot.split")}</Button>}
            </Flex>}><button className="h-8 w-8 cursor-pointer rounded-lg border-none bg-transparent text-white hover:bg-white/15" aria-label={t("zdx.label.screenshot.split")}><ScissorOutlined/></button></Popover>
            <IconButton label={t("zdx.label.screenshot.download")} onClick={() => void downloadResult()}>
              <ScrollGlyph name="download" />
            </IconButton>
            <IconButton label={t("zdx.label.screenshot.copy")} autoFocus onClick={() => void copyResult()}>
              <ScrollGlyph name="copy" />
            </IconButton>
            {scrollCanRetry(result.reason) ? (
              <IconButton label={t("zdx.label.screenshot.scrollRetry")} onClick={() => void retryResult()}>
                <ScrollGlyph name="retry" />
              </IconButton>
            ) : null}
            <IconButton label={t("zdx.label.screenshot.cancel")} onClick={() => cancelResult()}>
              <ScrollGlyph name="close" />
            </IconButton>
          </div>
          {notice ? <p className="absolute right-2 bottom-2 left-2 rounded bg-[#1c1c1c]/90 px-2 py-1 text-center text-sm">{notice}</p> : null}
        </div>
        <p className="flex h-10 shrink-0 items-center justify-center px-3 text-sm">{t(`zdx.text.screenshot.scrollEnd.${result.reason}`)} · {t("zdx.text.screenshot.size", { width: result.width, height: result.height })}</p>
      </div>
    );
  }

  return (
    <div
      className={shell}
      tabIndex={0}
      role="dialog"
      aria-label={t("zdx.label.screenshot.scrollDrag")}
      onPointerDown={onPointerDown}
      onKeyDown={(event) => {
        if (zoom.onKeyDown(event)) return;
        if (event.key !== "Escape") return;
        event.preventDefault();
        void screenshotScrollStop();
      }}
    >
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <PreviewViewport zoom={zoom} align="start">
          <div className="flex h-full w-full items-start justify-center px-2 pt-2">
            {preview ? (
              <img alt={t("zdx.text.screenshot.scrollPreview")} className="max-h-full max-w-full" draggable={false} src={preview} />
            ) : null}
          </div>
        </PreviewViewport>
        <div className="absolute top-2 right-2 flex cursor-default gap-1 rounded-lg p-1" style={{ background: "rgba(28, 28, 28, 0.92)" }}>
          <ZoomButtons zoom={zoom} />
          <IconButton label={t("zdx.label.screenshot.scrollDone")} autoFocus onClick={() => void screenshotScrollStop()}>
            <ScrollGlyph name="check" />
          </IconButton>
        </div>
      </div>
      <p className="shrink-0 px-3 pt-2 text-sm">{scrollHint()}</p>
      <p className="shrink-0 truncate px-3 py-2 text-sm">{t("zdx.text.screenshot.scrollProgressGrow", { height, grown })}</p>
      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-white/10 px-3 py-2">
        <span className="min-w-0 truncate text-sm">{t("zdx.label.screenshot.scrollAuto")}</span>
        <button
          type="button"
          role="switch"
          aria-checked={auto}
          aria-label={t("zdx.label.screenshot.scrollAuto")}
          className={auto ? "relative h-5 w-9 shrink-0 cursor-default rounded-full border-0 bg-[#3B82F6] p-0" : "relative h-5 w-9 shrink-0 cursor-default rounded-full border-0 bg-white/25 p-0"}
          onClick={() => void toggleAuto()}
        >
          <span className={auto ? "absolute top-0.5 left-4 h-4 w-4 rounded-full bg-white" : "absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white"} />
        </button>
      </div>
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2">
        <span className="min-w-0 truncate text-sm">{t("zdx.label.screenshot.scrollSpeed")}</span>
        <div className="flex gap-1">
          {[1, 2, 3].map((value) => (
            <button
              key={value}
              type="button"
              aria-label={t("zdx.label.screenshot.scrollSpeedValue", { speed: value })}
              aria-pressed={speed === value}
              className={speed === value ? "h-7 rounded-md border-0 bg-[#3B82F6] px-2 text-xs text-white" : "h-7 rounded-md border-0 bg-white/15 px-2 text-xs text-white"}
              onClick={() => void changeSpeed(value)}
            >
              {value}
            </button>
          ))}
        </div>
      </div>
      {notice ? <p className="shrink-0 px-3 pb-2 text-center text-sm">{notice}</p> : null}
    </div>
  );

  function scrollHint() {
    if (auto && inputFailed) return t("zdx.text.screenshot.scrollInputFailed");
    if (auto && permission) return t("zdx.text.screenshot.scrollNeedsAccess");
    if (matchLost) return t("zdx.text.screenshot.scrollMatchLost");
    if (pointerOut) return t("zdx.text.screenshot.scrollPointerOut");
    if (driving) return t("zdx.text.screenshot.scrollAutoOn");
    if (auto) return t("zdx.text.screenshot.scrollAutoWait");
    return t("zdx.text.screenshot.scrollManual");
  }
}

function IconButton({
  label,
  autoFocus = false,
  onClick,
  children,
}: {
  label: string;
  autoFocus?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip title={label} placement="bottom" mouseEnterDelay={0.2}>
      <span className="inline-flex">
        <button
          type="button"
          aria-label={label}
          autoFocus={autoFocus}
          onClick={onClick}
          className="flex h-8 w-8 cursor-default items-center justify-center rounded-lg border-0 bg-transparent p-0 text-white hover:bg-white/15"
        >
          {children}
        </button>
      </span>
    </Tooltip>
  );
}

function ScrollGlyph({ name }: { name: "check" | "close" | "copy" | "download" | "retry" }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      {name === "download" && <path d="M12 4 v10 M8 10 l4 4 4-4 M5 19 h14" />}
      {name === "copy" && <path d="M8 8 h10 v12 H8 z M6 16 H5 V4 h10 v2" />}
      {name === "close" && <path d="M7 7 l10 10 M17 7 L7 17" />}
      {name === "check" && <path d="M5 12 l5 5 L19 7" />}
      {name === "retry" && <path d="M4 12 a8 8 0 1 0 2.3-5.6 M4 5 v5 h5" />}
    </svg>
  );
}
