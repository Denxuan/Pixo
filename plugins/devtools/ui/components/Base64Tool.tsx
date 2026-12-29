import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import { convertBase64, type Base64Alphabet, type Base64Mode } from "@plugins/devtools/ui/base64";
import { mono } from "@plugins/devtools/ui/mono";

export default function Base64Tool() {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [source, setSource] = useState("");
  const [mode, setMode] = useState<Base64Mode>("encode");
  const [alphabet, setAlphabet] = useState<Base64Alphabet>("standard");
  const result = useMemo(() => convertBase64(source, mode, alphabet), [source, mode, alphabet]);

  return (
    <div className="grid gap-4 pb-4" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(100%, 360px),1fr))"}}>
      <Panel>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-4">
            <Field label={t("zdx.label.devtools.base64.mode")}>
              <Segmented
                value={mode}
                aria-label={t("zdx.label.devtools.base64.mode")}
                options={[
                  { label: t("zdx.label.devtools.base64.encode"), value: "encode" },
                  { label: t("zdx.label.devtools.base64.decode"), value: "decode" },
                ]}
                onChange={(value) => {
                  if (value === "encode" || value === "decode") setMode(value);
                }}
              />
            </Field>
            <Field label={t("zdx.label.devtools.base64.alphabet")}>
              <Segmented
                value={alphabet}
                aria-label={t("zdx.label.devtools.base64.alphabet")}
                options={[
                  { label: t("zdx.label.devtools.base64.standard"), value: "standard" },
                  { label: t("zdx.label.devtools.base64.url"), value: "url" },
                ]}
                onChange={(value) => {
                  if (value === "standard" || value === "url") setAlphabet(value);
                }}
              />
            </Field>
          </div>
          <Field label={t("zdx.label.devtools.base64.input")}>
            <Input.TextArea
              value={source}
              rows={6}
              spellCheck={false}
              style={mono}
              placeholder={t(mode === "encode" ? "zdx.placeholder.devtools.base64.encode" : "zdx.placeholder.devtools.base64.decode")}
              aria-label={t("zdx.label.devtools.base64.input")}
              onChange={(event) => setSource(event.target.value)}
            />
          </Field>
          <Typography.Text type="secondary">{t("zdx.text.devtools.base64.hint")}</Typography.Text>
        </div>
      </Panel>
      <Panel>
        {!result.ok && result.code === "empty" && (
          <Typography.Text type="secondary">
            {t(mode === "encode" ? "zdx.text.devtools.base64.emptyEncode" : "zdx.text.devtools.base64.emptyDecode")}
          </Typography.Text>
        )}
        {!result.ok && result.code === "invalid" && <Alert type="error" showIcon message={t("zdx.text.devtools.base64.invalid")} />}
        {!result.ok && result.code === "binary" && <Alert type="warning" showIcon message={t("zdx.text.devtools.base64.binary")} />}
        {!result.ok && result.code === "too_long" && <Alert type="warning" showIcon message={t("zdx.text.devtools.base64.tooLong")} />}
        {result.ok && (
          <div className="rounded-xl border border-solid px-3 py-2" style={{ borderColor: token.colorBorderSecondary }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{t("zdx.label.devtools.base64.output")}</span>
              <CopyButton text={result.text} />
            </div>
            <pre className="m-0 mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all" style={{ ...mono, color: token.colorText }}>{result.text}</pre>
          </div>
        )}
      </Panel>
    </div>
  );
}
