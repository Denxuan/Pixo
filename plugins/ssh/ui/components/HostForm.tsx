import { KeyRound } from "lucide-react";

import { SshRequestError, sshForgetKey, sshPickKey, sshSaveHost } from "@/api/ssh";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import type { SshAuth, SshHost, SshHostDraft } from "@/types/ssh";
import { isSshAuth } from "@/types/ssh";
import { sshErrorText } from "@/utils/sshMessage";

const empty = {
  name: "",
  groupName: "",
  host: "",
  port: "22",
  username: "",
  auth: "password" as SshAuth,
  keyPath: "",
  remember: false,
  startDir: "",
  term: "xterm-256color",
  jumps: [] as number[],
  agentForward: false,
};

export default function HostForm({
  host,
  hosts,
  open,
  keyringAvailable,
  agentAvailable,
  onClose,
  onSaved,
}: {
  host: SshHost | null;
  hosts: SshHost[];
  open: boolean;
  keyringAvailable: boolean;
  agentAvailable: boolean;
  onClose: () => void;
  onSaved: (host: SshHost) => void;
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setInvalid("");
    setValues({
      name: host?.name ?? "",
      groupName: host?.groupName ?? "",
      host: host?.host ?? "",
      port: String(host?.port ?? 22),
      username: host?.username ?? "",
      auth: host?.auth ?? "password",
      keyPath: host?.keyPath ?? "",
      remember: host?.remember ?? false,
      startDir: host?.startDir ?? "",
      term: host?.term ?? "xterm-256color",
      jumps: host?.jumps ?? [],
      agentForward: host?.agentForward ?? false,
    });
  }, [host, open]);

  function patch(next: Partial<typeof empty>) {
    setValues((current) => ({ ...current, ...next }));
  }

  async function chooseKey() {
    try {
      const path = await sshPickKey(t("zdx.label.ssh.chooseKey"));
      if (path) patch({ keyPath: path });
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  async function forget() {
    if (!host) return;
    setBusy(true);
    setError("");
    try {
      await sshForgetKey(host.id);
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    const port = Number(values.port);
    const required = t("zdx.text.ssh.required");
    if (!values.name.trim() || !values.host.trim() || !values.username.trim() || !Number.isInteger(port) || port < 1 || port > 65535) {
      setInvalid(required);
      return;
    }
    if (values.auth === "key" && !values.keyPath.trim()) {
      setInvalid(required);
      return;
    }
    if (!isSshAuth(values.auth)) return;
    setInvalid("");
    const draft: SshHostDraft = {
      id: host?.id,
      name: values.name,
      groupName: values.groupName,
      host: values.host,
      port,
      username: values.username,
      auth: values.auth,
      keyPath: values.keyPath,
      remember: keyringAvailable ? values.remember : Boolean(host?.remember),
      startDir: values.startDir,
      term: values.term,
      jumps: values.jumps,
      agentForward: values.agentForward,
    };
    setBusy(true);
    setError("");
    try {
      const saved = await sshSaveHost(draft);
      onSaved(saved);
      onClose();
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  const jumpChoices = hosts.filter((item) => item.id !== host?.id);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title={host ? t("zdx.label.ssh.editHost") : t("zdx.label.ssh.newHost")}
      footer={(
        <>
          <Button variant="outline" onClick={onClose}>{t("zdx.label.ssh.cancel")}</Button>
          <Button loading={busy} onClick={() => void submit()}>{t("zdx.label.ssh.save")}</Button>
        </>
      )}
    >
      <div className="flex max-h-[60vh] flex-col gap-3 overflow-auto pr-1">
        {error && <Alert tone="error">{error}</Alert>}
        {invalid && <Alert tone="error">{invalid}</Alert>}
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-foreground">{t("zdx.label.ssh.name")}</span>
          <Input aria-label={t("zdx.label.ssh.name")} placeholder={t("zdx.placeholder.ssh.name")} value={values.name} onChange={(event) => patch({ name: event.target.value })} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-foreground">{t("zdx.label.ssh.group")}</span>
          <Input aria-label={t("zdx.label.ssh.group")} placeholder={t("zdx.placeholder.ssh.group")} value={values.groupName} onChange={(event) => patch({ groupName: event.target.value })} />
        </label>
        <div className="flex gap-3">
          <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm">
            <span className="text-foreground">{t("zdx.label.ssh.host")}</span>
            <Input aria-label={t("zdx.label.ssh.host")} placeholder={t("zdx.placeholder.ssh.host")} value={values.host} onChange={(event) => patch({ host: event.target.value })} />
          </label>
          <label className="flex w-28 flex-col gap-1.5 text-sm">
            <span className="text-foreground">{t("zdx.label.ssh.port")}</span>
            <Input aria-label={t("zdx.label.ssh.port")} type="number" min={1} max={65535} value={values.port} onChange={(event) => patch({ port: event.target.value })} />
          </label>
        </div>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-foreground">{t("zdx.label.ssh.username")}</span>
          <Input aria-label={t("zdx.label.ssh.username")} placeholder={t("zdx.placeholder.ssh.username")} value={values.username} onChange={(event) => patch({ username: event.target.value })} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-foreground">{t("zdx.label.ssh.auth")}</span>
          <Select
            label={t("zdx.label.ssh.auth")}
            value={values.auth}
            onValueChange={(value) => { if (isSshAuth(value)) patch({ auth: value }); }}
            options={[
              { value: "password", label: t("zdx.label.ssh.authPassword") },
              { value: "key", label: t("zdx.label.ssh.authKey") },
              { value: "agent", label: t("zdx.label.ssh.authAgent") },
            ]}
          />
        </label>
        {values.auth === "key" && (
          <div className="flex flex-col gap-1.5 text-sm">
            <span className="text-foreground">{t("zdx.label.ssh.keyPath")}</span>
            <div className="flex gap-2">
              <Input readOnly aria-label={t("zdx.label.ssh.keyPath")} placeholder={t("zdx.placeholder.ssh.keyPath")} value={values.keyPath} />
              <Button type="button" variant="outline" aria-label={t("zdx.label.ssh.chooseKey")} onClick={() => void chooseKey()}><KeyRound />{t("zdx.label.ssh.chooseKey")}</Button>
            </div>
          </div>
        )}
        {values.auth === "agent" ? (
          <p className="text-sm text-muted-foreground">{t(agentAvailable ? "zdx.text.ssh.agentHint" : "zdx.text.ssh.agentMissing")}</p>
        ) : keyringAvailable ? (
          <div className="flex flex-col gap-1">
            <Checkbox checked={values.remember} label={t(values.auth === "key" ? "zdx.label.ssh.rememberPassphrase" : "zdx.label.ssh.rememberPassword")} onCheckedChange={(checked) => patch({ remember: checked })} />
            <p className="text-xs text-muted-foreground">{t("zdx.text.ssh.rememberHint")}</p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("zdx.text.ssh.keyringUnavailable")}</p>
        )}
        <div className="flex flex-col gap-1">
          <Checkbox checked={values.agentForward} label={t("zdx.label.ssh.agentForward")} onCheckedChange={(checked) => patch({ agentForward: checked })} />
          <p className="text-xs text-muted-foreground">{t("zdx.text.ssh.agentForwardHint")}</p>
        </div>
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="text-foreground">{t("zdx.label.ssh.jumps")}</span>
          <div className="flex max-h-32 flex-col gap-1 overflow-auto rounded-md border border-border p-2">
            {jumpChoices.length === 0 && <span className="text-xs text-muted-foreground">{t("zdx.placeholder.ssh.jumps")}</span>}
            {jumpChoices.map((item) => (
              <Checkbox
                key={item.id}
                checked={values.jumps.includes(item.id)}
                label={`${item.name} (${item.username}@${item.host})`}
                onCheckedChange={(checked) => patch({
                  jumps: checked ? [...values.jumps, item.id] : values.jumps.filter((id) => id !== item.id),
                })}
              />
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t("zdx.text.ssh.jumpsHint")}</p>
        </div>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-foreground">{t("zdx.label.ssh.startDir")}</span>
          <Input aria-label={t("zdx.label.ssh.startDir")} placeholder={t("zdx.placeholder.ssh.startDir")} value={values.startDir} onChange={(event) => patch({ startDir: event.target.value })} />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-foreground">{t("zdx.label.ssh.term")}</span>
          <Input aria-label={t("zdx.label.ssh.term")} placeholder="xterm-256color" value={values.term} onChange={(event) => patch({ term: event.target.value })} />
        </label>
        {host && (
          <Button type="button" variant="outline" onClick={() => void forget()} disabled={busy}>{t("zdx.label.ssh.forgetKey")}</Button>
        )}
      </div>
    </Dialog>
  );
}
