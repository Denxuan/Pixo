import { openUrl } from "@tauri-apps/plugin-opener";
import { browserUrl, call, endpoint, failure, type Row, type Details } from "@plugins/ports/ui/api";

export default function ProcessDetails({ row, close, sent }: {
  row: Row; close: () => void; sent: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [info, setInfo] = useState<Details>();
  const [error, setError] = useState("");
  const [force, setForce] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  useEffect(() => {
    let active = true;
    if (!row.pid) setError("denied");
    else void call<Details>("detail", { row }).then(value => {
      if (active) setInfo(value);
    }).catch(e => { if (active) setError(failure(e)); });
    return () => { active = false; };
  }, [row]);
  async function stop() {
    if (!info || force === null || busy) return;
    setBusy(true);
    try {
      await call("stop", { row, stamp: info.stamp, force });
      sent();
    } catch (e) {
      setError(failure(e));
      setForce(null);
    } finally { setBusy(false); }
  }
  const format = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 });
  const label = (key: string) => t("zdx.label.ports." + key);
  const field = (key: string, value?: string | null, copy = false) => (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2">
      <Typography.Text type="secondary">{label(key)}</Typography.Text>
      <Typography.Text className="break-all" copyable={Boolean(copy && value)}>{value || "—"}</Typography.Text>
    </div>
  );
  return <Drawer open title={label("details")} size={480} onClose={close} closable={!busy} maskClosable={!busy} keyboard={!busy}>
    <Flex vertical gap={16}>
      {field("process", row.name)}
      {field("pid", row.pid ? String(row.pid) : null, true)}
      {field("port", String(row.port), true)}
      {field("address", endpoint(row), true)}
      <Flex gap={8}>
        {[false, true].map(tls => {
          const url = browserUrl(row, tls);
          return url && <Button key={url} onClick={() => void openUrl(url).catch(() => setError("failed"))}>
            {t("zdx.label.ports.open", { protocol: tls ? "HTTPS" : "HTTP" })}
          </Button>;
        })}
      </Flex>
      {error && <Alert type="warning" showIcon message={t("zdx.text.ports." + error)} />}
      {!info && !error && <Spin />}
      {info && <>
        {(!info.command || !info.cwd || info.cpu == null) && <Typography.Text type="secondary">{t("zdx.text.ports.partial")}</Typography.Text>}
        {field("cpu", info.cpu == null ? null : format.format(info.cpu) + "%")}
        {field("memory", info.rss == null ? null : format.format(info.rss / 1024) + " MiB")}
        {field("elapsed", info.elapsed)}
        {field("cwd", info.cwd, true)}
        {show ? field("command", info.command, true) : info.command &&
          <Button onClick={() => setShow(true)}>{label("reveal")}</Button>}
        {info.canStop && error !== "stale" && <Flex gap={8} wrap>
          <Button danger onClick={() => setForce(false)}>{label("stop")}</Button>
          <Button danger type="primary" onClick={() => setForce(true)}>{label("force")}</Button>
        </Flex>}
      </>}
    </Flex>
    <Modal open={force !== null} title={label(force ? "force" : "stop")} okText={label(force ? "force" : "stop")}
      cancelText={label("cancel")} confirmLoading={busy} okButtonProps={{ danger: true }}
      onCancel={() => { if (!busy) setForce(null); }} onOk={() => void stop()}>
      {t(force ? "zdx.text.ports.force" : "zdx.text.ports.stop", { name: row.name, pid: row.pid, port: row.port })}
    </Modal>
  </Drawer>;
}
