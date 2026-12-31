import { configure, interval, intervals, lastResult } from "@plugins/sdk/ui/schedule";
import type { Caller, Release } from "@plugins/sdk/ui/model";
import type { Run } from "@plugins/sdk/ui/workflows";
type Config = { revision: string; entries: Record<string, string | null>; path: string };
const sources: Record<string, string> = {
  go: "Go",
  nodejs: "Node.js",
  gradle: "Gradle",
  mavenArchive: "Maven",
  mvnd: "Maven Daemon",
  github: "GitHub",
};
export default function Preferences({
  call,
  busy,
  run,
  restore,
}: {
  call: Caller;
  busy: boolean;
  run: Run;
  restore: (rows: Release[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const label = (k: string) => t("zdx.label.sdk." + k);
  const text = (k: string) => t("zdx.text.sdk." + k);
  const { token } = antdTheme.useToken();
  const [config, set] = useState<Config>();
  const [key, choose] = useState("nodejs");
  const [url, change] = useState("");
  const [confirm, ask] = useState(false);
  const [exported, show] = useState("");
  const [hours, schedule] = useState(interval);
  const [last, update] = useState(lastResult);
  useEffect(() => {
    const read = () => update(lastResult());
    window.addEventListener("pixo-sdk-result", read);
    return () => window.removeEventListener("pixo-sdk-result", read);
  }, []);
  const style = { border: "1px solid " + token.colorBorderSecondary };
  return (
    <>
      <section className="flex flex-col gap-3 rounded-xl p-4" style={style}>
        <strong>{label("schedule")}</strong>
        <Typography.Text type="secondary">{text("schedule")}</Typography.Text>
        <Flex gap={8} wrap>
          {intervals.map((value) => (
            <Button
              key={value}
              disabled={busy}
              type={hours === value ? "primary" : "default"}
              aria-pressed={hours === value}
              onClick={() =>
                void run("schedule", async () => {
                  if (value && typeof Notification !== "undefined" && Notification.permission === "default")
                    await Notification.requestPermission();
                  if (value === hours) return;
                  configure(value);
                  schedule(value);
                  update(lastResult());
                })
              }
            >
              {value === 168
                ? label("weekly")
                : value === 24
                  ? label("daily")
                  : value
                    ? t("zdx.label.sdk.every", { hours: value })
                    : label("off")}
            </Button>
          ))}
        </Flex>
        {hours > 0 && last.last > 0 && (
          <Typography.Text type="secondary">
            {new Date(last.last).toLocaleString(i18n.language)} ·{" "}
            {last.result && /^\d+$/.test(last.result)
              ? t("zdx.text.sdk.foundUpdates", { total: Number(last.result) })
              : text(last.result || "checkFailed")}
          </Typography.Text>
        )}
      </section>
      <section className="flex flex-col gap-3 rounded-xl p-4" style={style}>
        <strong>{label("migration")}</strong>
        <Typography.Text type="secondary">{text("migration")}</Typography.Text>
        <Flex wrap gap={8}>
          <Button
            disabled={busy}
            onClick={() =>
              void run("export", async () => {
                show("");
                show((await call<string | null>("sdk.export")) ?? "");
              })
            }
          >
            {label("export")}
          </Button>
          <Button
            disabled={busy}
            onClick={() =>
              void run("import", async () => {
                const data = await call<Release[] | null>("sdk.import");
                if (data) restore(data);
              })
            }
          >
            {label("import")}
          </Button>
        </Flex>
        {exported && (
          <Typography.Text className="break-all select-text" type="success">
            {exported}
          </Typography.Text>
        )}
      </section>
      <section className="flex flex-col gap-3 rounded-xl p-4" style={style}>
        <strong>{label("mirrors")}</strong>
        <Typography.Text type="secondary">{text("mirrors")}</Typography.Text>
        {!config ? (
          <Button
            className="self-start"
            disabled={busy}
            onClick={() =>
              void run("mirrors", async () => {
                const c = await call<Config>("sdk.mirrors");
                set(c);
                change(c.entries[key] ?? "");
              })
            }
          >
            {label("configure")}
          </Button>
        ) : (
          <>
            <code className="break-all">{config.path}</code>
            <Flex gap={8} wrap>
              {Object.entries(sources).map(([name, title]) => (
                <Button
                  key={name}
                  type={name === key ? "primary" : "default"}
                  disabled={busy}
                  onClick={() => {
                    choose(name);
                    change(config.entries[name] ?? "");
                  }}
                >
                  {title}
                </Button>
              ))}
            </Flex>
            {config.entries[key] === null && <Alert type="warning" title={text("hidden")} />}
            <Input
              aria-label={label("mirrorURL")}
              value={url}
              placeholder={t("zdx.placeholder.sdk.mirror")}
              onChange={(e) => change(e.target.value)}
            />
            <Flex wrap gap={8}>
              {key === "nodejs" && (
                <Button disabled={busy} onClick={() => change("https://npmmirror.com/mirrors/node/")}>
                  npmmirror
                </Button>
              )}
              <Button disabled={busy} onClick={() => change("")}>
                {label("official")}
              </Button>
              <Button
                className="ml-auto"
                type="primary"
                disabled={busy || config.entries[key] === url || (!(key in config.entries) && !url)}
                onClick={() => ask(true)}
              >
                {label("saveMirror")}
              </Button>
            </Flex>
            <Modal
              open={confirm}
              title={label("saveMirror")}
              onCancel={() => ask(false)}
              okText={label("confirm")}
              cancelText={label("cancel")}
              onOk={() => {
                ask(false);
                void run("mirror", async () => {
                  const c = await call<Config>("sdk.mirror", {
                    revision: config.revision,
                    key,
                    url: url.trim(),
                    confirm: true,
                  });
                  set(c);
                  change(c.entries[key] ?? "");
                });
              }}
            >
              <p className="break-all">
                {sources[key]} → {url.trim() || label("official")}
              </p>
              {text("trust")}
            </Modal>
          </>
        )}
      </section>
    </>
  );
}
