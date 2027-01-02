import { listen } from "@tauri-apps/api/event";
import { Page } from "@pixo/plugin-sdk";
import ProcessDetails from "@plugins/ports/ui/Details";
import { call, endpoint, failure, mapped, type Row, type Mapping } from "@plugins/ports/ui/api";

const storageKey = "pixo.ports.favorites";
function readFavorites(): number[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(value) ? value.filter(n => Number.isInteger(n) && n > 0 && n <= 65535) : [];
  } catch { return []; }
}

export default function PortsPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const active = location.pathname === "/ports";
  const [enabled, setEnabled] = useState<boolean>();
  const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState<Row>();
  const [query, setQuery] = useState("");
  const [protocol, setProtocol] = useState("");
  const [family, setFamily] = useState("");
  const [stars, setStars] = useState(readFavorites);
  const [favorites, setFavorites] = useState(false);
  const [auto, setAuto] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [docker, setDocker] = useState(false);
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const label = (key: string) => t("zdx.label.ports." + key);
  const refresh = () => setVersion(v => v + 1);
  useEffect(() => {
    let alive = true;
    const stop = listen<boolean>("ports://enabled", e => { if (alive) setEnabled(e.payload); });
    void call<{ enabled: boolean }>("status").then(s => { if (alive) setEnabled(s.enabled); })
      .catch(e => { if (alive) setError(failure(e)); });
    return () => { alive = false; void stop.then(fn => fn()); };
  }, []);
  useEffect(() => {
    if (!active || !enabled) setSelected(undefined);
    const focus = location.state?.focus;
    if (active && typeof focus === "string") {
      setQuery(focus); setFavorites(false); setProtocol(""); setFamily(""); setSelected(undefined);
    }
  }, [active, enabled, location.key, location.state]);
  useEffect(() => {
    if (!active || !enabled) return;
    let alive = true;
    let timer: number | undefined;
    async function load() {
      if (!document.hidden) {
        setBusy(true);
        setError("");
        try {
          const data = await call<Row[]>("list");
          if (!alive) return;
          setRows(data);
          if (docker) {
            const result = await call<Mapping[]>("docker");
            if (alive) setMappings(result);
          } else setMappings([]);
        } catch (e) {
          if (alive) { setError(failure(e)); setMappings([]); if (failure(e) !== "docker") setRows([]); }
        } finally { if (alive) setBusy(false); }
      }
      if (alive && auto) timer = window.setTimeout(load, 5000);
    }
    void load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [active, enabled, auto, version, docker]);
  function favorite(port: number) {
    const next = stars.includes(port) ? stars.filter(n => n !== port) : [...stars, port];
    try { localStorage.setItem(storageKey, JSON.stringify(next)); setStars(next); }
    catch { setError("failed"); }
  }
  const term = query.trim().toLowerCase();
  const visible = rows.filter(r => (!protocol || protocol === r.protocol) &&
    (!family || r.v6 === (family === "IPv6")) && (!favorites || stars.includes(r.port)) &&
    (!term || String(r.port).includes(term) || String(r.pid).includes(term) ||
      r.name.toLowerCase().includes(term) || r.address.toLowerCase().includes(term)))
    .sort((a,b) => Number(String(b.port) === term) - Number(String(a.port) === term));
  return <Page fill title={label("title")} extra={enabled && <>
    <Button aria-pressed={auto} type={auto ? "primary" : "default"} onClick={() => setAuto(!auto)}>{label("auto")}</Button>
    <Button loading={busy} onClick={refresh}>{label("refresh")}</Button>
  </>}>
    {error && <Alert type="warning" showIcon message={t("zdx.text.ports." + error)} />}
    {notice && <Alert type="info" closable onClose={() => setNotice("")} message={t("zdx.text.ports." + notice)} />}
    {enabled === false && <Alert type="info" message={t("zdx.text.ports.disabled")} />}
    {enabled && <>
      <Flex gap={8} wrap align="center">
        <Input className="min-w-44 flex-1" allowClear placeholder={t("zdx.placeholder.ports.search")}
          aria-label={label("search")} value={query} onChange={e => setQuery(e.target.value)} />
        <Segmented aria-label={label("protocol")} value={protocol} onChange={setProtocol}
          options={[{ label: label("all"), value: "" }, "TCP", "UDP"]} />
        <Segmented aria-label={label("family")} value={family} onChange={setFamily}
          options={[{ label: label("all"), value: "" }, "IPv4", "IPv6"]} />
        <Button aria-pressed={favorites} type={favorites ? "primary" : "default"} onClick={() => setFavorites(!favorites)}>{label("favorites")}</Button>
        <Button aria-pressed={docker} type={docker ? "primary" : "default"} onClick={() => setDocker(!docker)}>{label("docker")}</Button>
      </Flex>
      <Typography.Text type="secondary">{t("zdx.text.ports.count", { total: visible.length, tcp: visible.filter(r => r.protocol === "TCP").length, udp: visible.filter(r => r.protocol === "UDP").length })}</Typography.Text>
      <div className="min-h-0 flex-1 overflow-auto">
        <Table<Row> size="small" rowKey={r => JSON.stringify(r)} dataSource={visible}
          pagination={{ pageSize: 50, showSizeChanger: false, hideOnSinglePage: true }} scroll={{ x: 680 }}
          columns={[
            { title: label("port"), width: 126, sorter: (a,b) => a.port - b.port, render: (_, r) =>
              <Flex align="center" gap={6}><Button type="text" size="small" aria-label={t("zdx.label.ports.star", { port: r.port })}
                aria-pressed={stars.includes(r.port)} onClick={() => favorite(r.port)}>{stars.includes(r.port) ? "★" : "☆"}</Button>
                <Typography.Text strong copyable>{String(r.port)}</Typography.Text></Flex> },
            { title: label("process"), ellipsis: true, render: (_, r) => r.name || "—" },
            { title: label("pid"), width: 100, sorter: (a,b) => a.pid - b.pid, render: (_,r) => r.pid ? <Typography.Text copyable>{String(r.pid)}</Typography.Text> : "—" },
            { title: label("protocol"), width: 116, render: (_,r) => <><Tag color={r.protocol === "TCP" ? "blue" : "cyan"}>{r.protocol}</Tag>{r.v6 ? "IPv6" : "IPv4"}</> },
            { title: label("address"), ellipsis: true, render: (_,r) => endpoint(r) },
            ...(docker ? [{ title: "Docker", render: (_: unknown,r: Row) => mapped(r,mappings).map(m => m.name + " → " + m.destination).join(", ") || "—" }] : []),
            { title: label("actions"), width: 88, render: (_,r) => <Button type="link" size="small" onClick={() => setSelected(r)}>{label("details")}</Button> },
          ]} />
      </div>
      {selected && <ProcessDetails row={selected} close={() => setSelected(undefined)} sent={() => {
        setSelected(undefined); setNotice("sent"); refresh();
      }} />}
    </>}
  </Page>;
}
