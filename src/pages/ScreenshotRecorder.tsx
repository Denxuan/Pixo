import { trimRecording } from "@/api/screenshot";
import { listen } from "@tauri-apps/api/event";
import { LogicalPosition, getCurrentWindow } from "@tauri-apps/api/window";

import { screenshotRecordClose, screenshotRecordCopy, screenshotRecordDiscard, screenshotRecordDownload, screenshotRecordMeta, screenshotRecordPause, screenshotRecordPreview, screenshotRecordResume, screenshotRecordStop, toScreenshotError } from "@/api/screenshot";
import { PreviewViewport, ZoomButtons, usePreviewZoom } from "@/components/PreviewZoom";
import { RECORD_SEEK_SECONDS, clampSeek, formatRecordBytes, ignoreRecordRepeat } from "@/utils/recordUi";
import { draggedOrigin } from "@/utils/screenshotGeometry";
import { screenshotErrorText } from "@/utils/screenshotMessage";

type RecordPhase = "recording" | "paused" | "exporting" | "saved" | "error";
type RecordFormat = "gif" | "mp4";
type LeaveAsk = "close" | null;

type RecordPayload = {
  phase?: RecordPhase;
  format?: RecordFormat;
  code?: string;
  params?: Record<string, unknown>;
  generation?: number;
  bytes?: number;
  mic?: number;
  progress?: number;
  interrupted?: boolean;
  audioFailed?: boolean;
};

function isFormat(value: unknown): value is RecordFormat {
  return value === "gif" || value === "mp4";
}

function formatLabel(format: RecordFormat) {
  return format === "mp4" ? "MP4" : "GIF";
}

