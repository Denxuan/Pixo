import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import ValueRow from "@plugins/devtools/ui/components/ValueRow";
import { decodeJwt, type JwtClaim } from "@plugins/devtools/ui/jwt";
import { mono } from "@plugins/devtools/ui/mono";
import { DEFAULT_TIMEZONE, TIMEZONES, timezoneLabel } from "@plugins/devtools/ui/timestamp";

export default function JwtTool() {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [source, setSource] = useState("");
  const [zone, setZone] = useState(DEFAULT_TIMEZONE);
  const [now, setNow] = useState(() => Date.now());
  const options = useMemo(() => TIMEZONES.map((item) => ({ value: item, label: timezoneLabel(item) })), []);
  const result = useMemo(() => decodeJwt(source, zone, now), [source, zone, now]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="flex flex-col gap-4 pb-4">
      <Panel>
        <div className="flex flex-col gap-4">
          <Field label={t("zdx.label.devtools.jwt.token")}>
            <Input.TextArea
              value={source}
              rows={5}
              spellCheck={false}
              style={mono}
              placeholder={t("zdx.placeholder.devtools.jwt.token")}
              aria-label={t("zdx.label.devtools.jwt.token")}
              onChange={(event) => setSource(event.target.value)}
            />
          </Field>
          <Field label={t("zdx.label.devtools.jwt.timezone")}>
            <Select
              className="max-w-md"
              showSearch
              optionFilterProp="label"
              value={zone}
              options={options}
              aria-label={t("zdx.label.devtools.jwt.timezone")}
              onChange={(value) => {
                if (typeof value === "string") setZone(value);
              }}
            />
          </Field>
          <Typography.Text type="secondary">{t("zdx.text.devtools.jwt.hint")}</Typography.Text>
        </div>
      </Panel>
      <Panel>
        {!result.ok && result.code === "empty" && <Typography.Text type="secondary">{t("zdx.text.devtools.jwt.empty")}</Typography.Text>}
        {!result.ok && result.code === "invalid" && <Alert type="error" showIcon message={t("zdx.text.devtools.jwt.invalid")} />}
        {!result.ok && result.code === "too_long" && <Alert type="warning" showIcon message={t("zdx.text.devtools.jwt.tooLong")} />}
        {result.ok && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {result.algorithm && <Tag>{result.algorithm}</Tag>}
              {result.expired === true && <Tag color="error">{t("zdx.text.devtools.jwt.expired")}</Tag>}
              {result.expired === false && <Tag color="success">{t("zdx.text.devtools.jwt.current")}</Tag>}
              {result.pending === true && <Tag color="warning">{t("zdx.text.devtools.jwt.pending")}</Tag>}
            </div>
            {result.times.length > 0 && (
              <div className="flex flex-col gap-3">
                {result.times.map((item) => (
                  <ValueRow key={item.claim} label={t(claimLabel(item.claim))} value={item.text} />
                ))}
              </div>
            )}
            <JsonBlock title={t("zdx.label.devtools.jwt.header")} text={result.header} />
            <JsonBlock title={t("zdx.label.devtools.jwt.payload")} text={result.payload} />
            <div className="rounded-xl border border-solid px-3 py-2" style={{ borderColor: token.colorBorderSecondary }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{t("zdx.label.devtools.jwt.signature")}</span>
                {result.signature && <CopyButton text={result.signature} />}
              </div>
              <div className="mt-1 break-all" style={{ ...mono, color: token.colorText }}>
                {result.signature || t("zdx.text.devtools.jwt.unsigned")}
              </div>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}

function JsonBlock({ title, text }: { title: string; text: string }) {
  const { token } = antdTheme.useToken();
  return (
    <div className="rounded-xl border border-solid px-3 py-2" style={{ borderColor: token.colorBorderSecondary }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{title}</span>
        <CopyButton text={text} />
      </div>
      <pre className="m-0 mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all" style={{ ...mono, color: token.colorText }}>{text}</pre>
    </div>
  );
}

function claimLabel(claim: JwtClaim) {
  if (claim === "exp") return "zdx.label.devtools.jwt.exp";
  if (claim === "nbf") return "zdx.label.devtools.jwt.nbf";
  return "zdx.label.devtools.jwt.iat";
}
