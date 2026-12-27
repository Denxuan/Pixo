import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { SshRequestError, sshAnswer, sshDeleteHost, sshDisconnect, sshHostKeyDecide, sshHosts, sshReorderHosts, sshSetEnabled, sshStatus } from "@/api/ssh";
import Page from "@/components/Page";
import ToolState from "@/components/ToolState";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import HostForm from "@/components/ssh/HostForm";
import HostList from "../components/HostList";
import ImportConfig from "../components/ImportConfig";
import SessionPrompt, { type SshDecision } from "@/components/ssh/SessionPrompt";
import TerminalView from "../components/TerminalView";
import SshSettingsPage from "./SshSettings";
import { confirmToolChange, type ToolToggleCopy } from "@/utils/toolToggle";
import type { SshHost, SshSessionEvent } from "@/types/ssh";
import { isDesktop } from "@/utils/desktop";
import { sshErrorText, sshPhaseText } from "@/utils/sshMessage";
import { focusExistingSession, sshEndpoint, tabsAfterClose } from "@/utils/sshTabs";
import { readOpenHosts, rememberHost, writeOpenHosts } from "@/utils/sshSessions";
import { detachedHostId, openSshWindow } from "../lib/sshWindow";

type OpenTab = {
  key: string;
  host: SshHost;
  generation: number;
  sessionId: number | null;
  phase: string;
  suspended: boolean;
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
  const [broadcast, setBroadcast] = useState(false);
  const [active, setActive] = useState("");
  const [tabMenu, setTabMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [decision, setDecision] = useState<SshDecision | null>(null);
  const [error, setError] = useState("");
  const tabsRef = useRef(tabs);
  const activeRef = useRef(active);
  const tabMenuKey = useRef("");
  const restored = useRef(false);
  const [readyForLaunch, setReadyForLaunch] = useState(false);
  const [board, setBoard] = useState(() => detachedHostId() === null);
  const skipEmptySave = useRef(false);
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
        setDecision(null);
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
    setTabs(next);
    setActive(next[next.length - 1]?.key ?? "");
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
    writeOpenHosts(tabs.map((tab) => tab.host.id));
  }, [tabs]);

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
      setTabs((current) => current.filter((tab) => tab.host.id !== host.id));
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
      setDecision((current) => {
        if (current?.sessionId !== sessionId) return current;
        if (current.event.type === "hostkey" && current.event.status !== "unknown") return current;
        return null;
      });
    }
    if (event.type === "hostkey" || event.type === "prompt") {
      const hostName = event.type === "prompt" && event.hostName ? event.hostName : tab.host.name;
      setDecision({ sessionId, hostName, event });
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

  const terminal = (
          <>
            {error && <Alert className="m-4" type="error" showIcon message={error} />}
            {tabs.length === 0 ? (
              <div className="flex min-h-0 flex-1 flex-col">
                {!detachedHostId() && (
                  <div className="flex shrink-0 items-center px-2">
                    <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => setBoard(true)}>{t("zdx.label.ssh.backToHosts")}</Button>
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
                  className="min-h-0 flex-1 [&_.ant-tabs-nav]:mb-0 [&_.ant-tabs-nav]:px-2 [&_.ant-tabs-body-holder]:flex [&_.ant-tabs-body-holder]:min-h-0 [&_.ant-tabs-body-holder]:flex-1 [&_.ant-tabs-body-holder]:flex-col"
                  classNames={{ body: "min-h-0 flex-1", content: "h-full min-h-0 [&.ant-tabs-content-active]:flex [&.ant-tabs-content-active]:flex-col" }}
                  styles={{
                    root: { display: "flex", flexDirection: "column", flex: 1, minHeight: 0 },
                    body: { height: "100%", minHeight: 0, display: "flex", flexDirection: "column" },
                    content: { flex: 1, height: "100%", minHeight: 0 },
                  }}
                  type="editable-card"
                  hideAdd
                  tabBarExtraContent={{
                    left: detachedHostId() ? null : (
                      <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => setBoard(true)}>{t("zdx.label.ssh.backToHosts")}</Button>
                    ),
                    right: tabs.length > 1 ? (
                      <Tooltip title={t("zdx.text.ssh.broadcast")}>
                        <Button size="small" type={broadcast ? "primary" : "default"} aria-pressed={broadcast} aria-label={t("zdx.label.ssh.broadcast")} onClick={() => setBroadcast((value) => !value)}>
                          {t("zdx.label.ssh.broadcast")}
                        </Button>
                      </Tooltip>
                    ) : null,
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
                        draggable={!detachedHostId()}
                        onDragEnd={(event) => {
                          if (event.clientX === 0 && event.clientY === 0) return;
                          const outside = event.clientX < 0 || event.clientY < 0 || event.clientX > window.innerWidth || event.clientY > window.innerHeight;
                          if (outside) void detachTab(tab);
                        }}
                      >
                        <SessionDot phase={tab.phase} />
                        {tab.host.name}
                      </span>
                    ),
                    children: (
                      <TerminalView
                        host={tab.host}
                        connectKey={tab.generation}
                        autoConnect={!tab.suspended}
                        onSession={(sessionId) => setTabs((current) => current.map((item) => item.key === tab.key ? { ...item, sessionId } : item))}
                        onEvent={(sessionId, event) => onEvent(tab, sessionId, event)}
                        onReconnect={() => reconnectTab(tab.key)}
                        onClose={() => closeTab(tab.key)}
                        broadcastIds={broadcast ? tabs.flatMap((item) => item.phase === "ready" && item.sessionId ? [item.sessionId] : []) : []}
                      />
                    ),
                  }))}
                />
                {tabMenu && (
                  <Dropdown
                    open
                    trigger={["click"]}
                    getPopupContainer={() => document.body}
                    onOpenChange={(open) => { if (!open) setTabMenu(null); }}
                    menu={{
                      items: [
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
            openIds={tabs.map((tab) => tab.host.id)}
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
                if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
              });
            }}
          />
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
        onSaved={() => void loadHosts()}
      />
      <ImportConfig open={importOpen} onClose={() => setImportOpen(false)} onImported={() => void loadHosts()} />
      <SessionPrompt
        decision={decision}
        onDone={() => setDecision(null)}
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