function formatClock(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export default function ScreenshotRecorder() {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const rootRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef("");
  const videoRef = useRef<HTMLVideoElement>(null);
  const [phase, setPhase] = useState<RecordPhase>("recording");
  const [format, setFormat] = useState<RecordFormat>("gif");
  const [elapsed, setElapsed] = useState(0);
  const [message, setMessage] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const [bytes, setBytes] = useState(0);
  const [mic, setMic] = useState(0);
  const [progress, setProgress] = useState(0);
  const [leaveAsk, setLeaveAsk] = useState<LeaveAsk>(null);
  const [playing, setPlaying] = useState(true);
  const [muted, setMuted] = useState(false);
  const [current, setCurrent] = useState(0);
  const [range,setRange]=useState<[number,number]>();
  const [trimming,setTrimming]=useState(false);
  async function exportRange(){
    const generation=generationRef.current;
    if(!range||generation==null||trimming)return;
    setTrimming(true);setNotice("");
    try{
      const path=await trimRecording(generation,Math.round(range[0]*1000),Math.round(range[1]*1000));
      setNotice(t("zdx.text.screenshot.saved",{path}));setRange(undefined);
    }catch(e){setNotice(screenshotErrorText(t,toScreenshotError(e)));setRange(undefined)}
    finally{setTrimming(false)}
  }
  const [duration, setDuration] = useState(0);
  const phaseRef = useRef<RecordPhase>("recording");
  const elapsedBaseRef = useRef(0);
  const runStartedRef = useRef(Date.now());
  const generationRef = useRef<number | undefined>(undefined);
  const zoom = usePreviewZoom();
  phaseRef.current = phase;

  useEffect(() => {
    rootRef.current?.focus();
  }, [phase, leaveAsk]);

  useEffect(() => {
    let alive = true;
    let generation = 0;
    let stop: (() => void) | undefined;
    const dropMedia = () => {
      if (mediaRef.current) URL.revokeObjectURL(mediaRef.current);
      mediaRef.current = "";
      setMediaUrl("");
      zoom.reset();
    };
    const loadMedia = (token: number, reportError: boolean) => {
      void screenshotRecordMeta().then(async (meta) => {
        if (!alive || token !== generation || !isFormat(meta.format)) return;
        if (generationRef.current != null && generationRef.current !== meta.generation) return;
        generationRef.current = meta.generation;
        setBytes(meta.bytes);
        const url = await screenshotRecordPreview(meta.generation, meta.format);
        if (!alive || token !== generation) {
          URL.revokeObjectURL(url);
          return;
        }
        dropMedia();
        mediaRef.current = url;
        setFormat(meta.format);
        setMediaUrl(url);
        setPhase("saved");
      }).catch((error) => {
        if (!alive || token !== generation || !reportError) return;
        setNotice(screenshotErrorText(tRef.current, toScreenshotError(error)));
      });
    };
    const rememberFormat = (value: unknown) => {
      if (!isFormat(value)) return;
      setFormat(value);
    };
    const acceptGeneration = (value: unknown) => {
      if (typeof value !== "number" || !Number.isFinite(value)) return true;
      if (generationRef.current == null) generationRef.current = value;
      return value === generationRef.current;
    };
    void listen<RecordPayload>("screenshot://record", (event) => {
      const payload = event.payload;
      if (!acceptGeneration(payload.generation) && payload.phase !== "recording") return;
      if (typeof payload.generation === "number") generationRef.current = payload.generation;
      if (typeof payload.bytes === "number") setBytes(payload.bytes);
      if (typeof payload.mic === "number") setMic(payload.mic);
      if (typeof payload.progress === "number") setProgress(payload.progress);
      if (payload.phase === "paused") {
        if (phaseRef.current === "recording") {
          const next = elapsedBaseRef.current + (Date.now() - runStartedRef.current);
          elapsedBaseRef.current = next;
          setElapsed(next);
        }
        setPhase("paused");
        return;
      }
      if (payload.phase === "recording") {
        // Periodic telemetry must not restart the clock or clear the microphone level.
        if (payload.bytes != null) return;
        rememberFormat(payload.format);
        if (phaseRef.current === "paused") {
          runStartedRef.current = Date.now();
          setPhase("recording");
          return;
        }
        generation += 1;
        dropMedia();
        setPhase("recording");
        setMessage("");
        setNotice("");
        setLeaveAsk(null);
        elapsedBaseRef.current = 0;
        runStartedRef.current = Date.now();
        setElapsed(0);
        setBytes(0);
        setMic(0);
        setProgress(0);
        return;
      }
      if (payload.phase === "exporting") {
        rememberFormat(payload.format);
        setPhase("exporting");
        return;
      }
      if (payload.phase === "saved") {
        const token = generation;
        rememberFormat(payload.format);
        setPhase("saved");
        setNotice([
          payload.interrupted && tRef.current("zdx.text.screenshot.recordInterrupted"),
          payload.audioFailed && tRef.current("zdx.text.screenshot.recordAudioFailed"),
        ].filter(Boolean).join(" "));
        loadMedia(token, true);
        return;
      }
      if (payload.phase === "error") {
        setPhase("error");
        setMessage(screenshotErrorText(tRef.current, toScreenshotError(payload)));
      }
    }).then((unlisten) => {
      if (alive) stop = unlisten;
      else unlisten();
    });
    loadMedia(generation, false);
    return () => {
      alive = false;
      stop?.();
      dropMedia();
    };
  }, []);

  useEffect(() => {
    if (phase !== "saved" || format !== "mp4") return;
    const video = videoRef.current;
    if (!video) return;
    video.muted = muted;
    const sync = () => {
      setCurrent(video.currentTime);
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
      setPlaying(!video.paused);
    };
    video.addEventListener("timeupdate", sync);
    video.addEventListener("loadedmetadata", sync);
    video.addEventListener("play", sync);
    video.addEventListener("pause", sync);
    void video.play().catch(() => {
      video.muted = true;
      setMuted(true);
      void video.play().catch(() => undefined);
    });
    return () => {
      video.removeEventListener("timeupdate", sync);
      video.removeEventListener("loadedmetadata", sync);
      video.removeEventListener("play", sync);
      video.removeEventListener("pause", sync);
    };
  }, [phase, format, mediaUrl, muted]);

  useEffect(() => {
    if (phase !== "recording") return;
    const timer = window.setInterval(() => {
      setElapsed(elapsedBaseRef.current + (Date.now() - runStartedRef.current));
    }, 200);
    return () => window.clearInterval(timer);
  }, [phase]);

  function togglePause() {
    if (phase === "recording") void screenshotRecordPause(generationRef.current).catch((error) => setNotice(screenshotErrorText(t, toScreenshotError(error))));
    if (phase === "paused") void screenshotRecordResume(generationRef.current).catch((error) => setNotice(screenshotErrorText(t, toScreenshotError(error))));
  }

  function askLeave() {
    if(range)return;
    setLeaveAsk("close");
  }

  async function saveAndClose() {
    try {
      const saved = await screenshotRecordDownload(generationRef.current);
      setNotice(t("zdx.text.screenshot.saved", { path: saved.path }));
      await screenshotRecordClose(generationRef.current);
    } catch (error) {
      setNotice(screenshotErrorText(t, toScreenshotError(error)));
    }
  }

  function discardAndClose() {
    void screenshotRecordDiscard().catch((error) => setNotice(screenshotErrorText(t, toScreenshotError(error))));
  }

  function togglePlay() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  }

  function seekBy(delta: number) {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = clampSeek(video.currentTime, video.duration || 0, delta);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if(range)return;
    if (zoom.onKeyDown(event)) return;
    if (leaveAsk) {
      if (event.key === "Escape" && !ignoreRecordRepeat(event)) {
        event.preventDefault();
        setLeaveAsk(null);
      }
      return;
    }
    if ((event.key === " " || event.key === "Spacebar") && (phase === "recording" || phase === "paused")) {
      event.preventDefault();
      if (!ignoreRecordRepeat(event)) togglePause();
      return;
    }
    if (phase === "saved" && format === "mp4") {
      if (event.key === " " || event.key === "Spacebar") {
        event.preventDefault();
        if (!ignoreRecordRepeat(event)) togglePlay();
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        seekBy(-RECORD_SEEK_SECONDS);
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        seekBy(RECORD_SEEK_SECONDS);
        return;
      }
      if (event.key === "m" || event.key === "M") {
        event.preventDefault();
        setMuted((value) => !value);
        return;
      }
    }
    if (event.key === "Escape" && (phase === "recording" || phase === "paused")) {
      event.preventDefault();
      if (!ignoreRecordRepeat(event)) void screenshotRecordStop(generationRef.current);
      return;
    }
    if (event.key === "Escape" && phase === "saved") {
      event.preventDefault();
      if (!ignoreRecordRepeat(event)) askLeave();
    }
  }

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (event.button !== 0) return;
    if (target.closest("button, input") && !target.closest("[data-drag-handle]")) return;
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

  async function downloadFile() {
    try {
      const saved = await screenshotRecordDownload(generationRef.current);
      setNotice(t("zdx.text.screenshot.saved", { path: saved.path }));
    } catch (error) {
      setNotice(screenshotErrorText(t, toScreenshotError(error)));
    }
  }

  async function copyFile() {
    if(range)return;
    try {
      await screenshotRecordCopy(generationRef.current);
      await screenshotRecordClose(generationRef.current);
    } catch (error) {
      setNotice(screenshotErrorText(t, toScreenshotError(error)));
    }
  }

  const leaveDialog = leaveAsk ? (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 p-3" onPointerDown={(event) => event.stopPropagation()}>
      <div role="dialog" aria-label={t("zdx.text.screenshot.recordLeaveTitle")} className="flex w-full max-w-xs flex-col gap-2 rounded-lg p-3 text-sm" style={{ background: "rgba(28, 28, 28, 0.96)" }}>
        <p>{t("zdx.text.screenshot.recordLeaveTitle")}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="h-8 rounded-lg border-0 bg-[#3B82F6] px-3 text-white" onClick={() => void saveAndClose()}>{t("zdx.label.screenshot.recordSave")}</button>
          <button type="button" className="h-8 rounded-lg border-0 bg-transparent px-3 text-white hover:bg-white/15" onClick={() => discardAndClose()}>{t("zdx.label.screenshot.recordDiscard")}</button>
          <button type="button" className="h-8 rounded-lg border-0 bg-transparent px-3 text-white hover:bg-white/15" onClick={() => setLeaveAsk(null)}>{t("zdx.label.screenshot.cancel")}</button>
        </div>
      </div>
    </div>
  ) : null;

  if (phase === "saved") {
    return (
      <div
        ref={rootRef}
        tabIndex={0}
        role="dialog"
        aria-label={t("zdx.label.screenshot.recordDrag")}
        className={dragging ? "relative h-screen w-screen cursor-grabbing overflow-hidden bg-black text-white outline-none" : "relative h-screen w-screen cursor-grab overflow-hidden bg-black text-white outline-none"}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onContextMenu={(event) => event.preventDefault()}
      >
        {mediaUrl && format === "mp4" ? (
          <PreviewViewport zoom={zoom}>
            <video ref={videoRef} src={mediaUrl} onError={() => setNotice((current) => current || t("zdx.text.screenshot.recordPreviewFailed"))} aria-label={t("zdx.label.screenshot.recordPreview")} className="pointer-events-none h-full w-full object-contain" playsInline />
          </PreviewViewport>
        ) : mediaUrl ? (
          <PreviewViewport zoom={zoom}>
            <img src={mediaUrl} alt={t("zdx.label.screenshot.recordPreview")} className="pointer-events-none h-full w-full object-contain" draggable={false} />
          </PreviewViewport>
        ) : (
          <div className="h-full w-full" aria-busy="true" />
        )}
        <div className="absolute top-2 right-2 flex cursor-default gap-1 rounded-lg p-1" style={{ background: "rgba(28, 28, 28, 0.92)" }} onPointerDown={(event) => event.stopPropagation()}>
          {range&&<Modal open centered title={t("zdx.label.screenshot.trim")} mask={false}
            style={{top:"auto",bottom:44,position:"absolute",left:"50%",transform:"translateX(-50%)"}} width="min(480px,94vw)"
            onCancel={()=>!trimming&&setRange(undefined)} confirmLoading={trimming} okButtonProps={{disabled:range[1]-range[0]<0.05}}
            okText={t("zdx.label.screenshot.exportClip")} onOk={()=>void exportRange()}>
            <div className="flex justify-between tabular-nums"><span>{t("zdx.label.screenshot.clipTime",{seconds:range[0].toFixed(2)})}</span><span>{t("zdx.label.screenshot.clipTime",{seconds:range[1].toFixed(2)})}</span></div>
            <Slider range min={0} max={duration} step={0.01} disabled={trimming} value={range} onChange={v=>{
              const [start,end]=v;
              if(videoRef.current)videoRef.current.currentTime=range[0]!==start?start:end;
              setRange([start,end]);
            }}/>
            {t("zdx.text.screenshot.trimHint")}
          </Modal>}
          {format==="mp4"&&duration>0&&<PreviewButton label={t("zdx.label.screenshot.trim")} onClick={()=>{videoRef.current?.pause();setRange([0,duration])}}><ScissorOutlined/></PreviewButton>}
          <ZoomButtons zoom={zoom} />
          <PreviewButton label={t("zdx.label.screenshot.download")} onClick={() => void downloadFile()}>
            <PreviewGlyph name="download" />
          </PreviewButton>
          <PreviewButton label={t("zdx.label.screenshot.copy")} onClick={() => void copyFile()}>
            <PreviewGlyph name="copy" />
          </PreviewButton>
          <PreviewButton label={t("zdx.label.screenshot.recordClose")} onClick={() => askLeave()}>
            <PreviewGlyph name="close" />
          </PreviewButton>
        </div>
        {format === "mp4" && mediaUrl ? (
          <div className="absolute right-2 bottom-2 left-2 flex cursor-default items-center gap-2 rounded-lg px-2 py-1" style={{ background: "rgba(28, 28, 28, 0.92)" }} onPointerDown={(event) => event.stopPropagation()}>
            <PreviewButton label={playing ? t("zdx.label.screenshot.recordPause") : t("zdx.label.screenshot.recordPlay")} placement="top" onClick={() => togglePlay()}>
              <PreviewGlyph name={playing ? "pause" : "play"} />
            </PreviewButton>
            <input
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={Math.min(current, duration || 0)}
              aria-label={t("zdx.label.screenshot.recordSeek")}
              className="min-w-0 flex-1"
              onChange={(event) => {
                const video = videoRef.current;
                if (!video) return;
                video.currentTime = Number(event.target.value);
              }}
            />
            <span className="shrink-0 text-xs tabular-nums">{formatClock(current * 1000)} / {formatClock(duration * 1000)}</span>
            <PreviewButton label={muted ? t("zdx.label.screenshot.recordUnmute") : t("zdx.label.screenshot.recordMute")} placement="top" onClick={() => setMuted((value) => !value)}>
              <PreviewGlyph name={muted ? "muted" : "sound"} />
            </PreviewButton>
          </div>
        ) : null}
        {bytes > 0 ? <div className="absolute bottom-12 left-2 rounded bg-black/80 px-2 py-1 text-xs text-white">{formatRecordBytes(bytes)}</div> : null}
        {notice && <div className="absolute bottom-12 left-2 right-2 rounded bg-black/80 px-2 py-1 text-xs text-white">{notice}</div>}
        {leaveDialog}
      </div>
    );
  }

  const status = phase === "exporting"
    ? t("zdx.text.screenshot.recordExportProgress", { format: formatLabel(format), progress })
    : phase === "error"
      ? message
      : phase === "paused"
        ? t("zdx.text.screenshot.recordPausedSize", { time: formatClock(elapsed), size: formatRecordBytes(bytes) })
        : t("zdx.text.screenshot.recordClockSize", { time: formatClock(elapsed), size: formatRecordBytes(bytes) });

  return (
    <div className="box-border flex h-full w-full items-center justify-center" style={{ padding: "64px 20px" }} onContextMenu={(event) => event.preventDefault()}>
      <div
        ref={rootRef}
        tabIndex={0}
        role="toolbar"
        aria-label={t("zdx.label.screenshot.modeRecord")}
        className={dragging
          ? "box-border flex h-11 min-w-0 flex-1 cursor-grabbing items-center gap-0.5 px-1.5 text-white outline-none"
          : "box-border flex h-11 min-w-0 flex-1 cursor-grab items-center gap-0.5 px-1.5 text-white outline-none"}
        style={{ borderRadius: 12, background: "rgba(28, 24, 20, 0.96)", border: "1px solid rgba(237, 230, 218, 0.14)", boxShadow: "0 6px 12px rgba(20, 16, 12, 0.35)" }}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
      >
        <button
          type="button"
          data-drag-handle="true"
          aria-label={t("zdx.label.screenshot.dragToolbar")}
          className={dragging
            ? "flex h-8 w-6 shrink-0 cursor-grabbing items-center justify-center border-0 bg-transparent p-0 text-white/80"
            : "flex h-8 w-6 shrink-0 cursor-grab items-center justify-center border-0 bg-transparent p-0 text-white/70 hover:text-white"}
        >
          <GripGlyph />
        </button>
        <span className="mx-0.5 h-5 w-px shrink-0 bg-white/15" />
        {phase === "recording" ? <span className="ml-1 h-2 w-2 shrink-0 rounded-full bg-[#E5484D]" /> : null}
        {phase === "paused" ? <span className="ml-1 h-2 w-2 shrink-0 rounded-full bg-[#F5A524]" /> : null}
        <span className="min-w-0 flex-1 truncate px-1 text-sm tabular-nums">{status}</span>
        {phase === "recording" || phase === "paused" ? (
          <span className="mx-1 h-2 w-8 shrink-0 overflow-hidden rounded-full bg-white/15" aria-label={t("zdx.label.screenshot.recordMicLevel")} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={mic}>
            <span className="block h-full bg-[#30D158]" style={{ width: `${Math.max(0, Math.min(100, mic))}%` }} />
          </span>
        ) : null}
        {notice && phase !== "error" ? <span className="max-w-24 truncate text-xs text-white/80">{notice}</span> : null}
        {phase === "recording" || phase === "paused" ? (
          <>
            <Tooltip title={phase === "paused" ? t("zdx.label.screenshot.recordResume") : t("zdx.label.screenshot.recordPause")} placement="top" mouseEnterDelay={0.2}>
              <button
                type="button"
                aria-label={phase === "paused" ? t("zdx.label.screenshot.recordResume") : t("zdx.label.screenshot.recordPause")}
                onClick={() => togglePause()}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-0 bg-transparent p-0 text-white hover:bg-white/15"
              >
                {phase === "paused" ? <RecordGlyph name="resume" /> : <RecordGlyph name="pause" />}
              </button>
            </Tooltip>
            <Tooltip title={t("zdx.label.screenshot.recordStop")} placement="top" mouseEnterDelay={0.2}>
              <button
                type="button"
                aria-label={t("zdx.label.screenshot.recordStop")}
                onClick={() => void screenshotRecordStop(generationRef.current)}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border-0 bg-transparent p-0 text-[#FF453A] hover:bg-white/15"
              >
                <span className="block h-2.5 w-2.5 rounded-sm bg-[#FF453A]" />
              </button>
            </Tooltip>
          </>
        ) : null}
      </div>
    </div>
  );
}

function PreviewButton({
  label,
  placement = "bottom",
  onClick,
  children,
}: {
  label: string;
  placement?: "top" | "bottom";
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip title={label} placement={placement} mouseEnterDelay={0.2}>
      <span className="inline-flex">
        <button
          type="button"
          aria-label={label}
          onClick={onClick}
          className="flex h-8 w-8 items-center justify-center rounded-lg border-0 bg-transparent p-0 text-white hover:bg-white/15"
        >
          {children}
        </button>
      </span>
    </Tooltip>
  );
}

function GripGlyph() {
  return (
    <svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true">
      {[2, 8, 14].map((y) => (
        <g key={y}>
          <circle cx="2" cy={y} r="1.15" fill="currentColor" />
          <circle cx="8" cy={y} r="1.15" fill="currentColor" />
        </g>
      ))}
    </svg>
  );
}

function RecordGlyph({ name }: { name: "pause" | "resume" }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {name === "pause" && (
        <>
          <rect x="6" y="5" width="4" height="14" rx="1" />
          <rect x="14" y="5" width="4" height="14" rx="1" />
        </>
      )}
      {name === "resume" && <path d="M8 5.5 v13 l11 -6.5 z" />}
    </svg>
  );
}

function PreviewGlyph({ name }: { name: "copy" | "close" | "download" | "play" | "pause" | "sound" | "muted" }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      {name === "download" && <path d="M12 4 v10 M8 10 l4 4 4-4 M5 19 h14" />}
      {name === "copy" && <path d="M8 8 h10 v12 H8 z M6 16 H5 V4 h10 v2" />}
      {name === "close" && <path d="M7 7 l10 10 M17 7 L7 17" />}
      {name === "play" && <path d="M8 5.5 v13 l11 -6.5 z" fill="currentColor" stroke="none" />}
      {name === "pause" && <path d="M8 5 h3 v14 H8 z M13 5 h3 v14 h-3 z" fill="currentColor" stroke="none" />}
      {name === "sound" && <path d="M4 10 h4 l5-4 v12 l-5-4 H4 z M16 9 a4 4 0 0 1 0 6" />}
      {name === "muted" && <path d="M4 10 h4 l5-4 v12 l-5-4 H4 z M16 10 l5 5 M21 10 l-5 5" />}
    </svg>
  );
}
