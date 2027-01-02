import { paneLayout } from "@plugins/ssh/ui/lib/paneLayout";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { SshRequestError, sshAnswer, sshDeleteHost, sshDisconnect, sshHostKeyDecide, sshHosts, sshReorderHosts, sshSetEnabled, sshStatus } from "@plugins/ssh/ui/api";
import { Page } from "@pixo/plugin-sdk";
import { ToolState } from "@pixo/plugin-sdk";
import { SettingGroup, SettingRow } from "@pixo/plugin-sdk";
import HostForm from "@plugins/ssh/ui/components/HostForm";
import HostList from "../components/HostList";
import ImportConfig from "../components/ImportConfig";
import SessionPrompt, { type SshDecision } from "@plugins/ssh/ui/components/SessionPrompt";
import TerminalView from "../components/TerminalView";
import SshSettingsPage from "./SshSettings";
import { confirmToolChange, type ToolToggleCopy } from "@pixo/plugin-sdk";
import type { SshHost, SshSessionEvent } from "@plugins/ssh/ui/types";
import { isDesktop } from "@pixo/plugin-sdk";
import { sshErrorText, sshPhaseText } from "@plugins/ssh/ui/lib/sshMessage";
import { moveSession, paneSize, focusExistingSession, sshEndpoint, tabsAfterClose } from "@plugins/ssh/ui/lib/sshTabs";
import { readOpenHosts, rememberHost, writeOpenHosts } from "@plugins/ssh/ui/lib/sshSessions";
import { detachedHostId, openSshWindow } from "../lib/sshWindow";

type OpenTab = {
  key: string;
  host: SshHost;
  generation: number;
  sessionId: number | null;
  phase: string;
  suspended: boolean;
  alias?: string;
};

function SessionDot({ phase }: { phase: string }) {
  const { token } = antdTheme.useToken();
  const { t } = useTranslation();
  const label = sshPhaseText(t, phase);
  const color = phase === "ready"
    ? token.colorSuccess
    : phase === "closed"
      ? token.colorError
      : phase === "idle"
        ? token.colorTextQuaternary
        : token.colorWarning;
  return <Tooltip title={label}><span role="img" aria-label={label} className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color }} /></Tooltip>;
}

let tabSerial = 0;

