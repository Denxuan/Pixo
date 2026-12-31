import { screenshotRecognizeText, splitImage, studioImage, studioSave, toScreenshotError } from "@/api/screenshot";
import { screenshotErrorText } from "@/utils/screenshotMessage";
import { backgrounds, layout, masksFor, paint, type Mask } from "@/utils/imageStudio";

async function load(source: number | string) {
  const url =
    typeof source === "string"
      ? "data:image/png;base64," + source
      : URL.createObjectURL(new Blob([new Uint8Array(await studioImage(source))]));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    if (typeof source === "number") URL.revokeObjectURL(url);
  }
}
export default function ImageStudio({ sources, close }: { sources: (number | string)[]; close: () => void }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const label = (key: string) => t("zdx.label.screenshot." + key);
  const compare = sources.length === 2;
  const [images, setImages] = useState<HTMLImageElement[]>([]);
  const [mode, setMode] = useState(compare ? "wipe" : "beauty");
  const [pad, setPad] = useState(56),
    [radius, setRadius] = useState(16),
    [ratio, setRatio] = useState(0);
  const [frame, setFrame] = useState(false),
    [shadow, setShadow] = useState(true);
  const [bg, setBg] = useState(backgrounds[3]);
  const [part, setPart] = useState(1920),
    [divider, setDivider] = useState(50);
  const [masks, setMasks] = useState<Mask[]>([]);
  const [busy, setBusy] = useState(false),
    [status, setStatus] = useState(""),
    [error, setError] = useState("");
  const start = useRef<number | null>(null);
  const [selection, setSelection] = useState<Mask>();
  const preview = useRef<HTMLCanvasElement>(null);
  const fail = (e: unknown) => setError(screenshotErrorText(t, toScreenshotError(e)));
  const options = {
    mode,
    pad,
    radius,
    ratio,
    frame,
    shadow,
    bg,
    part,
    divider,
    masks: selection ? [...masks, selection] : masks,
  };
  useEffect(() => {
    let live = true;
    void Promise.all(sources.map(load))
      .then((result) => {
        if (live) setImages(result);
      })
      .catch((e) => {
        if (live) fail(e);
      });
    return () => {
      live = false;
    };
  }, [sources]);
  useEffect(() => {
    if (!images.length || !preview.current) return;
    try {
      paint(preview.current, images, options, true);
    } catch (e) {
      fail(e);
    }
  }, [images, mode, pad, radius, ratio, frame, shadow, bg, part, divider, masks, selection]);
  const w = images[0]?.naturalWidth ?? 0,
    h = images[0]?.naturalHeight ?? 0;
  const size = mode === "beauty" ? layout(w, h, pad, frame, ratio) : { width: w, height: h };
  const tooLarge = size.width * size.height > 16000000 || Math.max(size.width, size.height) > 16384;
  const parts = Math.ceil(h / part);
  const split = mode === "split";
  async function run(scan = false) {
    if (!images.length || busy) return;
    setBusy(true);
    setStatus("");
    setError("");
    try {
      if (split && typeof sources[0] === "number") {
        const total = await splitImage(part, sources[0]);
        setStatus(t("zdx.text.screenshot.partsSaved", { total }));
      } else if (scan) {
        const canvas = document.createElement("canvas");
        paint(canvas, images, { ...options, masks: [] }, true);
        const { lines } = await screenshotRecognizeText(canvas.toDataURL().split(",")[1]);
        const found = masksFor(lines);
        setMasks((old) => [...found, ...old.filter((m) => m.kind === "manual")]);
        setStatus(t("zdx.text.screenshot.scanReview", { total: found.length }));
      } else {
        const canvas = document.createElement("canvas");
        paint(canvas, images, options, false);
        const path = await studioSave(canvas.toDataURL().split(",")[1]);
        setStatus(t("zdx.text.screenshot.saved", { path }));
      }
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  const tabs = compare
    ? ["side", "wipe", "diff"]
    : typeof sources[0] === "number"
      ? ["beauty", "privacy", "split"]
      : ["beauty", "privacy"];
  const slider = (key: string, value: number, max: number, set: (n: number) => void) => (
    <div>
      <div className="flex justify-between text-xs">
        <span>{label(key)}</span>
        <span className="tabular-nums">{value}</span>
      </div>
      <Slider aria-label={label(key)} value={value} max={max} onChange={set} />
    </div>
  );
  return (
    <Modal
      open
      centered
      width="min(1020px, 96vw)"
      title={label(compare ? "compareImages" : "studio")}
      onCancel={() => !busy && close()}
      closable={!busy}
      footer={null}
      modalRender={(node) => (
        <div data-shot-ui="true" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {node}
        </div>
      )}
    >
      <Segmented
        disabled={busy}
        value={mode}
        options={tabs.map((value) => ({ value, label: label(value) }))}
        onChange={(v) => {
          setMode(v);
          setStatus("");
          setError("");
        }}
      />
      <div className="mt-4 flex gap-4 max-sm:flex-col" style={{ maxHeight: "65vh", overflow: "auto" }}>
        <div
          className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden rounded-xl p-4"
          style={{
            minHeight: 180,
            height: "min(54vh, 540px)",
            backgroundColor: "#1d2027",
            backgroundImage: "radial-gradient(#ffffff21 1px, transparent 1px)",
            backgroundSize: "14px 14px",
          }}
        >
          {!images.length && !error && <Spin />}
          <canvas
            ref={preview}
            className="max-h-full max-w-full"
            aria-label={label(mode)}
            style={{
              cursor: mode === "wipe" ? "ew-resize" : mode === "privacy" ? "crosshair" : "default",
              touchAction: "none",
            }}
            onPointerCancel={() => {
              start.current = null;
              setSelection(undefined);
            }}
            onPointerUp={() => {
              if (selection && selection.bottom > selection.top) setMasks((old) => [...old, selection]);
              start.current = null;
              setSelection(undefined);
            }}
            onPointerDown={(e) => {
              if (mode === "privacy" && !busy) {
                start.current = e.nativeEvent.offsetY / e.currentTarget.clientHeight;
                e.currentTarget.setPointerCapture(e.pointerId);
              }
              if (mode === "wipe") {
                e.currentTarget.setPointerCapture(e.pointerId);
                setDivider(Math.round((e.nativeEvent.offsetX / e.currentTarget.clientWidth) * 100));
              }
            }}
            onPointerMove={(e) => {
              if (mode === "privacy" && start.current !== null) {
                const y = Math.min(1, Math.max(0, e.nativeEvent.offsetY / e.currentTarget.clientHeight));
                setSelection({
                  kind: "manual",
                  top: Math.min(start.current, y),
                  bottom: Math.max(start.current, y),
                  enabled: true,
                });
              }
              if (mode === "wipe" && e.currentTarget.hasPointerCapture(e.pointerId))
                setDivider(
                  Math.min(100, Math.max(0, Math.round((e.nativeEvent.offsetX / e.currentTarget.clientWidth) * 100))),
                );
            }}
          />
        </div>
        <div
          className="flex w-60 shrink-0 flex-col gap-3 overflow-auto px-1 max-sm:w-full"
          style={{ maxHeight: "min(54vh, 540px)" }}
        >
          <Typography.Text strong>{label(mode)}</Typography.Text>
          <Typography.Text type="secondary" className="text-xs tabular-nums">
            {compare
              ? images.map((im) => im.naturalWidth + " × " + im.naturalHeight).join(" / ")
              : size.width + " × " + size.height}
          </Typography.Text>
          {mode === "beauty" && (
            <>
              <div className="flex items-center justify-between">
                {backgrounds.map((c, i) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={label("swatch" + i)}
                    title={label("swatch" + i)}
                    aria-pressed={bg === c}
                    className="h-7 w-7 cursor-pointer rounded-full"
                    style={{
                      background:
                        i === 3
                          ? "linear-gradient(135deg,#b9e6ff,#9382ef)"
                          : i === 4
                            ? "linear-gradient(135deg,#ffd7c0,#ed7b9e)"
                            : i === 5
                              ? "repeating-conic-gradient(#ccc 0 25%,white 0 50%) 0/10px 10px"
                              : c,
                      border: "1px solid " + token.colorBorder,
                      outline: bg === c ? "2px solid " + token.colorPrimary : "",
                      outlineOffset: 2,
                    }}
                    onClick={() => setBg(c)}
                  />
                ))}
              </div>
              <Select
                aria-label={label("aspect")}
                value={ratio}
                onChange={setRatio}
                options={[
                  { value: 0, label: label("natural") },
                  { value: 1, label: "1:1" },
                  { value: 16 / 9, label: "16:9" },
                  { value: 4 / 3, label: "4:3" },
                  { value: 9 / 16, label: "9:16" },
                ]}
              />
              {slider("padding", pad, 200, setPad)}
              {slider("rounding", radius, 80, setRadius)}
              <div className="flex justify-between">
                {label("dropShadow")}
                <Switch aria-label={label("dropShadow")} checked={shadow} onChange={setShadow} />
              </div>
              <div className="flex justify-between">
                {label("windowBar")}
                <Switch aria-label={label("windowBar")} checked={frame} onChange={setFrame} />
              </div>
            </>
          )}
          {mode === "privacy" && (
            <>
              <Typography.Text type="secondary">{t("zdx.text.screenshot.scanHint")}</Typography.Text>
              <Button loading={busy} disabled={!images.length} onClick={() => void run(true)}>
                {label("scanSensitive")}
              </Button>
              {masks.map((m, i) => (
                <Checkbox
                  key={i}
                  disabled={busy}
                  checked={m.enabled}
                  onChange={(e) => setMasks(masks.map((a, j) => (i === j ? { ...a, enabled: e.target.checked } : a)))}
                >
                  {t("zdx.label.screenshot.maskRow", {
                    type: label("mask" + m.kind),
                    position: Math.round(m.top * 100),
                  })}
                </Checkbox>
              ))}
            </>
          )}
          {split && (
            <>
              <label>{label("partHeight")}</label>
              <InputNumber
                aria-label={label("partHeight")}
                min={128}
                max={16384}
                precision={0}
                value={part}
                onChange={(v) => v && setPart(v)}
                style={{ width: "100%" }}
              />
              <Typography.Text type={parts > 100 ? "danger" : "secondary"}>
                {t("zdx.text.screenshot.partsHint", { total: parts })}
              </Typography.Text>
            </>
          )}
          {compare && <Typography.Text type="secondary">{t("zdx.text.screenshot.compareHint")}</Typography.Text>}
          {mode === "wipe" && slider("divider", divider, 100, setDivider)}
          {!compare && !split && tooLarge && (
            <Typography.Text type="danger">{t("zdx.text.screenshot.studioLimit")}</Typography.Text>
          )}
        </div>
      </div>
      <div className="mt-4 flex items-center justify-end gap-3">
        <div
          role="status"
          className="min-w-0 flex-1 break-all text-xs"
          style={{ color: error ? token.colorError : token.colorTextSecondary }}
        >
          {error || status}
        </div>
        {!compare && (
          <Button
            type="primary"
            loading={busy}
            disabled={
              !images.length ||
              (split ? parts > 100 || part < 128 || part > 16384 : tooLarge) ||
              (mode === "privacy" && !masks.some((m) => m.enabled))
            }
            onClick={() => void run()}
          >
            {label(split ? "split" : "exportPng")}
          </Button>
        )}
      </div>
    </Modal>
  );
}
