import type { TFunction } from "i18next";
import { SshRequestError, sshHostForwardDelete, sshHostForwardSave, sshHostForwards } from "@plugins/ssh/ui/api";
import type { SshForwardKind, SshSavedForward } from "@plugins/ssh/ui/types";
import { sshErrorText } from "@plugins/ssh/ui/lib/sshMessage";

export default function HostForwards({ hostId }: { hostId: number }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [forwards, setForwards] = useState<SshSavedForward[]>([]);
  const [kind, setKind] = useState<SshForwardKind>("local");
  const [listenPort, setListenPort] = useState<number | null>(8080);
  const [targetHost, setTargetHost] = useState("127.0.0.1");
  const [targetPort, setTargetPort] = useState<number | null>(80);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setForwards(await sshHostForwards(hostId));
  }, [hostId]);

  useEffect(() => {
    let alive = true;
    void sshHostForwards(hostId).then((rows) => {
      if (alive) setForwards(rows);
    }).catch((caught) => {
      if (alive && caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    });
    return () => {
      alive = false;
    };
  }, [hostId, t]);

  async function add() {
    if (!listenPort || (kind !== "dynamic" && (!targetPort || targetHost.trim().length === 0))) return;
    setError("");
    try {
      await sshHostForwardSave(hostId, kind, listenPort, kind === "dynamic" ? "" : targetHost.trim(), kind === "dynamic" ? 0 : targetPort ?? 0);
      await load();
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  async function remove(id: number) {
    setError("");
    try {
      await sshHostForwardDelete(id);
      await load();
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  return (
    <Flex vertical gap={8}>
      <Typography.Text type="secondary">{t("zdx.text.ssh.savedForwards")}</Typography.Text>
      {error && <Alert type="error" showIcon message={error} />}
      <Segmented
        aria-label={t("zdx.label.ssh.forwards")}
        value={kind}
        onChange={(value) => {
          if (value === "local" || value === "remote" || value === "dynamic") setKind(value);
        }}
        options={[
          { value: "local", label: t("zdx.label.ssh.forwardLocal") },
          { value: "remote", label: t("zdx.label.ssh.forwardRemote") },
          { value: "dynamic", label: t("zdx.label.ssh.forwardDynamic") },
        ]}
      />
      <Flex gap={8}>
        <InputNumber
          aria-label={t(kind === "remote" ? "zdx.label.ssh.remotePort" : "zdx.label.ssh.localPort")}
          min={1}
          max={65535}
          value={listenPort}
          className="w-28"
          onChange={(value) => setListenPort(typeof value === "number" ? value : null)}
        />
        {kind !== "dynamic" && (
          <>
            <Input
              aria-label={t(kind === "remote" ? "zdx.label.ssh.localForwardHost" : "zdx.label.ssh.remoteHost")}
              value={targetHost}
              onChange={(event) => setTargetHost(event.target.value)}
            />
            <InputNumber
              aria-label={t(kind === "remote" ? "zdx.label.ssh.localPort" : "zdx.label.ssh.remotePort")}
              min={1}
              max={65535}
              value={targetPort}
              className="w-28"
              onChange={(value) => setTargetPort(typeof value === "number" ? value : null)}
            />
          </>
        )}
      </Flex>
      <Button htmlType="button" disabled={!listenPort || (kind !== "dynamic" && (!targetPort || targetHost.trim().length === 0))} onClick={() => void add()}>{t("zdx.label.ssh.forwardAdd")}</Button>
      {forwards.length === 0 ? <Typography.Text type="secondary">{t("zdx.text.ssh.forwardEmpty")}</Typography.Text> : (
        <List
          dataSource={forwards}
          rowKey="id"
          renderItem={(item) => (
            <List.Item actions={[<Button key="remove" htmlType="button" type="link" danger onClick={() => void remove(item.id)}>{t("zdx.label.ssh.forwardClose")}</Button>]}>
              <span style={{ color: token.colorText }}>{forwardText(t, item)}</span>
            </List.Item>
          )}
        />
      )}
    </Flex>
  );
}

function forwardText(t: TFunction, item: SshSavedForward) {
  if (item.kind === "dynamic") return t("zdx.text.ssh.forwardDynamicRow", { port: item.listenPort });
  if (item.kind === "remote") return t("zdx.text.ssh.forwardRemoteRow", { listen: item.listenPort, host: item.targetHost, port: item.targetPort });
  return t("zdx.text.ssh.forwardLocalRow", { listen: item.listenPort, host: item.targetHost, port: item.targetPort });
}
