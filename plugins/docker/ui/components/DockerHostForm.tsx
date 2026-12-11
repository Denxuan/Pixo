import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DockerRequestError, dockerDeleteHost, dockerPickFile, dockerSaveHost } from "@plugins/docker/ui/api";
import type { DockerHost, DockerHostAuth, DockerHostDraft } from "@plugins/docker/ui/types";
import { dockerErrorText } from "@plugins/docker/ui/message";

function isAuth(value: string): value is DockerHostAuth {
  return value === "password" || value === "key" || value === "agent";
}

export default function DockerHostForm({
  open,
  host,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  host: DockerHost | null;
  onClose: () => void;
  onSaved: (host: DockerHost) => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [port, setPort] = useState("22");
  const [username, setUsername] = useState("");
  const [auth, setAuth] = useState<DockerHostAuth>("password");
  const [keyPath, setKeyPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setName(host?.name ?? "");
    setAddress(host?.host ?? "");
    setPort(String(host?.port ?? 22));
    setUsername(host?.username ?? "");
    setAuth(host?.auth ?? "password");
    setKeyPath(host?.keyPath ?? "");
  }, [host, open]);

  async function save() {
    const required = t("zdx.text.docker.hostRequired");
    const portNumber = Number(port);
    if (!name.trim() || !address.trim() || !username.trim() || !Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
      setError(required);
      return;
    }
    if (auth === "key" && !keyPath.trim()) {
      setError(required);
      return;
    }
    const draft: DockerHostDraft = {
      id: host?.id,
      name,
      groupName: host?.groupName,
      host: address,
      port: portNumber,
      username,
      auth,
      keyPath,
      remember: host?.remember ?? false,
      startDir: host?.startDir,
      term: host?.term,
      jumps: host?.jumps ?? [],
      agentForward: host?.agentForward ?? false,
    };
    setBusy(true);
    setError("");
    try {
      onSaved(await dockerSaveHost(draft));
    } catch (caught) {
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!host) return;
    setBusy(true);
    setError("");
    try {
      await dockerDeleteHost(host.id);
      onDeleted();
    } catch (caught) {
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  async function chooseKey() {
    try {
      const path = await dockerPickFile(t("zdx.label.docker.chooseKey"));
      if (path) setKeyPath(path);
    } catch (caught) {
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title={t(host ? "zdx.label.docker.editHost" : "zdx.label.docker.newHost")}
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
          <Input aria-label={t("zdx.label.docker.name")} placeholder={t("zdx.placeholder.docker.hostName")} value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span>{t("zdx.label.docker.address")}</span>
          <Input aria-label={t("zdx.label.docker.address")} placeholder={t("zdx.placeholder.docker.address")} value={address} onChange={(event) => setAddress(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span>{t("zdx.label.docker.port")}</span>
          <Input aria-label={t("zdx.label.docker.port")} type="number" min={1} max={65535} value={port} onChange={(event) => setPort(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span>{t("zdx.label.docker.username")}</span>
          <Input aria-label={t("zdx.label.docker.username")} placeholder={t("zdx.placeholder.docker.username")} value={username} onChange={(event) => setUsername(event.target.value)} />
        </label>
        <div className="flex flex-col gap-1.5 text-sm">
          <span>{t("zdx.label.docker.auth")}</span>
          <div className="inline-flex w-fit rounded-md border border-input p-0.5" role="radiogroup" aria-label={t("zdx.label.docker.auth")}>
            {(["password", "key", "agent"] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={auth === value}
                className={auth === value ? "h-7 rounded-sm bg-primary px-2.5 text-xs font-medium text-primary-foreground" : "h-7 rounded-sm px-2.5 text-xs text-muted-foreground hover:text-foreground"}
                onClick={() => { if (isAuth(value)) setAuth(value); }}
              >
                {t(value === "password" ? "zdx.label.docker.authPassword" : value === "key" ? "zdx.label.docker.authKey" : "zdx.label.docker.authAgent")}
              </button>
            ))}
          </div>
        </div>
        {auth === "key" && (
          <div className="flex flex-col gap-1.5 text-sm">
            <span>{t("zdx.label.docker.keyPath")}</span>
            <div className="flex gap-2">
              <Input aria-label={t("zdx.label.docker.keyPath")} placeholder={t("zdx.placeholder.docker.keyPath")} value={keyPath} onChange={(event) => setKeyPath(event.target.value)} />
              <Button type="button" variant="outline" onClick={() => void chooseKey()}>{t("zdx.label.docker.chooseKey")}</Button>
            </div>
          </div>
        )}
        {error && <Alert tone="error">{error}</Alert>}
        {host && (
          <Button variant="outline" className="text-destructive" disabled={busy} onClick={() => void remove()}>{t("zdx.label.docker.deleteHost")}</Button>
        )}
      </div>
    </Dialog>
  );
}
