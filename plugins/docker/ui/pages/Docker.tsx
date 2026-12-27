import { Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import { DockerRequestError, dockerAnswer, dockerConnect, dockerDeleteEndpoint, dockerDisconnect, dockerEndpoints, dockerHostKeyDecide, dockerHosts, dockerRenew, dockerSetEnabled, dockerStatus, dockerSummary } from "@plugins/docker/ui/api";
import { sshStatus } from "@plugins/docker/shims/ssh";
import Page from "@/components/Page";
import ToolState from "@/components/ToolState";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import ConnectPrompt, { type DockerDecision } from "@plugins/docker/ui/components/ConnectPrompt";
import EndpointForm from "@plugins/docker/ui/components/EndpointForm";
import EndpointList from "@plugins/docker/ui/components/EndpointList";
import ImportContexts from "@plugins/docker/ui/components/ImportContexts";
import ResourcePanel from "@plugins/docker/ui/components/ResourcePanel";
import DockerSettingsPage from "@plugins/docker/ui/pages/DockerSettings";
import { confirmToolChange } from "@/utils/toolToggle";
import { dockerToggle } from "@plugins/docker/ui/toggle";
import type { DockerConnectEvent, DockerEndpoint, DockerHost, EngineSummary } from "@plugins/docker/ui/types";
import { isDesktop } from "@/utils/desktop";
import { dockerErrorText } from "@plugins/docker/ui/message";

export default function DockerPage() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [imageUpdates, setImageUpdates] = useState(false);
  const [endpoints, setEndpoints] = useState<DockerEndpoint[]>([]);
  const [hosts, setHosts] = useState<DockerHost[]>([]);
  const [sshEnabled, setSshEnabled] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [connectedId, setConnectedId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [phase, setPhase] = useState("");
  const [summary, setSummary] = useState<EngineSummary | null>(null);
  const [error, setError] = useState("");
  const [decision, setDecision] = useState<DockerDecision | null>(null);
  const [editing, setEditing] = useState<DockerEndpoint | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [note, setNote] = useState("");
  const ticket = useRef(0);
  const launchedEndpoint = useRef<number | null>(null);
  const phaseRef = useRef("");
  const reviving = useRef(false);
  const holdRenew = useRef(false);
  const connectRef = useRef<(endpoint: DockerEndpoint) => Promise<void>>(async () => undefined);
  const connectWatch = useRef<number | null>(null);
  const prompting = useRef(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const state = location.state as { openSettings?: boolean; hostId?: number } | null;
    if (location.pathname !== "/docker" || !state?.openSettings) return;
    setSettingsOpen(true);
    navigate("/docker", { replace: true, state: state.hostId ? { hostId: state.hostId } : null });
  }, [location.pathname, location.state, navigate]);
  const connected = endpoints.find((item) => item.id === connectedId) ?? null;
  phaseRef.current = phase;

  const reload = useCallback(async () => {
    const [status, listed, hosts, sshEnabled] = await Promise.all([
      dockerStatus(),
      dockerEndpoints(),
      dockerHosts().catch(() => [] as DockerHost[]),
      sshStatus().then((current) => current.enabled).catch(() => false),
    ]);
    setEnabled(status.enabled);
    setImageUpdates(status.imageUpdates);
    setEndpoints(listed);
    setSshEnabled(sshEnabled);
    setHosts(hosts);
  }, []);

  useEffect(() => {
    if (!isDesktop()) {
      setEnabled(false);
      return;
    }
    void reload().catch((caught: unknown) => {
      setEnabled((current) => current ?? false);
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    });
  }, [reload, t]);

  useEffect(() => {
    if (!isDesktop()) return;
    let disposed = false;
    const stops: Array<() => void> = [];
    for (const name of ["docker://hosts", "ssh://hosts"]) {
      void listen(name, () => {
        void reload();
      }).then((unlisten) => {
        if (disposed) unlisten();
        else stops.push(unlisten);
      });
    }
    return () => {
      disposed = true;
      stops.forEach((stop) => stop());
    };
  }, [reload]);

  useEffect(() => {
    if (!isDesktop()) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen<boolean>("docker://enabled", (event) => {
      setEnabled(event.payload);
      if (event.payload) void reload().catch((caught: unknown) => {
        if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
      });
      if (!event.payload) {
        ticket.current += 1;
        setPhase("");
        setSummary(null);
        setOpenId(null);
        setDecision(null);
      }
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, [reload, t]);

  const connectedRef = useRef<number | null>(null);
  connectedRef.current = connectedId;
  useEffect(() => () => {
    ticket.current += 1;
    if (connectWatch.current !== null) {
      window.clearInterval(connectWatch.current);
      connectWatch.current = null;
    }
    const id = connectedRef.current;
    if (id) void dockerDisconnect(id).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (enabled !== true) return;
    if (location.pathname !== "/docker") return;
    const endpointId = (location.state as { hostId?: number } | null)?.hostId;
    if (!endpointId) {
      launchedEndpoint.current = null;
      return;
    }
    if (endpoints.length === 0 || launchedEndpoint.current === endpointId) return;
    const endpoint = endpoints.find((item) => item.id === endpointId);
    if (!endpoint) return;
    launchedEndpoint.current = endpointId;
    setOpenId(endpointId);
    void connect(endpoint);
    navigate("/docker", { replace: true, state: null });
  }, [enabled, endpoints, location.pathname, location.state, navigate]);

  function enter(endpoint: DockerEndpoint) {
    setOpenId(endpoint.id);
    void connect(endpoint);
  }

  function stopConnectWatch() {
    if (connectWatch.current !== null) {
      window.clearInterval(connectWatch.current);
      connectWatch.current = null;
    }
  }

  async function connect(endpoint: DockerEndpoint) {
    if (connectedRef.current === endpoint.id && (phaseRef.current === "connecting" || phaseRef.current === "ready")) return;
    stopConnectWatch();
    const current = ++ticket.current;
    const previous = connectedRef.current;
    connectedRef.current = endpoint.id;
    phaseRef.current = "connecting";
    prompting.current = false;
    setConnectedId(endpoint.id);
    setSummary(null);
    setDecision(null);
    setError("");
    setNote("");
    if (endpoint.kind === "ssh" && !sshEnabled) {
      phaseRef.current = "closed";
      setPhase("closed");
      setError(t("zdx.text.docker.sshOff"));
      if (previous && previous !== endpoint.id) void dockerDisconnect(previous).catch(() => undefined);
      return;
    }
    setPhase("connecting");
    if (previous && previous !== endpoint.id) {
      void dockerDisconnect(previous).catch(() => undefined);
    }
    const events = new Channel<DockerConnectEvent>();
    const pending: DockerConnectEvent[] = [];
    const gate = { id: 0 };
    const finish = (next: "ready" | "closed") => {
      if (phaseRef.current === next) return;
      phaseRef.current = next;
      stopConnectWatch();
    };
    const apply = (event: DockerConnectEvent) => {
      if (current !== ticket.current) return;
      if (event.type === "state" && phaseRef.current !== "ready") {
        setPhase("connecting");
        if (event.state === "verifying") setNote(t("zdx.text.docker.verifying"));
        else if (event.state === "authenticating") setNote(t("zdx.text.docker.authenticating"));
        else setNote("");
      }
      if (event.type === "ready") {
        finish("ready");
        setPhase("ready");
        setSummary(event.summary);
        setError("");
        setNote("");
      }
      if (event.type === "closed") {
        finish("closed");
        setPhase("closed");
        setSummary(null);
        if (event.code !== "cancelled") setError(dockerErrorText(t, { code: event.code, params: event.params ?? {} }));
      }
      if (event.type === "hostkey" || event.type === "prompt") {
        prompting.current = true;
        const host = hosts.find((item) => item.id === endpoint.sshHostId);
        setDecision({ sessionId: gate.id, hostName: host?.name || endpoint.name, event });
      }
    };
    events.onmessage = (event) => {
      if (!gate.id) pending.push(event);
      else apply(event);
    };
    let waited = 0;
    connectWatch.current = window.setInterval(() => {
      if (current !== ticket.current || phaseRef.current !== "connecting") {
        stopConnectWatch();
        return;
      }
      if (!prompting.current) waited += 1;
      if (waited >= 45) {
        finish("closed");
        setPhase("closed");
        setError(dockerErrorText(t, { code: "timeout", params: {} }));
        void dockerDisconnect(endpoint.id).catch(() => undefined);
        return;
      }
      void dockerSummary(endpoint.id).then((found) => {
        if (current !== ticket.current || phaseRef.current !== "connecting") return;
        finish("ready");
        setPhase("ready");
        setSummary(found);
        setError("");
        setNote("");
      }).catch(() => undefined);
    }, 1000);
    try {
      gate.id = await dockerConnect(endpoint.id, events);
      if (current !== ticket.current) {
        if (connectedRef.current !== endpoint.id) void dockerDisconnect(endpoint.id).catch(() => undefined);
        return;
      }
      for (const event of pending.splice(0)) apply(event);
    } catch (caught) {
      if (current !== ticket.current) return;
      finish("closed");
      setPhase("closed");
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    }
  }

  connectRef.current = connect;

  function revive(endpoint: DockerEndpoint) {
    if (reviving.current || phaseRef.current === "connecting") return;
    reviving.current = true;
    void connectRef.current(endpoint);
  }

  useEffect(() => {
    if (phase !== "connecting") reviving.current = false;
    if (phase === "ready") holdRenew.current = false;
  }, [phase]);

  useEffect(() => {
    if (phase !== "ready" || connectedId === null) return;
    const endpoint = endpoints.find((item) => item.id === connectedId);
    if (!endpoint) return;
    let stopped = false;
    const timer = window.setInterval(() => {
      if (holdRenew.current) return;
      void dockerRenew(endpoint.id).catch((caught: unknown) => {
        if (stopped) return;
        if (caught instanceof DockerRequestError && (caught.code === "disconnected" || caught.code === "unreachable" || caught.code === "timeout")) {
          revive(endpoint);
        }
      });
    }, 20_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [phase, connectedId, endpoints]);

  function remove(endpoint: DockerEndpoint) {
    Modal.confirm({
      title: t("zdx.text.docker.deleteConfirm", { name: endpoint.name }),
      okText: t("zdx.label.docker.deleteEndpoint"),
      cancelText: t("zdx.label.docker.cancel"),
      okButtonProps: { danger: true },
      onOk: async () => {
        await dockerDeleteEndpoint(endpoint.id);
        if (openId === endpoint.id) setOpenId(null);
        if (connectedId === endpoint.id) {
          ticket.current += 1;
          connectedRef.current = null;
          phaseRef.current = "";
          setConnectedId(null);
          setPhase("");
          setSummary(null);
        }
        await reload();
      },
    });
  }

  if (!isDesktop()) {
    return <Page title={t("zdx.label.docker.title")} description={t("zdx.text.docker.desktopOnly")}><Alert type="info" showIcon message={t("zdx.text.docker.desktopOnly")} /></Page>;
  }
  if (enabled === null) {
    return <Page title={t("zdx.label.docker.title")} description={t("zdx.text.docker.description")}><ToolState loading description={t("zdx.text.app.opening")} /></Page>;
  }
  if (enabled === false) {
    return (
      <Page title={t("zdx.label.docker.title")} description={t("zdx.text.docker.description")}>
        {error && <Alert className="mb-4" type="error" showIcon message={error} />}
        <ToolState
          description={t("zdx.text.docker.disabled")}
          action={<Button type="primary" onClick={() => confirmToolChange(t, dockerToggle, true, async () => { setEnabled((await dockerSetEnabled(true)).enabled); })}>{t("zdx.label.docker.enable")}</Button>}
        />
      </Page>
    );
  }

  const opened = endpoints.find((item) => item.id === openId) ?? null;
  const live = connected && connected.id === openId ? connected : null;

  return (
    <Page fill padded={false} title={t("zdx.label.docker.title")}>
    <div className="flex h-full min-h-0 w-full flex-1 flex-col px-5 pb-4 pt-4">
      <div className="flex min-h-0 w-full flex-1 flex-col">
        {openId === null ? (
          <EndpointList
            endpoints={endpoints}
            onConnect={enter}
            onCreate={() => { setEditing(null); setFormOpen(true); }}
            onEdit={(endpoint) => { setEditing(endpoint); setFormOpen(true); }}
            onDelete={remove}
            onImport={() => setImportOpen(true)}
            onSettings={() => setSettingsOpen(true)}
          />
        ) : (
          <section className="flex min-h-0 min-w-0 flex-1 flex-col">
            {!(live && phase === "ready" && summary) && (
              <div className="flex shrink-0 items-center gap-2">
                <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => setOpenId(null)}>{t("zdx.label.docker.backToEndpoints")}</Button>
                {opened && <span className="min-w-0 truncate text-sm font-medium">{opened.name}</span>}
              </div>
            )}
            <div className="flex min-h-0 flex-1 flex-col overflow-auto">
              {!live && phase !== "closed" && (
                <div className="flex flex-1 flex-col items-center justify-center gap-3">
                  <Spin />
                  <span>{note || t("zdx.text.docker.connecting")}</span>
                </div>
              )}
              {live && phase === "connecting" && (
                <div className="flex flex-1 flex-col items-center justify-center gap-3">
                  <Spin />
                  <span>{note || t("zdx.text.docker.connecting")}</span>
                </div>
              )}
              {live && phase === "closed" && (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
                  {note && <Alert className="max-w-md" type="success" showIcon message={note} />}
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <Typography.Text type="secondary">{error || t("zdx.text.docker.unreachableTitle")}</Typography.Text>
                    {live.kind === "ssh" && !sshEnabled ? (
                      <Button onClick={() => navigate("/ssh")}>{t("zdx.label.docker.openSsh")}</Button>
                    ) : (
                      <Button onClick={() => void connect(live)}>{t("zdx.label.docker.connect")}</Button>
                    )}
                  </div>
                </div>
              )}
              {live && phase === "ready" && summary && (
                <ResourcePanel
                  endpointId={live.id}
                  summary={summary}
                  host={containerHost(live, hosts)}
                  endpointName={opened?.name}
                  imageUpdates={imageUpdates}
                  note={note}
                  onNoteClear={() => setNote("")}
                  onMirrorsSaved={() => setNote(t("zdx.text.docker.mirrorsSaved"))}
                  onRenewHold={(held) => { holdRenew.current = held; }}
                  onLost={() => revive(live)}
                  onBack={() => setOpenId(null)}
                />
              )}
            </div>
          </section>
        )}
      </div>
      <EndpointForm
        open={formOpen}
        endpoint={editing}
        sshHosts={hosts}
        sshEnabled={sshEnabled}
        onClose={() => setFormOpen(false)}
        onSaved={() => { setFormOpen(false); void reload(); }}
        onHostsChanged={() => { void reload(); }}
      />
      <ImportContexts open={importOpen} onClose={() => setImportOpen(false)} onImported={() => { setImportOpen(false); void reload(); }} />
      <Drawer title={t("zdx.label.system.docker")} open={settingsOpen} onClose={() => setSettingsOpen(false)} width={480} destroyOnHidden>
        <Flex vertical gap={24}>
          <SettingGroup>
            <SettingRow label={t("zdx.label.system.dockerFeature")} description={t("zdx.text.system.toolOn")}>
              <Switch aria-label={t("zdx.label.system.dockerFeature")} checked onChange={(value) => {
                if (!value) confirmToolChange(t, dockerToggle, false, async () => { setEnabled((await dockerSetEnabled(false)).enabled); });
              }} />
            </SettingRow>
          </SettingGroup>
          <DockerSettingsPage onImageUpdates={setImageUpdates} />
        </Flex>
      </Drawer>
      <ConnectPrompt
        decision={decision}
        onDone={() => { prompting.current = false; setDecision(null); }}
        onHostKey={dockerHostKeyDecide}
        onAnswer={dockerAnswer}
      />
    </div>
    </Page>
  );
}

function containerHost(endpoint: DockerEndpoint, hosts: DockerHost[]): string {
  if (endpoint.kind === "ssh") return hosts.find((item) => item.id === endpoint.sshHostId)?.host ?? "";
  return "127.0.0.1";
}
