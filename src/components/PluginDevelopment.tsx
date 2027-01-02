import { listen } from "@tauri-apps/api/event";
import { development, type DevelopmentRow } from "@/api/pluginDevelopment";

export default function PluginDevelopment() {
  const { t, i18n } = useTranslation();
  const [rows, setRows] = useState<DevelopmentRow[]>([]);
  const [failed, setFailed] = useState(false);
  const [logs, setLogs] = useState<DevelopmentRow>();
  useEffect(() => {
    let active = true;
    let ticket = 0;
    const refresh = async () => {
      const request = ++ticket;
      try {
        const items = await development<DevelopmentRow[]>("list");
        if (active && request === ticket) {
          setRows(items);
          setFailed(false);
        }
      } catch { if (active) setFailed(true); }
    };
    const stop = listen("plugin://development", refresh);
    void stop.then(refresh);
    return () => { active = false; void stop.then(fn => fn()); };
  }, []);
  const run = (action: string, id: string) => {
    setFailed(false);
    void development(action, id).catch(() => setFailed(true));
  };
  const time = new Intl.DateTimeFormat(i18n.language, { timeStyle: "medium" });
  const count = rows.filter(row => row.state === "failed").length;
  return <>
    <Collapse items={[{
      key: "workspace",
      label: <Flex align="center" gap={8}>
        <Typography.Text strong>{t("zdx.label.development.title", { total: rows.length })}</Typography.Text>
        {count > 0 && <Tag color="error">{t("zdx.text.development.errors", { total: count })}</Tag>}
      </Flex>,
      children: <Flex vertical gap={14}>
        {failed && <Alert type="error" message={t("zdx.text.development.failed")} />}
        {!rows.length && <Typography.Text type="secondary">{t("zdx.text.development.empty")}</Typography.Text>}
        {rows.map(row => {
          const busy = row.state === "building" || row.state === "checking";
          const error = row.state === "failed";
          return <div key={row.id} className="flex flex-col gap-1">
            <Flex align="center" gap={6} wrap>
              <Typography.Text strong>{row.id}</Typography.Text>
              {row.version && <Typography.Text type="secondary">{row.version}</Typography.Text>}
              <Tag color={busy ? "processing" : error ? "error" : "success"}>
                {t(`zdx.text.development.${error && row.version ? "retained" : row.state}`)}
              </Tag>
              {!busy && <Typography.Text type="secondary">{t("zdx.text.development.duration", { ms: row.duration })}</Typography.Text>}
              {row.loaded && <Typography.Text type="secondary">{t("zdx.text.development.loaded", { time: time.format(row.loaded) })}</Typography.Text>}
            </Flex>
            <Flex align="center" gap={6} wrap>
              <Switch size="small" checked={!row.paused} aria-label={t("zdx.label.development.auto", { id: row.id })}
                onChange={value => run(value ? "resume" : "pause", row.id)} />
              <Typography.Text>{t("zdx.label.development.watch")}</Typography.Text>
              <Button size="small" disabled={busy} onClick={() => run("rebuild", row.id)}>{t("zdx.label.development.rebuild")}</Button>
              <Button size="small" disabled={row.state !== "ready"} onClick={() => run("reload", row.id)}>{t("zdx.label.development.reload")}</Button>
              <Button size="small" type="text" onClick={() => run("open", row.id)}>{t("zdx.label.development.open")}</Button>
              <Button size="small" type="text" disabled={!row.log && !row.error} onClick={() => setLogs(row)}>{t("zdx.label.development.log")}</Button>
            </Flex>
          </div>;
        })}
      </Flex>,
    }]} />
    <Modal title={t("zdx.label.development.details", { id: logs?.id })} open={Boolean(logs)} footer={null} width={760} onCancel={() => setLogs(undefined)}>
      <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-all">{[logs?.error, logs?.log].filter(Boolean).join("\n")}</pre>
    </Modal>
  </>;
}
