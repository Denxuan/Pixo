import PaneGrip, { usePaneWidth } from "@/components/PaneGrip";

type WorkspaceChoice = {
  id: string;
  label: string;
  icon?: ReactNode;
  count?: number;
  selected: boolean;
  select: () => void;
};

const symbols: Record<string,string> = {
  all: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  overview: "M3 3h18v18H3zM3 10h18M10 10v11",
  containers: "M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10",
  images: "M3 7l9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5",
  networks: "M9 3h6v5H9zM2 16h6v5H2zM16 16h6v5h-6zM5 16v-4h14v4M12 8v4",
  compose: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h4",
  ssh: "M2 4h20v16H2zM6 9l3 3-3 3M12 15h5",
  local: "M2 4h20v13H2zM12 17v4M8 21h8",
  formula: "M9 3h6M10 3v7L4 20h16l-6-10V3M8 14h8",
  cask: "M4 5h16v16H4zM8 8V5a4 4 0 0 1 8 0v3",
  updates: "M12 3v13M7 11l5 5 5-5M4 16v5h16v-5",
};

export default function WorkspaceMenu({ label, items, children, storageKey, toggleLabel }: {
  storageKey: string;
  toggleLabel: string;
  label: string;
  items: WorkspaceChoice[];
  children: ReactNode;
}) {
  const pane = usePaneWidth(storageKey, 208, 168, 300);
  const key = "pixo-fold-" + storageKey;
  const [folded, setFolded] = useState<boolean | null>(() => {
    try { const saved = localStorage.getItem(key); return saved === null ? null : saved === "1"; }
    catch { return null; }
  });
  const [compact, setCompact] = useState(window.innerWidth < 1000);
  useEffect(() => {
    const update = () => setCompact(window.innerWidth < 1000);
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  const collapsed = folded ?? compact;
  return (
    <div className="pixo-workspace">
      {items.length > 0 && <><nav aria-label={label} className="pixo-workspace-menu" data-folded={collapsed}
        style={{width: collapsed ? 52 : pane.width}}>
        <button type="button" aria-label={toggleLabel} title={toggleLabel} aria-expanded={!collapsed}
          onClick={() => {
            setFolded(!collapsed);
            try { localStorage.setItem(key, collapsed ? "0" : "1"); } catch { /* Session only */ }
          }}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <rect x="1" y="2" width="14" height="12" rx="2" /><path d="M6 2v12" />
          </svg>
        </button>
        <select aria-label={label} value={items.find(item => item.selected)?.id}
          onChange={event => items.find(item => item.id === event.target.value)?.select()}>
          {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        {items.map(item => (
          <button type="button" key={item.id} aria-label={item.label} title={item.label}
            aria-pressed={item.selected} onClick={item.select}>
            {item.icon ?? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
              <path d={symbols[item.id] ?? symbols.all} />
            </svg>}
            {!collapsed && <span>{item.label}</span>}
            {!collapsed && item.count != null && <small>{item.count}</small>}
          </button>
        ))}
      </nav>{!collapsed && <PaneGrip pane={pane} label={label} />}</>}
      <section className="pixo-workspace-content">{children}</section>
    </div>
  );
}
