import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import { CRON_LOOKAHEAD_YEARS, describeCron, type CronField } from "@plugins/devtools/ui/cron";
import { mono } from "@plugins/devtools/ui/mono";
import { DEFAULT_TIMEZONE, TIMEZONES, timezoneLabel } from "@plugins/devtools/ui/timestamp";

const PRESETS = [
  { expression: "*/5 * * * *", key: "zdx.label.devtools.cron.preset.every5" },
  { expression: "0 * * * *", key: "zdx.label.devtools.cron.preset.hourly" },
  { expression: "0 9 * * *", key: "zdx.label.devtools.cron.preset.daily" },
  { expression: "0 9 * * 1-5", key: "zdx.label.devtools.cron.preset.weekdays" },
  { expression: "0 0 1 * *", key: "zdx.label.devtools.cron.preset.monthly" },
  { expression: "0 */10 * * * *", key: "zdx.label.devtools.cron.preset.seconds" },
];

export default function CronTool() {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();
  const [expression, setExpression] = useState("");
  const [zone, setZone] = useState(DEFAULT_TIMEZONE);
  const [now, setNow] = useState(() => Date.now());
  const options = useMemo(() => TIMEZONES.map((item) => ({ value: item, label: timezoneLabel(item) })), []);
  const result = useMemo(() => describeCron(expression, zone, now), [expression, zone, now]);

  function detailFor(field: CronField) {
    if (field.any) return t("zdx.text.devtools.cron.any");
    if (field.id !== "week") {
      if (!/[*]|,|-|\//.test(field.raw) || field.values.length > 16) return null;
      return field.values.join(", ");
    }
    const names = field.values.map((value) => t(`zdx.label.devtools.cron.weekday.${value}`));
    const first = names[0];
    if (!first) return "";
    if (names.length === 1) return first;
    const contiguous = field.values.every((value, index) => index === 0 || value === (field.values[index - 1] ?? value) + 1);
    if (contiguous) return t("zdx.text.devtools.cron.span", { from: first, to: names[names.length - 1] ?? first });
    return names.join(i18n.language.startsWith("zh") ? "、" : ", ");
  }

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="flex flex-col gap-4 pb-4">
      <Panel>
        <div className="flex flex-col gap-4">
          <Field label={t("zdx.label.devtools.cron.expression")}>
            <Input
              value={expression}
              spellCheck={false}
              style={mono}
              placeholder={t("zdx.placeholder.devtools.cron.expression")}
              aria-label={t("zdx.label.devtools.cron.expression")}
              onChange={(event) => setExpression(event.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {PRESETS.map((preset) => (
              <Button
                key={preset.expression}
                size="small"
                type={expression.trim() === preset.expression ? "primary" : "default"}
                onClick={() => setExpression(preset.expression)}
              >
                {t(preset.key)}
              </Button>
            ))}
          </div>
          <Field label={t("zdx.label.devtools.cron.timezone")}>
            <Select
              className="max-w-md"
              showSearch
              optionFilterProp="label"
              value={zone}
              options={options}
              aria-label={t("zdx.label.devtools.cron.timezone")}
              onChange={(value) => {
                if (typeof value === "string") setZone(value);
              }}
            />
          </Field>
          <Typography.Text type="secondary">{t("zdx.text.devtools.cron.hint")}</Typography.Text>
        </div>
      </Panel>
      <Panel>
        {!result.ok && result.code === "empty" && <Typography.Text type="secondary">{t("zdx.text.devtools.cron.empty")}</Typography.Text>}
        {!result.ok && result.code === "invalid" && <Alert type="error" showIcon message={t("zdx.text.devtools.cron.invalid")} />}
        {!result.ok && result.code === "too_long" && <Alert type="warning" showIcon message={t("zdx.text.devtools.cron.tooLong")} />}
        {result.ok && result.reboot && <Alert type="info" showIcon message={t("zdx.text.devtools.cron.reboot")} />}
        {result.ok && !result.reboot && (
          <div className="flex flex-col gap-4">
            {result.alias && (
              <Typography.Text>
                {t("zdx.text.devtools.cron.expanded", { expression: result.expression })}
              </Typography.Text>
            )}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              {result.fields.map((field) => {
                const detail = detailFor(field);
                return (
                  <div key={field.id} className="rounded-xl border border-solid px-3 py-2" style={{ borderColor: token.colorBorderSecondary }}>
                    <div style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{t(`zdx.label.devtools.cron.field.${field.id}`)}</div>
                    <div className="mt-1 truncate" style={mono}>{field.raw}</div>
                    {detail && <div className="mt-1 break-all" style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{detail}</div>}
                  </div>
                );
              })}
            </div>
            {result.either && <Typography.Text type="secondary">{t("zdx.text.devtools.cron.either")}</Typography.Text>}
            {result.runs.length === 0 && <Alert type="info" showIcon message={t("zdx.text.devtools.cron.none", { years: CRON_LOOKAHEAD_YEARS })} />}
            {result.runs.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Typography.Text>{t("zdx.text.devtools.cron.upcoming")}</Typography.Text>
                  <CopyButton label={t("zdx.label.devtools.copyAll")} text={result.runs.map((run) => run.text).join("\n")} />
                </div>
                {result.runs.map((run) => (
                  <div key={run.ms} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-solid px-3 py-2" style={{ borderColor: token.colorBorderSecondary }}>
                    <span style={mono}>{run.text}</span>
                    <CopyButton text={run.text} />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}

