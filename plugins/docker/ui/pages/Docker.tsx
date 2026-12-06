import { Channel } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import { DockerRequestError, dockerAnswer, dockerConnect, dockerDeleteEndpoint, dockerDisconnect, dockerEndpoints, dockerHostKeyDecide, dockerRenew, dockerSetEnabled, dockerStatus, dockerSummary } from "@plugins/docker/ui/api";
import { SshRequestError, sshHosts, sshStatus } from "@/api/ssh";
import Page from "@/components/Page";
import ToolState from "@/components/ToolState";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import EndpointForm from "@plugins/docker/ui/components/EndpointForm";
import EndpointList from "@plugins/docker/ui/components/EndpointList";
import ImportContexts from "@plugins/docker/ui/components/ImportContexts";
import ResourcePanel from "@plugins/docker/ui/components/ResourcePanel";
import HostSplit from "@/components/ssh/HostSplit";
import DockerSettingsPage from "@plugins/docker/ui/pages/DockerSettings";
import { confirmToolChange } from "@/utils/toolToggle";
import { dockerToggle } from "@plugins/docker/ui/toggle";
import SessionPrompt, { type SshDecision } from "@/components/ssh/SessionPrompt";
import type { DockerConnectEvent, DockerEndpoint, EngineSummary } from "@plugins/docker/ui/types";
import type { SshHost, SshSessionEvent } from "@/types/ssh";
import { isDesktop } from "@/utils/desktop";
import { dockerErrorText } from "@plugins/docker/ui/message";

