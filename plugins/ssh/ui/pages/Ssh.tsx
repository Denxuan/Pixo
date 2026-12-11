import { X } from "lucide-react";
import { listen } from "@tauri-apps/api/event";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Sheet } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";

import { SshRequestError, sshAnswer, sshDeleteHost, sshDisconnect, sshHostKeyDecide, sshHosts, sshSetEnabled, sshStatus } from "@/api/ssh";
import Page from "@/components/Page";
import ToolState from "@/components/ToolState";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import HostForm from "@/components/ssh/HostForm";
import HostList from "../components/HostList";
import HostSplit from "@/components/ssh/HostSplit";
import ImportConfig from "../components/ImportConfig";
import SessionPrompt, { type SshDecision } from "@/components/ssh/SessionPrompt";
import TerminalView from "../components/TerminalView";
import SshSettingsPage from "./SshSettings";
import { confirmToolChange, type ToolToggleCopy } from "@/utils/toolToggle";
import type { SshHost, SshSessionEvent } from "@/types/ssh";
import { isDesktop } from "@/utils/desktop";
import { sshErrorText } from "@/utils/sshMessage";
import { focusExistingSession, sshEndpoint, tabsAfterClose } from "@/utils/sshTabs";
import { readOpenHosts, rememberHost, writeOpenHosts } from "@/utils/sshSessions";

type OpenTab = {
  key: string;
  host: SshHost;
  generation: number;
  sessionId: number | null;
  phase: string;
  suspended: boolean;
};

