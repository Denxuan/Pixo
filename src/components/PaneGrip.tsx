export function usePaneWidth(id: string, fallback: number, min: number, max: number) {
  const key = "pixo-pane-" + id;
  const clamp = (value: number) => Math.min(max, Math.max(min, value));
  const [width, setWidth] = useState(() => {
    try { return clamp(Number(localStorage.getItem(key)) || fallback); }
    catch { return fallback; }
  });
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try { localStorage.setItem(key, String(width)); } catch { /* Session only */ }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [width, key]);
  return { width, min, max, fallback, resize: (value: number) => setWidth(clamp(value)) };
}

export default function PaneGrip({ pane, label, right = false }: {
  pane: ReturnType<typeof usePaneWidth>; label: string; right?: boolean;
}) {
  const start = useRef<number | null>(null);
  const direction = right ? -1 : 1;
  return <div className="pixo-grip" tabIndex={0} role="separator" aria-label={label}
    aria-orientation="vertical" aria-valuemin={pane.min} aria-valuemax={pane.max} aria-valuenow={pane.width}
    onDoubleClick={() => pane.resize(pane.fallback)}
    onKeyDown={event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      pane.resize(pane.width + direction * (event.key === "ArrowRight" ? 12 : -12));
    }}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = pane.width - direction * event.clientX;
    }}
    onLostPointerCapture={() => { start.current = null; }}
    onPointerMove={event => {
      if (start.current !== null && event.currentTarget.hasPointerCapture(event.pointerId))
        pane.resize(start.current + direction * event.clientX);
    }} />;
}