export default function DockerPage() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [imageUpdates, setImageUpdates] = useState(false);
  const [endpoints, setEndpoints] = useState<DockerEndpoint[]>([]);
  const [hosts, setHosts] = useState<SshHost[]>([]);
  const [sshEnabled, setSshEnabled] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [connectedId, setConnectedId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [phase, setPhase] = useState("");
  const [summary, setSummary] = useState<EngineSummary | null>(null);
  const [error, setError] = useState("");
  const [decision, setDecision] = useState<SshDecision | null>(null);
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
    if (!state?.openSettings) return;
    setSettingsOpen(true);
    navigate("/docker", { replace: true, state: state.hostId ? { hostId: state.hostId } : null });
  }, [location.state, navigate]);
  const selected = endpoints.find((item) => item.id === selectedId) ?? null;
  const connected = endpoints.find((item) => item.id === connectedId) ?? null;
  phaseRef.current = phase;

  const reload = useCallback(async () => {
    const [status, listed, ssh] = await Promise.all([
      dockerStatus(),
      dockerEndpoints(),
      sshStatus()
        .then(async (current) => ({ enabled: current.enabled, hosts: current.enabled ? await sshHosts() : [] }))
        .catch(() => ({ enabled: false, hosts: [] as SshHost[] })),
    ]);
    setEnabled(status.enabled);
    setImageUpdates(status.imageUpdates);
    setEndpoints(listed);
    setSshEnabled(ssh.enabled);
    setHosts(ssh.hosts);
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
    let stop: (() => void) | undefined;
    void listen<boolean>("docker://enabled", (event) => {
      setEnabled(event.payload);
      if (!event.payload) {
        ticket.current += 1;
        setPhase("");
        setSummary(null);
        setSelectedId(null);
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
  }, []);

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
    const endpointId = (location.state as { hostId?: number } | null)?.hostId;
    if (!endpointId) {
      launchedEndpoint.current = null;
      return;
    }
    if (endpoints.length === 0 || launchedEndpoint.current === endpointId) return;
    const endpoint = endpoints.find((item) => item.id === endpointId);
    if (!endpoint) return;
    launchedEndpoint.current = endpointId;
    void connect(endpoint);
    navigate("/docker", { replace: true, state: null });
  }, [enabled, endpoints, location.state, navigate]);

  function select(endpoint: DockerEndpoint) {
    setSelectedId(endpoint.id);
  }

  function stopConnectWatch() {
    if (connectWatch.current !== null) {
      window.clearInterval(connectWatch.current);
      connectWatch.current = null;
    }
  }

  async function connect(endpoint: DockerEndpoint) {
    if (connectedRef.current === endpoint.id && (phaseRef.current === "connecting" || phaseRef.current === "ready")) {
      setSelectedId(endpoint.id);
      return;
    }
    stopConnectWatch();
    const current = ++ticket.current;
    const previous = connectedRef.current;
    connectedRef.current = endpoint.id;
    phaseRef.current = "connecting";
    prompting.current = false;
    setSelectedId(endpoint.id);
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
        setDecision({ sessionId: gate.id, hostName: host?.name || endpoint.name, event: event as Extract<SshSessionEvent, { type: "hostkey" | "prompt" }> });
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
        if (selectedId === endpoint.id) setSelectedId(null);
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

  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col">
      <div className="flex min-h-0 flex-1">
      <HostSplit
        storageKey="pixo-docker-endpoint-pane"
        labelKey="zdx.label.docker.resizeEndpoints"
        start={(
          <EndpointList
            endpoints={endpoints}
            selectedId={selectedId}
            connectedId={connectedId}
            sshEnabled={sshEnabled}
            phase={phase}
            onSelect={select}
            onConnect={(endpoint) => void connect(endpoint)}
            onCreate={() => { setEditing(null); setFormOpen(true); }}
            onEdit={(endpoint) => { setEditing(endpoint); setFormOpen(true); }}
            onDelete={remove}
            onImport={() => setImportOpen(true)}
            onSettings={() => setSettingsOpen(true)}
          />
        )}
        end={(
      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
        {!connected && (
          <div className="flex flex-1 items-center justify-center">
            <div className="flex flex-wrap items-center justify-center gap-3 px-6">
              <Typography.Text type="secondary">{selected ? t("zdx.text.docker.connectSelected", { name: selected.name }) : t("zdx.text.docker.selectEndpoint")}</Typography.Text>
              {selected && <Button type="primary" onClick={() => void connect(selected)}>{t("zdx.label.docker.connect")}</Button>}
            </div>
          </div>
        )}
        {connected && phase === "connecting" && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            <Spin />
            <span>{note || t("zdx.text.docker.connecting")}</span>
          </div>
        )}
        {connected && phase === "closed" && (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6">
            {note && <Alert className="max-w-md" type="success" showIcon message={note} />}
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Typography.Text type="secondary">{error || t("zdx.text.docker.unreachableTitle")}</Typography.Text>
              {connected.kind === "ssh" && !sshEnabled ? (
                <Button onClick={() => navigate("/ssh")}>{t("zdx.label.docker.openSsh")}</Button>
              ) : (
                <Button onClick={() => void connect(connected)}>{t("zdx.label.docker.connect")}</Button>
              )}
            </div>
          </div>
        )}
        {connected && phase === "ready" && summary && (
          <ResourcePanel
            endpointId={connected.id}
            summary={summary}
            host={containerHost(connected, hosts)}
            imageUpdates={imageUpdates}
            note={note}
            onNoteClear={() => setNote("")}
            onMirrorsSaved={() => setNote(t("zdx.text.docker.mirrorsSaved"))}
            onRenewHold={(held) => { holdRenew.current = held; }}
            onLost={() => revive(connected)}
          />
        )}
      </section>
        )}
      />
      </div>
      <EndpointForm
        open={formOpen}
        endpoint={editing}
        sshHosts={hosts}
        sshEnabled={sshEnabled}
        onClose={() => setFormOpen(false)}
        onSaved={() => { setFormOpen(false); void reload(); }}
        onHostSaved={(host) => setHosts((rows) => [...rows.filter((item) => item.id !== host.id), host])}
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
      <SessionPrompt
        decision={decision}
        onDone={() => { prompting.current = false; setDecision(null); }}
        onHostKey={async (sessionId, accept) => {
          try {
            await dockerHostKeyDecide(sessionId, accept);
          } catch (caught) {
            if (caught instanceof DockerRequestError) throw new SshRequestError(caught.code, caught.params);
            throw caught;
          }
        }}
        onAnswer={async (sessionId, promptId, secret, remember, cancel) => {
          try {
            await dockerAnswer(sessionId, promptId, secret, remember, cancel);
          } catch (caught) {
            if (caught instanceof DockerRequestError) throw new SshRequestError(caught.code, caught.params);
            throw caught;
          }
        }}
      />
    </div>
  );
}

function containerHost(endpoint: DockerEndpoint, hosts: SshHost[]): string {
  if (endpoint.kind === "ssh") return hosts.find((item) => item.id === endpoint.sshHostId)?.host ?? "";
  return "127.0.0.1";
}
