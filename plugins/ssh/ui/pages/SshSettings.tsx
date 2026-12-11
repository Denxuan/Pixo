import { SshRequestError, sshForgetKnownHost, sshKnownHosts, sshSetKeepalive, sshStatus } from "@/api/ssh";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SshStatus, TrustedHost } from "@/types/ssh";
import { isDesktop } from "@/utils/desktop";
import { sshErrorText } from "@/utils/sshMessage";

export default function SshSettingsPage() {
  const { t } = useTranslation();
  const desktop = isDesktop();
  const [status, setStatus] = useState<SshStatus | null>(null);
  const [keepalive, setKeepalive] = useState<number | null>(30);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void sshStatus().then((current) => {
      if (!alive) return;
      setStatus(current);
      setKeepalive(current.keepaliveSecs);
    }).catch((caught: unknown) => {
      if (alive && caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    });
    return () => { alive = false; };
  }, [desktop, t]);

  async function save(seconds: number) {
    setKeepalive(seconds);
    try {
      const next = await sshSetKeepalive(seconds);
      setStatus(next);
      setKeepalive(next.keepaliveSecs);
      setError("");
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {!desktop && <Alert>{t("zdx.text.ssh.desktopOnly")}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}
      <SettingGroup title={t("zdx.label.ssh.behavior")}>
        <SettingRow label={t("zdx.label.ssh.keepalive")} description={t("zdx.text.ssh.keepaliveHint")}>
          <Input
            type="number"
            min={0}
            max={600}
            aria-label={t("zdx.label.ssh.keepalive")}
            className="w-[140px]"
            value={keepalive ?? ""}
            disabled={!desktop || !status}
            onChange={(event) => {
              const value = Number(event.target.value);
              if (Number.isInteger(value) && value >= 0 && value <= 600) void save(value);
            }}
          />
        </SettingRow>
        <SettingRow label={t("zdx.label.ssh.authKey")} description={status?.keyringAvailable ? t("zdx.text.system.keyringOn") : t("zdx.text.system.keyringOff")}>
          <span className="text-sm text-muted-foreground">{status?.agentAvailable ? t("zdx.text.system.agentOn") : t("zdx.text.system.agentOff")}</span>
        </SettingRow>
      </SettingGroup>
      <KnownHosts desktop={desktop} />
    </div>
  );
}

function KnownHosts({ desktop }: { desktop: boolean }) {
  const { t } = useTranslation();
  const [hosts, setHosts] = useState<TrustedHost[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!desktop) return;
    try {
      setHosts(await sshKnownHosts());
      setError("");
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }, [desktop, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function forget(host: TrustedHost) {
    setError("");
    try {
      await sshForgetKnownHost(host.host, host.port);
      await load();
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  return (
    <SettingGroup title={t("zdx.label.ssh.knownHosts")}>
      <p className="px-4 pt-3 text-sm text-muted-foreground">{t("zdx.text.ssh.knownHostsHint")}</p>
      {error && <div className="px-4"><Alert tone="error">{error}</Alert></div>}
      {hosts.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">{t("zdx.text.ssh.knownEmpty")}</p>}
      {hosts.map((item) => (
        <div key={`${item.host}:${item.port}:${item.fingerprint}`} className="flex items-center justify-between gap-3 border-t border-border px-4 py-3">
          <div className="min-w-0">
            <div className="text-sm text-foreground">{t("zdx.text.ssh.knownHost", { host: item.host, port: item.port })}</div>
            <div className="truncate text-xs text-muted-foreground">{t("zdx.text.ssh.knownFingerprint", { algorithm: item.algorithm, fingerprint: item.fingerprint })}</div>
          </div>
          <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void forget(item)}>{t("zdx.label.ssh.forgetHost")}</Button>
        </div>
      ))}
    </SettingGroup>
  );
}