function SessionDot({ phase }: { phase: string }) {
  const dot = phase === "ready"
    ? "inline-block h-1.5 w-1.5 rounded-full bg-green-500"
    : phase === "closed"
      ? "inline-block h-1.5 w-1.5 rounded-full bg-destructive"
      : phase === "idle"
        ? "inline-block h-1.5 w-1.5 rounded-full bg-zinc-400"
        : "inline-block h-1.5 w-1.5 rounded-full bg-amber-500";
  return <span className={dot} />;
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
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editing, setEditing] = useState<SshHost | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [active, setActive] = useState("");
  const [tabMenu, setTabMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [decision, setDecision] = useState<SshDecision | null>(null);
  const [error, setError] = useState("");
  const tabsRef = useRef(tabs);
  const activeRef = useRef(active);
  const tabMenuKey = useRef("");
  const restored = useRef(false);
  const [readyForLaunch, setReadyForLaunch] = useState(false);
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
      phase: "idle",
      suspended: true,
    }));
    skipEmptySave.current = true;
    setTabs(next);
    setActive(next[next.length - 1]?.key ?? "");
    setSelectedId(next[next.length - 1]?.host.id ?? null);
    setReadyForLaunch(true);
  }, [enabled, hosts]);

  useEffect(() => {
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
    if (!state?.openSettings) return;
    setSettingsOpen(true);
    navigate("/ssh", { replace: true, state: state.hostId ? { hostId: state.hostId } : null });
  }, [location.state, navigate]);
  const launchedHost = useRef<number | null>(null);

  function connect(host: SshHost, fresh = false) {
    rememberHost(host.id);
    setError("");
    setSelectedId(host.id);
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
    if (!readyForLaunch) return;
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
  }, [enabled, hosts, location.state, navigate, readyForLaunch]);

  function applyClose(shouldClose: (tab: OpenTab, index: number) => boolean, preferKey?: string) {
    const result = tabsAfterClose(tabsRef.current, activeRef.current, shouldClose, preferKey);
    setTabs(result.tabs);
    setActive(result.activeKey);
  }

  function closeTab(key: string) {
    applyClose((tab) => tab.key === key);
  }

  function reconnectTab(key: string) {
    setTabs((current) => current.map((item) => item.key === key ? { ...item, generation: item.generation + 1, phase: "connecting", sessionId: null, suspended: false } : item));
  }

  function tabKeyFrom(target: EventTarget | null) {
    if (!(target instanceof Element)) return null;
    return target.closest(".pixo-tabs-nav [data-node-key]")?.getAttribute("data-node-key") ?? null;
  }

  function runTabMenu(action: string) {
    const key = tabMenuKey.current;
    setTabMenu(null);
    if (!key) return;
    const tab = tabsRef.current.find((item) => item.key === key);
    if (!tab) return;
    const index = tabsRef.current.findIndex((item) => item.key === key);
    if (action === "duplicate") connect(tab.host, true);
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
        confirm({
          warning: true,
          title: t("zdx.text.ssh.endpointInUseTitle", { name: host.name }),
          content: t("zdx.text.ssh.endpointInUseBody", { endpoints: String(caught.params.endpoints ?? "") }),
          okText: t("zdx.label.ssh.cancel"),
        });
        return;
      }
      if (caught instanceof SshRequestError && caught.code === "jump_in_use") {
        confirm({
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
    return <Page title={t("zdx.label.ssh.title")}><Alert>{t("zdx.text.ssh.desktopOnly")}</Alert></Page>;
  }
  if (enabled === null) {
    return <Page title={t("zdx.label.ssh.title")} description={t("zdx.text.ssh.description")}><ToolState loading description={t("zdx.text.app.opening")} /></Page>;
  }
  if (!enabled) {
    return (
      <Page title={t("zdx.label.ssh.title")} description={t("zdx.text.ssh.description")}>
        {error && <Alert tone="error">{error}</Alert>}
        <ToolState description={t("zdx.text.ssh.disabled")} action={<Button onClick={enable}>{t("zdx.label.ssh.enable")}</Button>} />
      </Page>
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full flex-1">
      <HostSplit
        start={(
          <HostList
            hosts={hosts}
            query={query}
            selectedId={selectedId}
            onQuery={setQuery}
            onSelect={setSelectedId}
            onConnect={connect}
            onEdit={(host) => { setEditing(host); setFormOpen(true); }}
            onDelete={(host) => void removeHost(host)}
            onCreate={() => { setEditing(null); setFormOpen(true); }}
            onImport={() => setImportOpen(true)}
            onSettings={() => setSettingsOpen(true)}
          />
        )}
        end={(
          <>
            {error && <Alert tone="error" className="m-3">{error}</Alert>}
            {tabs.length === 0 ? (
              <div className="flex flex-1 items-center justify-center px-6">
                <p className="text-sm text-muted-foreground">{t("zdx.text.ssh.noSession")}</p>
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
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="pixo-tabs-nav flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-3 pt-2" role="tablist">
                    {tabs.map((tab) => (
                      <div
                        key={tab.key}
                        role="tab"
                        data-node-key={tab.key}
                        aria-selected={tab.key === active}
                        tabIndex={0}
                        className={tab.key === active
                          ? "mb-1 flex cursor-pointer items-center gap-1.5 rounded-md bg-accent px-2 py-1 text-sm text-foreground outline-none"
                          : "mb-1 flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-sm text-muted-foreground outline-none hover:bg-muted"}
                        onClick={() => setActive(tab.key)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") setActive(tab.key);
                        }}
                      >
                        <SessionDot phase={tab.phase} />
                        <span className="max-w-40 truncate">{tab.host.name}</span>
                        <button
                          type="button"
                          className="inline-flex h-4 w-4 items-center justify-center rounded-sm text-muted-foreground hover:bg-background hover:text-foreground"
                          aria-label={t("zdx.label.ui.close")}
                          onClick={(event) => {
                            event.stopPropagation();
                            closeTab(tab.key);
                          }}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col">
                    {tabs.map((tab) => (
                      <div key={tab.key} className={tab.key === active ? "flex h-full min-h-0 flex-1 flex-col" : "hidden"}>
                        <TerminalView
                          host={tab.host}
                          connectKey={tab.generation}
                          autoConnect={!tab.suspended}
                          onSession={(sessionId) => setTabs((current) => current.map((item) => item.key === tab.key ? { ...item, sessionId } : item))}
                          onEvent={(sessionId, event) => onEvent(tab, sessionId, event)}
                          onReconnect={() => reconnectTab(tab.key)}
                          onClose={() => closeTab(tab.key)}
                        />
                      </div>
                    ))}
                  </div>
                </div>
                {tabMenu && (
                  <div
                    data-menu=""
                    className="fixed z-[3200] min-w-44 rounded-md border border-border bg-popover p-1 text-sm text-popover-foreground shadow-md"
                    style={{ left: tabMenu.x, top: tabMenu.y }}
                  >
                    {([
                      ["duplicate", t("zdx.label.ssh.duplicateSession"), false],
                      ["copy", t("zdx.label.ssh.copyConnection"), false],
                      ["reconnect", t("zdx.label.ssh.reconnect"), false],
                      ["disconnect", t("zdx.label.ssh.disconnect"), !tabs.some((tab) => tab.key === tabMenu.key && tab.sessionId && tab.phase !== "closed")],
                      ["close", t("zdx.label.ssh.closeSession"), false],
                      ["closeOthers", t("zdx.label.ssh.closeOtherSessions"), tabs.length < 2],
                      ["closeRight", t("zdx.label.ssh.closeSessionsToRight"), tabs.findIndex((tab) => tab.key === tabMenu.key) >= tabs.length - 1],
                      ["closeAll", t("zdx.label.ssh.closeAllSessions"), false],
                    ] as const).map(([key, label, disabled]) => (
                      <button
                        key={key}
                        type="button"
                        disabled={disabled}
                        className="flex w-full rounded-sm px-2 py-1.5 text-left hover:bg-accent disabled:opacity-40"
                        onClick={() => runTabMenu(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      />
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
      <Sheet open={settingsOpen} onOpenChange={setSettingsOpen} title={t("zdx.label.system.ssh")}>
        <div className="flex flex-col gap-6">
          <SettingGroup>
            <SettingRow label={t("zdx.label.system.sshFeature")} description={t("zdx.text.system.toolOn")}>
              <Switch label={t("zdx.label.system.sshFeature")} checked onCheckedChange={(value) => { if (!value) disable(); }} />
            </SettingRow>
          </SettingGroup>
          <SshSettingsPage />
        </div>
      </Sheet>
    </div>
  );
}
