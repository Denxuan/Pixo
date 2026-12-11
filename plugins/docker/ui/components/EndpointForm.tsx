import { Plus } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { DockerRequestError, dockerSaveEndpoint, dockerSockets } from "@plugins/docker/ui/api";
import DockerHostForm from "@plugins/docker/ui/components/DockerHostForm";
import type { DockerEndpoint, DockerEndpointDraft, DockerHost, DockerKind, DockerSocket } from "@plugins/docker/ui/types";
import { dockerErrorText } from "@plugins/docker/ui/message";

const REMOTE_SOCKETS = ["/var/run/docker.sock", "/run/podman/podman.sock", "/run/user/1000/podman/podman.sock"];

export default function EndpointForm({
  open,
  endpoint,
  sshHosts,
  sshEnabled,
  onClose,
  onSaved,
  onHostsChanged,
}: {
  open: boolean;
  endpoint: DockerEndpoint | null;
  sshHosts: DockerHost[];
  sshEnabled: boolean;
  onClose: () => void;
  onSaved: () => void;
  onHostsChanged: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<DockerKind>("local");
  const [socketPath, setSocketPath] = useState("");
  const [sshHostId, setSshHostId] = useState("");
  const [remoteSocket, setRemoteSocket] = useState("/var/run/docker.sock");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sockets, setSockets] = useState<DockerSocket[]>([]);
  const [hostOpen, setHostOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<DockerHost | null>(null);

  useEffect(() => {
    if (!open) return;
    setError("");
    setName(endpoint?.name ?? "");
    setKind(endpoint?.kind === "ssh" ? "ssh" : "local");
    setSocketPath(endpoint?.socketPath ?? "");
    setSshHostId(endpoint?.sshHostId == null ? "" : String(endpoint.sshHostId));
    setRemoteSocket(endpoint?.remoteSocket ?? "/var/run/docker.sock");
    void dockerSockets().then(setSockets).catch(() => setSockets([]));
  }, [endpoint, open]);

  async function save() {
    if (kind === "ssh" && !sshHostId) {
      setError(t("zdx.text.docker.chooseSshHost"));
      return;
    }
    const draft: DockerEndpointDraft = {
      id: endpoint?.id,
      name,
      kind,
    };
    if (kind === "local") draft.socketPath = socketPath || undefined;
    if (kind === "ssh") {
      draft.sshHostId = Number(sshHostId);
      draft.remoteSocket = remoteSocket || "/var/run/docker.sock";
    }
    setBusy(true);
    setError("");
    try {
      await dockerSaveEndpoint(draft);
      onSaved();
    } catch (caught) {
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title={t(endpoint ? "zdx.label.docker.editEndpoint" : "zdx.label.docker.newEndpoint")}
      footer={(
        <>
          <Button variant="outline" onClick={onClose}>{t("zdx.label.docker.cancel")}</Button>
          <Button loading={busy} onClick={() => void save()}>{t("zdx.label.docker.save")}</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-sm">
          <span>{t("zdx.label.docker.name")}</span>
          <Input aria-label={t("zdx.label.docker.name")} placeholder={t("zdx.placeholder.docker.name")} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <div className="flex flex-col gap-1.5 text-sm">
          <span>{t("zdx.label.docker.kind")}</span>
          <div className="inline-flex w-fit rounded-md border border-input p-0.5" role="radiogroup" aria-label={t("zdx.label.docker.kind")}>
            {(["local", "ssh"] as const).map((value) => {
              const disabled = value === "ssh" && !sshEnabled && kind !== "ssh";
              const selected = kind === value;
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={disabled}
                  className={selected ? "h-7 rounded-sm bg-primary px-2.5 text-xs font-medium text-primary-foreground disabled:opacity-40" : "h-7 rounded-sm px-2.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"}
                  onClick={() => setKind(value)}
                >
                  {t(value === "local" ? "zdx.label.docker.kindLocal" : "zdx.label.docker.kindSsh")}
                </button>
              );
            })}
          </div>
        </div>
        {kind === "local" && (
          <label className="flex flex-col gap-1.5 text-sm">
            <span>{t("zdx.label.docker.socket")}</span>
            <Input
              aria-label={t("zdx.label.docker.socket")}
              list="docker-local-sockets"
              placeholder={t("zdx.placeholder.docker.socket")}
              value={socketPath}
              onChange={(event) => setSocketPath(event.target.value)}
            />
            <datalist id="docker-local-sockets">
              {sockets.map((item) => <option key={item.path} value={item.path}>{item.hint}</option>)}
            </datalist>
            <p className="text-xs text-muted-foreground">{t("zdx.text.docker.socketHelp")}</p>
          </label>
        )}
        {kind === "ssh" && (
          <>
            {!sshEnabled && <Alert tone="warning">{t("zdx.text.docker.sshOff")}</Alert>}
            {sshHosts.length === 0 && <Alert>{t("zdx.text.docker.sshRequired")}</Alert>}
            <label className="flex flex-col gap-1.5 text-sm">
              <span>{t("zdx.label.docker.sshHost")}</span>
              <Select
                label={t("zdx.label.docker.sshHost")}
                value={sshHostId}
                onValueChange={setSshHostId}
                options={sshHosts.map((item) => ({ value: String(item.id), label: `${item.name} (${item.username}@${item.host})` }))}
              />
            </label>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => { setEditingHost(null); setHostOpen(true); }}><Plus />{t("zdx.label.docker.newHost")}</Button>
              <Button
                type="button"
                variant="outline"
                disabled={!sshHostId}
                onClick={() => {
                  setEditingHost(sshHosts.find((item) => String(item.id) === sshHostId) ?? null);
                  setHostOpen(true);
                }}
              >
                {t("zdx.label.docker.editHost")}
              </Button>
            </div>
            <DockerHostForm
              open={hostOpen}
              host={editingHost}
              onClose={() => setHostOpen(false)}
              onSaved={(saved) => {
                setHostOpen(false);
                setSshHostId(String(saved.id));
                onHostsChanged();
              }}
              onDeleted={() => {
                setHostOpen(false);
                setSshHostId("");
                onHostsChanged();
              }}
            />
            <label className="flex flex-col gap-1.5 text-sm">
              <span>{t("zdx.label.docker.remoteSocket")}</span>
              <Input
                aria-label={t("zdx.label.docker.remoteSocket")}
                list="docker-remote-sockets"
                placeholder={t("zdx.placeholder.docker.remoteSocket")}
                value={remoteSocket}
                onChange={(event) => setRemoteSocket(event.target.value)}
              />
              <datalist id="docker-remote-sockets">
                {REMOTE_SOCKETS.map((value) => <option key={value} value={value} />)}
              </datalist>
              <p className="text-xs text-muted-foreground">{t("zdx.text.docker.remoteSocketHelp")}</p>
            </label>
          </>
        )}
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Dialog>
  );
}