export default function SshPage() {
  const { t } = useTranslation();
  const desktop = isDesktop();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [keyringAvailable, setKeyringAvailable] = useState(false);
  const [agentAvailable, setAgentAvailable] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hosts, setHosts] = useState<SshHost[]>([]);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<SshHost | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [broadcastGroup, setBroadcastGroup] = useState("");
  const [active, setActive] = useState("");
  const [tabMenu, setTabMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [decisions, setDecisions] = useState<SshDecision[]>([]);
  const decision = decisions[0] ?? null;
  const {token} = antdTheme.useToken();
  const [layout, setLayout] = useState("single");
  const [ratio, setRatio] = useState(50);
  const [secondary, setSecondary] = useState(50);
  const [zoom, setZoom] = useState(false);
  const [rename, setRename] = useState<{key:string; name:string} | null>(null);
  const moving = useRef("");
  const stack = layout === "splitY";
  const split = layout !== "single" && !zoom && tabs.length > 1;
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const [bounds, setBounds] = useState({width: 0, height: 0});
  useEffect(() => {
    if (!area) return;
    const observer = new ResizeObserver(([entry]) => setBounds(entry.contentRect));
    observer.observe(area);
    return () => observer.disconnect();
  }, [area]);
  const panes = paneLayout(tabs.length, bounds.width, bounds.height, layout, ratio, secondary);
  const wrapped = split && panes.wrap;
  const mixed = !wrapped && split && layout === "mixed" && tabs.length > 2;
  const readyIds = tabs.flatMap(tab => tab.phase === "ready" && tab.sessionId ? [tab.sessionId] : []);
  const readySignature = readyIds.slice().sort().join(",");
  const broadcast = readyIds.length > 1 && broadcastGroup === readySignature;
  useEffect(() => { setBroadcastGroup(""); }, [readySignature]);
  useEffect(() => {
    if (tabs.length < 2) {
      setZoom(false);
      setLayout("single");
    }
  }, [tabs.length]);
  const [error, setError] = useState("");
  const tabsRef = useRef(tabs);
  const activeRef = useRef(active);
  const tabMenuKey = useRef("");
  const restored = useRef(false);
  const [readyForLaunch, setReadyForLaunch] = useState(false);
  const [board, setBoard] = useState(() => detachedHostId() === null);
  const skipEmptySave = useRef(false);
  useEffect(() => {
    if (board || !active || decision) return;
    const frame = requestAnimationFrame(() => {
      const pane = document.querySelector<HTMLElement>('[data-session="'+active+'"]');
      if (!pane?.offsetWidth || pane.contains(document.activeElement)) return;
      pane.scrollIntoView({block:"nearest",inline:"nearest"});
      pane.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  },[active, board, decision]);
  tabsRef.current = tabs;
  activeRef.current = active;

  const loadHosts = useCallback(async () => {
    try {
      setHosts(await sshHosts());
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }, [t]);

  useEffect(() => {
    if (!desktop || !enabled) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen("docker://hosts", () => {
      void loadHosts();
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, [desktop, enabled, loadHosts]);

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void sshStatus().then((status) => {
      if (!alive) return;
      setEnabled(status.enabled);
      setKeyringAvailable(status.keyringAvailable);
      setAgentAvailable(status.agentAvailable);
      if (status.enabled) void loadHosts();
    }).catch((caught) => {
      if (alive && caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    });
    return () => { alive = false; };
  }, [desktop, loadHosts, t]);

  useEffect(() => {
    if (!desktop) return;
    const stop = listen<boolean>("ssh://enabled", event => {
      setEnabled(event.payload);
      if (event.payload) void loadHosts();
      else {
        setTabs([]);
        setBoard(true);
        setDecisions([]);
      }
    });
    return () => { void stop.then(unlisten => unlisten()); };
  }, [desktop, loadHosts]);

  const sshToggle: ToolToggleCopy = {
    enableTitle: "zdx.text.ssh.enableTitle",
    enableBody: "zdx.text.ssh.enableBody",
    disableTitle: "zdx.text.ssh.disableTitle",
    disableBody: "zdx.text.ssh.disableBody",
    enableOk: "zdx.label.ssh.enable",
    disableOk: "zdx.label.ssh.disable",
    cancel: "zdx.label.ssh.cancel",
  };

  function applyStatus(status: { enabled: boolean; keyringAvailable: boolean; agentAvailable: boolean }) {
    setEnabled(status.enabled);
    setKeyringAvailable(status.keyringAvailable);
    setAgentAvailable(status.agentAvailable);
  }

  function enable() {
    confirmToolChange(t, sshToggle, true, async () => {
      const status = await sshSetEnabled(true);
      applyStatus(status);
      await loadHosts();
    });
  }

  function disable() {
    confirmToolChange(t, sshToggle, false, async () => {
      applyStatus(await sshSetEnabled(false));
    });
  }

  useEffect(() => {
    if (!enabled || hosts.length === 0 || restored.current) return;
    restored.current = true;
    const detached = detachedHostId();
    if (detached) {
      const host = hosts.find((item) => item.id === detached);
      if (!host) {
        setError(t("zdx.text.ssh.detachedMissing"));
        setReadyForLaunch(true);
        return;
      }
      const key = `ssh-${host.id}-${(tabSerial += 1)}`;
      setTabs([{ key, host, generation: 0, sessionId: null, phase: "connecting", suspended: false }]);
      setActive(key);
      setReadyForLaunch(true);
      return;
    }
    if (tabsRef.current.length > 0) {
      setReadyForLaunch(true);
      return;
    }
    const opened = readOpenHosts().flatMap((id) => {
      const host = hosts.find((item) => item.id === id);
      return host ? [host] : [];
    });
    if (opened.length === 0) {
      writeOpenHosts([]);
      setReadyForLaunch(true);
      return;
    }
    const next = opened.map((host) => ({
      key: `ssh-${host.id}-${(tabSerial += 1)}`,
      host,
      generation: 0,
      sessionId: null,
      phase: "connecting",
      suspended: false,
    }));
    skipEmptySave.current = true;
    let index = next.length - 1;
    try {
      const saved = JSON.parse(localStorage.getItem("pixo-ssh-view") || "null");
      if (saved?.ids === opened.map(host => host.id).join(",")) {
        if (["single","splitX","splitY","mixed"].includes(saved.layout)) setLayout(saved.layout);
        if (Number.isFinite(saved.secondary)) setSecondary(paneSize(saved.secondary));
        if (Number.isFinite(saved.ratio)) setRatio(paneSize(saved.ratio));
        if (Number.isInteger(saved.index) && next[saved.index]) index = saved.index;
        next.forEach((tab: OpenTab, i) => {
          if (typeof saved.aliases?.[i] === "string") tab.alias = saved.aliases[i].slice(0,64);
        });
      }
    } catch { /* Old or unavailable preferences */ }
    setTabs(next);
    setActive(next[index].key);
    setBoard(false);
    setReadyForLaunch(true);
  }, [enabled, hosts, t]);

  useEffect(() => {
    if (detachedHostId()) return;
    if (!restored.current) return;
    if (tabs.length === 0 && skipEmptySave.current) {
      skipEmptySave.current = false;
      return;
    }
    const ids = tabs.slice(0,12).map(tab => tab.host.id);
    writeOpenHosts(ids);
    try {
      localStorage.setItem("pixo-ssh-view", JSON.stringify({
        ids:ids.join(","), layout, ratio, secondary, index:tabs.findIndex(tab => tab.key === active),
        aliases:tabs.slice(0,12).map(tab => tab.alias)
      }));
    } catch { /* Session only */ }
  }, [tabs, layout, ratio, secondary, active]);

  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const state = location.state as { openSettings?: boolean; hostId?: number } | null;
    if (location.pathname !== "/ssh" || !state?.openSettings) return;
    setSettingsOpen(true);
    navigate("/ssh", { replace: true, state: state.hostId ? { hostId: state.hostId } : null });
  }, [location.pathname, location.state, navigate]);
  const launchedHost = useRef<number | null>(null);

  function connect(host: SshHost, fresh = false) {
    rememberHost(host.id);
    setError("");
    setBoard(false);
    const existing = fresh ? null : focusExistingSession(tabsRef.current.map((tab) => ({ key: tab.key, hostId: tab.host.id, phase: tab.phase })), host.id);
    if (existing) {
      setActive(existing.key);
      if (existing.reconnect) reconnectTab(existing.key);
      return;
    }
    const key = `ssh-${host.id}-${tabSerial += 1}`;
    setTabs((current) => current.some((tab) => tab.host.id === host.id) && !fresh ? current : [...current, { key, host, generation: 0, sessionId: null, phase: "connecting", suspended: false }]);
    setActive(key);
  }

  useEffect(() => {
    if (!readyForLaunch || location.pathname !== "/ssh") return;
    const hostId = (location.state as { hostId?: number } | null)?.hostId;
    if (!hostId) {
      launchedHost.current = null;
      return;
    }
    if (!enabled || hosts.length === 0 || launchedHost.current === hostId) return;
    const host = hosts.find((item) => item.id === hostId);
    if (!host) return;
    launchedHost.current = hostId;
    connect(host);
    navigate("/ssh", { replace: true, state: null });
  }, [enabled, hosts, location.pathname, location.state, navigate, readyForLaunch]);

  function applyClose(shouldClose: (tab: OpenTab, index: number) => boolean, preferKey?: string) {
    const result = tabsAfterClose(tabsRef.current, activeRef.current, shouldClose, preferKey);
    const remaining = new Set(result.tabs.map(tab => tab.sessionId));
    setDecisions(queue => queue.filter(item => remaining.has(item.sessionId)));
    setTabs(result.tabs);
    setActive(result.activeKey);
    if (detachedHostId() && result.tabs.length === 0) {
      void getCurrentWindow().close().catch(() => undefined);
    }
    if (!detachedHostId() && result.tabs.length === 0) setBoard(true);
  }

  function closeTab(key: string) {
    applyClose((tab) => tab.key === key);
  }

  async function detachTab(tab: OpenTab) {
    const opened = await openSshWindow(tab.host);
    if (!opened) {
      setError(t("zdx.text.ssh.error.window_unavailable"));
      return;
    }
    if (!detachedHostId()) closeTab(tab.key);
  }

  function reconnectTab(key: string) {
    setTabs((current) => current.map((item) => item.key === key ? { ...item, generation: item.generation + 1, phase: "connecting", sessionId: null, suspended: false } : item));
  }

  function tabKeyFrom(target: EventTarget | null) {
    if (!(target instanceof Element)) return null;
    return target.closest(".ant-tabs-nav [data-node-key]")?.getAttribute("data-node-key") ?? null;
  }

  function runTabMenu(action: string) {
    const key = tabMenuKey.current;
    setTabMenu(null);
    if (!key) return;
    const tab = tabsRef.current.find((item) => item.key === key);
    if (!tab) return;
    const index = tabsRef.current.findIndex((item) => item.key === key);
    if (action === "rename") setRename({key, name:tab.alias || tab.host.name});
    if (action === "duplicate") connect(tab.host, true);
    if (action === "detach") void detachTab(tab);
    if (action === "copy") void navigator.clipboard.writeText(sshEndpoint(tab.host)).catch(() => undefined);
    if (action === "reconnect") reconnectTab(key);
    if (action === "disconnect" && tab.sessionId) {
      void sshDisconnect(tab.sessionId).catch((caught) => {
        if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
      });
    }
    if (action === "close") closeTab(key);
    if (action === "closeOthers") applyClose((item) => item.key !== key, key);
    if (action === "closeRight") applyClose((_item, itemIndex) => itemIndex > index, key);
    if (action === "closeAll") applyClose(() => true);
  }

  async function removeHost(host: SshHost, detach = false) {
    try {
      await sshDeleteHost(host.id, detach);
      applyClose(tab => tab.host.id === host.id);
      try { localStorage.removeItem("pixo-ssh-color-" + host.id); } catch { /* Optional preference */ }
      await loadHosts();
    } catch (caught) {
      if (caught instanceof SshRequestError && caught.code === "endpoint_in_use") {
        Modal.warning({
          title: t("zdx.text.ssh.endpointInUseTitle", { name: host.name }),
          content: t("zdx.text.ssh.endpointInUseBody", { endpoints: String(caught.params.endpoints ?? "") }),
          okText: t("zdx.label.ssh.cancel"),
        });
        return;
      }
      if (caught instanceof SshRequestError && caught.code === "jump_in_use") {
        Modal.confirm({
          title: t("zdx.text.ssh.jumpInUseTitle", { name: host.name }),
          content: t("zdx.text.ssh.jumpInUseBody", { hosts: String(caught.params.hosts ?? "") }),
          okText: t("zdx.label.ssh.deleteHost"),
          cancelText: t("zdx.label.ssh.cancel"),
          okButtonProps: { danger: true },
          onOk: () => removeHost(host, true),
        });
        return;
      }
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  function onEvent(tab: OpenTab, sessionId: number, event: SshSessionEvent) {
    if (event.type === "state") {
      setTabs((current) => current.map((item) => item.key === tab.key ? { ...item, phase: event.state, sessionId } : item));
      if (event.state === "ready") void loadHosts();
    }
    if (event.type === "closed") {
      setTabs((current) => current.map((item) => item.key === tab.key ? { ...item, phase: "closed", sessionId } : item));
      setDecisions(queue => queue.filter(item => item.sessionId !== sessionId ||
        (item.event.type === "hostkey" && item.event.status !== "unknown")));
    }
    if (event.type === "hostkey" || event.type === "prompt") {
      const hostName = event.type === "prompt" && event.hostName ? event.hostName : tab.host.name;
      setDecisions(queue => [...queue, { sessionId, hostName, event }]);
    }
    if (event.type === "notice") {
      setError(sshErrorText(t, { code: event.code, params: event.params ?? {} }));
      void loadHosts();
    }
  }

  if (!desktop) {
    return <Page title={t("zdx.label.ssh.title")}><Alert type="info" showIcon message={t("zdx.text.ssh.desktopOnly")} /></Page>;
  }
  if (enabled === null) {
    return <Page title={t("zdx.label.ssh.title")} description={t("zdx.text.ssh.description")}><ToolState loading description={t("zdx.text.app.opening")} /></Page>;
  }
  if (!enabled) {
    return (
      <Page title={t("zdx.label.ssh.title")} description={t("zdx.text.ssh.description")}>
        {error && <Alert type="error" showIcon message={error} />}
        <ToolState description={t("zdx.text.ssh.disabled")} action={<Button type="primary" onClick={enable}>{t("zdx.label.ssh.enable")}</Button>} />
      </Page>
    );
  }

  const currentTab = tabs.find(tab => tab.key === active);
  function chooseLayout(value:string) {
    setZoom(false);
    setLayout(value);
    if (value !== "single" && tabs.length === 1 && currentTab) connect(currentTab.host, true);
  }
  function divider(vertical: boolean, size: number, resize: (value: number) => void) {
    return <div role="separator" tabIndex={0} aria-valuenow={size} aria-valuemin={20} aria-valuemax={80}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      className="absolute z-10 touch-none"
      style={vertical ? {right:-4,top:0,bottom:0,width:8,cursor:"col-resize"} : {bottom:-4,left:0,right:0,height:8,cursor:"row-resize"}}
      onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const area = event.currentTarget.parentElement?.parentElement;
        if (!area) return;
        const rect = area.getBoundingClientRect();
        const fraction = vertical ? (event.clientX-rect.left)/rect.width : (event.clientY-rect.top)/rect.height;
        resize(paneSize(100 * fraction));
      }}
      onDoubleClick={() => resize(50)}
      onKeyDown={event => {
        if (!event.key.startsWith("Arrow")) return;
        event.preventDefault();
        resize(paneSize(size + (event.key === "ArrowLeft" || event.key === "ArrowUp" ? -5 : 5)));
      }} />;
  }
  const terminal = (
          <>
            {error && <Alert className="m-4" type="error" showIcon message={error} />}
            {tabs.length === 0 ? (
              <div className="flex min-h-0 flex-1 flex-col">
                {!detachedHostId() && (
                  <div className="flex shrink-0 items-center px-2">
                    <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => {setBoard(true); setBroadcastGroup("");}}>{t("zdx.label.ssh.backToHosts")}</Button>
                  </div>
                )}
                <div className="flex flex-1 items-center justify-center px-6">
                  <Typography.Text type="secondary">{t("zdx.text.ssh.noSession")}</Typography.Text>
                </div>
              </div>
            ) : (
              <div
                className="flex min-h-0 min-w-0 flex-1 flex-col"
                onContextMenu={(event) => {
                  const key = tabKeyFrom(event.target);
                  if (!key || !tabsRef.current.some((tab) => tab.key === key)) return;
                  event.preventDefault();
                  tabMenuKey.current = key;
                  setActive(key);
                  setTabMenu({ key, x: event.clientX, y: event.clientY });
                }}
                onMouseDown={(event) => {
                  if (event.button === 1 && tabKeyFrom(event.target)) event.preventDefault();
                }}
                onAuxClick={(event) => {
                  if (event.button !== 1) return;
                  const key = tabKeyFrom(event.target);
                  if (!key) return;
                  event.preventDefault();
                  closeTab(key);
                }}
              >
                <Tabs
                  className="min-w-0 shrink-0 [&_.ant-tabs-nav]:mb-0 [&_.ant-tabs-nav]:px-2 [&_.ant-tabs-content-holder]:hidden"
                  size="small"
                  tabBarGutter={4}
                  type="editable-card"
                  hideAdd
                  tabBarExtraContent={{
                    left: detachedHostId() ? null : (
                      <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => {setBoard(true); setBroadcastGroup("");}}>{t("zdx.label.ssh.backToHosts")}</Button>
                    ),
                    right: <div className="flex items-center gap-2 pl-2">
                      <Dropdown trigger={["click"]} menu={{items:hosts.map(host => ({
                        key: String(host.id), label:host.name, onClick:() => connect(host,true)
                      }))}}>
                        <Button size="small" type="text" aria-label={t("zdx.label.ssh.newSession")} icon={<PlusOutlined />} />
                      </Dropdown>
                      <Select size="small" variant="borderless" value={layout} onChange={chooseLayout}
                        aria-label={t("zdx.label.ssh.viewMode")} popupMatchSelectWidth={false}
                        options={["single","splitX","splitY","mixed"].map(value => ({value,label:t("zdx.label.ssh."+value)}))} />
                      {tabs.length > 1 && <Tooltip title={t("zdx.text.ssh.broadcast")}>
                        <Button size="small" danger={broadcast} disabled={readyIds.length < 2}
                          type={broadcast ? "primary" : "text"} aria-pressed={broadcast} onClick={() => setBroadcastGroup(broadcast ? "" : readySignature)}>
                          {t("zdx.label.ssh.broadcast")}
                        </Button>
                      </Tooltip>}
                    </div>,
                  }}
                  activeKey={active}
                  onChange={setActive}
                  onEdit={(key, action) => {
                    if (action !== "remove" || typeof key !== "string") return;
                    closeTab(key);
                  }}
                  items={tabs.map((tab) => ({
                    key: tab.key,
                    label: (
                      <span
                        className="inline-flex items-center gap-2"
                        draggable
                        onDoubleClick={() => layout !== "single" && tabs.length > 1 ? setZoom(!zoom) : setRename({key:tab.key, name:tab.alias || tab.host.name})}
                        onDragStart={event => {
                          moving.current = tab.key;
                          event.dataTransfer.setData("application/x-pixo-session", tab.key);
                          event.dataTransfer.effectAllowed = "move";
                        }}
                        onDragOver={event => { if (moving.current) event.preventDefault(); }}
                        onDrop={event => {
                          event.preventDefault();
                          const from = moving.current;
                          moving.current = "";
                          setTabs(old => moveSession(old,from,tab.key));
                        }}
                        onDragEnd={(event) => {
                          if (!moving.current) return;
                          moving.current = "";
                          if (detachedHostId()) return;
                          if (event.clientX === 0 && event.clientY === 0) return;
                          const outside = event.clientX < 0 || event.clientY < 0 || event.clientX > window.innerWidth || event.clientY > window.innerHeight;
                          if (outside) void detachTab(tab);
                        }}
                      >
                        <SessionDot phase={tab.phase} />
                        <span className="max-w-36 truncate">{tab.alias || tab.host.name}</span>
                      </span>
                    ),
                  }))}
                />
                {broadcast && <Alert type="warning" showIcon message={t("zdx.label.ssh.broadcastNow",{count:readyIds.length})} />}
                <div ref={setArea} className="flex min-h-0 min-w-0 flex-1 overflow-auto" style={wrapped ? {
                  display:"grid", gridTemplateColumns:"repeat(" + panes.columns + ",minmax(0,1fr))",
                  gridAutoRows:"minmax(190px,1fr)",
                } : mixed ? {
                  display:"grid",
                  gridTemplateColumns:panes.first + "px minmax(0,1fr)",
                  gridTemplateRows:panes.second + "px repeat(" + (tabs.length-2) + ",minmax(190px,1fr))",
                } : {flexDirection:stack ? "column" : "row"}}>
                  {tabs.map((tab,index) => (
                    <div key={tab.key} data-session={tab.key} onPointerDownCapture={() => setActive(tab.key)} onFocusCapture={() => setActive(tab.key)}
                      className="relative min-h-0 min-w-0 flex-col"
                      style={{
                        display: split || active === tab.key ? "flex" : "none",
                        gridRow:mixed && index === 0 ? "1 / -1" : undefined,
                        flex: split && index === 0 ? "0 0 " + panes.first + "px" : "1 1 0",
                        minWidth: 0, minHeight: 0, boxSizing: "border-box",
                        border: split ? "1px solid " + (tab.key === active ? token.colorPrimary : token.colorBorderSecondary) : undefined
                      }}>
                      {layout !== "single" && tabs.length > 1 && <div
                        className="flex cursor-pointer items-center justify-between border-0 px-3 py-1 text-xs"
                        style={{color:token.colorTextSecondary,background:token.colorFillQuaternary}}
                        onDoubleClick={() => setZoom(!zoom)}>
                        <span>{tab.alias || tab.host.name}</span>
                        <button type="button" className="cursor-pointer border-0 bg-transparent text-xs text-inherit" onClick={() => setZoom(!zoom)}>
                          {t(zoom ? "zdx.label.ssh.restorePane" : "zdx.label.ssh.expandPane")}
                        </button>
                      </div>}
                      <TerminalView
                        host={tab.host}
                        connectKey={tab.generation}
                        autoConnect={!tab.suspended}
                        onSession={(sessionId) => setTabs((current) => current.map((item) => item.key === tab.key ? { ...item, sessionId } : item))}
                        onEvent={(sessionId, event) => onEvent(tab, sessionId, event)}
                        onReconnect={() => reconnectTab(tab.key)}
                        onClose={() => closeTab(tab.key)}
                        broadcastIds={broadcast ? readyIds : []}
                      />
                      {split && !wrapped && index === 0 && divider(!stack,ratio,setRatio)}
                      {mixed && index === 1 && divider(false,secondary,setSecondary)}
                    </div>
                  ))}
                </div>
                <Modal open={!!rename} title={t("zdx.label.ssh.renameTab")} onCancel={() => setRename(null)}
                  onOk={() => {
                    if (rename) setTabs(old => old.map(item => item.key === rename.key ? {...item,alias:rename.name.trim()} : item));
                    setRename(null);
                  }}>
                  {rename && <Input autoFocus maxLength={64} value={rename.name} onChange={event => setRename({...rename,name:event.target.value})} />}
                </Modal>
                {tabMenu && (
                  <Dropdown
                    open
                    trigger={["click"]}
                    getPopupContainer={() => document.body}
                    onOpenChange={(open) => { if (!open) setTabMenu(null); }}
                    menu={{
                      items: [
                        { key: "rename", label:t("zdx.label.ssh.renameTab") },
                        { key: "duplicate", label: t("zdx.label.ssh.duplicateSession") },
                        { key: "detach", label: t("zdx.label.ssh.detach"), disabled: Boolean(detachedHostId()) },
                        { key: "copy", label: t("zdx.label.ssh.copyConnection") },
                        { type: "divider" },
                        { key: "reconnect", label: t("zdx.label.ssh.reconnect") },
                        { key: "disconnect", label: t("zdx.label.ssh.disconnect"), disabled: !tabs.some((tab) => tab.key === tabMenu.key && tab.sessionId && tab.phase !== "closed") },
                        { type: "divider" },
                        { key: "close", label: t("zdx.label.ssh.closeSession") },
                        { key: "closeOthers", label: t("zdx.label.ssh.closeOtherSessions"), disabled: tabs.length < 2 },
                        { key: "closeRight", label: t("zdx.label.ssh.closeSessionsToRight"), disabled: tabs.findIndex((tab) => tab.key === tabMenu.key) >= tabs.length - 1 },
                        { key: "closeAll", label: t("zdx.label.ssh.closeAllSessions") },
                      ],
                      onClick: ({ key }) => runTabMenu(key),
                    }}
                  >
                    <span className="fixed z-30 h-px w-px" style={{ left: tabMenu.x, top: tabMenu.y }} />
                  </Dropdown>
                )}
              </div>
            )}
          </>
  );

  const detached = detachedHostId() !== null;

  return (
    <Page fill padded={false} title={t("zdx.label.ssh.title")}>
    <div className="flex min-h-0 w-full flex-1">
      {!detached && board && (
          <div className="flex min-w-0 flex-1 flex-col">
          {error && <Alert type="error" message={error} closable onClose={() => setError("")} />}
          <HostList
            hosts={hosts}
            query={query}
            onQuery={setQuery}
            onConnect={connect}
            onEdit={(host) => { setEditing(host); setFormOpen(true); }}
            onDelete={(host) => void removeHost(host)}
            onCreate={() => { setEditing(null); setFormOpen(true); }}
            onImport={() => setImportOpen(true)}
            onSettings={() => setSettingsOpen(true)}
            onResume={tabs.length ? () => setBoard(false) : undefined}
            openIds={tabs.filter(tab => tab.phase === "ready").map((tab) => tab.host.id)}
            onReorder={(ids) => {
              setHosts((current) => {
                const byId = new Map(current.map((host) => [host.id, host]));
                const group = byId.get(ids[0])?.groupName ?? null;
                const next: SshHost[] = [];
                let inserted = false;
                for (const host of current) {
                  if ((host.groupName ?? null) !== group) {
                    next.push(host);
                    continue;
                  }
                  if (!inserted) {
                    ids.forEach((id, index) => {
                      const item = byId.get(id);
                      if (item) next.push({ ...item, sortOrder: index });
                    });
                    inserted = true;
                  }
                }
                return next;
              });
              void sshReorderHosts(ids).catch((caught) => {
                void loadHosts();
                if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
              });
            }}
          />
          </div>
      )}
      <div className={!detached && board ? "hidden" : "flex min-h-0 min-w-0 flex-1 flex-col"}>
        {terminal}
      </div>
      <HostForm
        host={editing}
        hosts={hosts}
        open={formOpen}
        keyringAvailable={keyringAvailable}
        agentAvailable={agentAvailable}
        onClose={() => setFormOpen(false)}
        onSaved={(host,open) => { void loadHosts(); if (open) connect(host,true); }}
      />
      <ImportConfig open={importOpen} onClose={() => setImportOpen(false)} onImported={() => void loadHosts()} />
      <SessionPrompt
        key={decision ? decision.sessionId + "-" + (decision.event.type === "prompt" ? decision.event.promptId : "host") : "empty"}
        decision={decision}
        onDone={() => setDecisions(queue => queue.filter(item => item !== decision))}
        onHostKey={(sessionId, accept) => sshHostKeyDecide(sessionId, accept)}
        onAnswer={(sessionId, promptId, secret, remember, cancel) => sshAnswer(sessionId, promptId, secret, remember, cancel)}
      />
      <Drawer title={t("zdx.label.system.ssh")} open={settingsOpen} onClose={() => setSettingsOpen(false)} width={480} destroyOnHidden>
        <Flex vertical gap={24}>
          <SettingGroup>
            <SettingRow label={t("zdx.label.system.sshFeature")} description={t("zdx.text.system.toolOn")}>
              <Switch aria-label={t("zdx.label.system.sshFeature")} checked onChange={(value) => { if (!value) disable(); }} />
            </SettingRow>
          </SettingGroup>
          <SshSettingsPage />
        </Flex>
      </Drawer>
    </div>
    </Page>
  );
}
