import { listen } from "@tauri-apps/api/event";

import { screenshotDelayCancel } from "@/api/screenshot";

export default function ScreenshotDelay() {
  const { t } = useTranslation();
  const [seconds, setSeconds] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    rootRef.current?.focus();
    let alive = true;
    let stop: (() => void) | undefined;
    void listen<{ seconds: number }>("screenshot://delay", (event) => {
      if (!alive) return;
      const next = event.payload.seconds;
      if (Number.isInteger(next) && next > 0) setSeconds(next);
    }).then((unlisten) => {
      if (alive) stop = unlisten;
      else unlisten();
    });
    return () => {
      alive = false;
      stop?.();
    };
  }, []);

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      role="status"
      aria-live="assertive"
      aria-label={t("zdx.label.screenshot.delayCountdown")}
      className="flex h-screen w-screen flex-col items-center justify-center gap-2 bg-transparent text-white outline-none"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        void screenshotDelayCancel();
      }}
    >
      <div className="flex h-28 w-28 items-center justify-center rounded-full text-6xl font-semibold tabular-nums" style={{ background: "rgba(28, 28, 28, 0.92)" }}>
        {seconds ?? ""}
      </div>
      <div className="rounded px-2 py-0.5 text-xs" style={{ background: "rgba(28, 28, 28, 0.92)" }}>{t("zdx.text.screenshot.delayHint")}</div>
    </div>
  );
}
