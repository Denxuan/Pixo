import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import ValueRow from "@plugins/devtools/ui/components/ValueRow";
import { HMAC_ALGORITHMS, hmacDigest, isHmacAlgorithm, type HmacAlgorithm } from "@plugins/devtools/ui/hmac";
import { mono } from "@plugins/devtools/ui/mono";

export default function HmacTool() {
  const { t } = useTranslation();
  const [algorithm, setAlgorithm] = useState<HmacAlgorithm>("SHA-256");
  const [key, setKey] = useState("");
  const [message, setMessage] = useState("");
  const [hex, setHex] = useState("");
  const [base64, setBase64] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!key) {
      setHex("");
      setBase64("");
      setFailed(false);
      return;
    }
    let alive = true;
    void hmacDigest(algorithm, key, message).then((next) => {
      if (!alive) return;
      setHex(next.hex);
      setBase64(next.base64);
      setFailed(false);
    }).catch(() => {
      if (!alive) return;
      setHex("");
      setBase64("");
      setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [algorithm, key, message]);

  return (
    <div className="flex max-w-3xl flex-col gap-4 pb-4">
      <Panel>
        <div className="flex flex-col gap-4">
          <Field label={t("zdx.label.devtools.hmac.algorithm")}>
            <Select
              className="max-w-xs"
              value={algorithm}
              aria-label={t("zdx.label.devtools.hmac.algorithm")}
              options={HMAC_ALGORITHMS.map((item) => ({ value: item, label: item }))}
              onChange={(value) => {
                if (typeof value === "string" && isHmacAlgorithm(value)) setAlgorithm(value);
              }}
            />
          </Field>
          <Field label={t("zdx.label.devtools.hmac.key")}>
            <Input.Password
              value={key}
              autoComplete="off"
              style={mono}
              placeholder={t("zdx.placeholder.devtools.hmac.key")}
              onChange={(event) => setKey(event.target.value)}
            />
          </Field>
          <Field label={t("zdx.label.devtools.hmac.message")}>
            <Input.TextArea
              value={message}
              rows={6}
              spellCheck={false}
              style={mono}
              placeholder={t("zdx.placeholder.devtools.hmac.message")}
              onChange={(event) => setMessage(event.target.value)}
            />
          </Field>
          <Typography.Text type="secondary">{t("zdx.text.devtools.hmac.hint")}</Typography.Text>
        </div>
      </Panel>
      <Panel>
        {!key && <Typography.Text type="secondary">{t("zdx.text.devtools.hmac.needKey")}</Typography.Text>}
        {failed && <Alert type="error" showIcon message={t("zdx.text.devtools.hmac.failed")} />}
        {hex && (
          <div className="flex flex-col gap-4">
            <ValueRow label={t("zdx.label.devtools.hmac.hex")} value={hex} />
            <ValueRow label={t("zdx.label.devtools.hmac.base64")} value={base64} />
          </div>
        )}
      </Panel>
    </div>
  );
}
