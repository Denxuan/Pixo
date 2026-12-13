import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import ValueRow from "@plugins/devtools/ui/components/ValueRow";
import { mono } from "@plugins/devtools/ui/mono";
import { DEFAULT_TIMEZONE, TIMEZONES, convertTimestamps, describeNow, timezoneLabel } from "@plugins/devtools/ui/timestamp";

export default function TimestampTool() {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [zone, setZone] = useState(DEFAULT_TIMEZONE);
  const [source, setSource] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const options = useMemo(() => TIMEZONES.map((item) => ({ value: item, label: timezoneLabel(item) })), []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const current = describeNow(now, zone);
  const converted = useMemo(() => convertTimestamps(source, zone), [source, zone]);

  return (
    <div className="flex flex-col gap-4 pb-4">
      <Panel>
        <div className="flex flex-col gap-4">
          {current.ok && (
            <div className="grid gap-4 md:grid-cols-3">
              <ValueRow label={t("zdx.label.devtools.timestamp.now")} value={current.text} />
              <ValueRow label={t("zdx.label.devtools.timestamp.seconds")} value={current.seconds} />
              <ValueRow label={t("zdx.label.devtools.timestamp.milliseconds")} value={current.milliseconds} />
            </div>
          )}
          <Field label={t("zdx.label.devtools.timestamp.timezone")}>
            <Select
              className="max-w-md"
              showSearch
              optionFilterProp="label"
              value={zone}
              options={options}
              aria-label={t("zdx.label.devtools.timestamp.timezone")}
              onChange={(value) => {
                if (typeof value === "string") setZone(value);
              }}
            />
          </Field>
        </div>
      </Panel>
      <Panel>
        <div className="flex flex-col gap-3">
          <Field label={t("zdx.label.devtools.timestamp.input")}>
            <Input.TextArea
              value={source}
              rows={6}
              spellCheck={false}
              style={mono}
              placeholder={t("zdx.placeholder.devtools.timestamp.input")}
              onChange={(event) => setSource(event.target.value)}
            />
          </Field>
          <Typography.Text type="secondary">{t("zdx.text.devtools.timestamp.hint")}</Typography.Text>
          {converted.truncated && <Alert type="info" showIcon message={t("zdx.text.devtools.timestamp.truncated")} />}
          {converted.rows.length > 0 && (
            <div className="flex flex-col gap-2">
              {converted.rows.map((row, index) => (
                <div key={`${row.input}-${index}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-solid px-3 py-2" style={{ borderColor: token.colorBorderSecondary }}>
                  {row.ok ? (
                    <>
                      <div className="min-w-0">
                        <div className="truncate" style={mono}>{row.input}</div>
                        <div className="mt-1" style={{ color: token.colorText }}>{row.text}</div>
                        <div style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>
                          {t("zdx.label.devtools.timestamp.seconds")} {row.seconds}
                          {" · "}
                          {t("zdx.label.devtools.timestamp.milliseconds")} {row.milliseconds}
                        </div>
                      </div>
                      <CopyButton text={`${row.text}\n${row.seconds}\n${row.milliseconds}`} />
                    </>
                  ) : (
                    <>
                      <span className="min-w-0 truncate" style={mono}>{row.input}</span>
                      <Tag>{t("zdx.text.devtools.timestamp.invalid")}</Tag>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
