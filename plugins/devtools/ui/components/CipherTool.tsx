import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import {
  BLOCK_MODES,
  CIPHER_ENCODINGS,
  CIPHERS,
  cipherUsesIv,
  cipherUsesMode,
  decryptCipher,
  encryptCipher,
  isBlockMode,
  isCipherEncoding,
  isCipherName,
  type BlockMode,
  type CipherEncoding,
  type CipherName,
} from "@plugins/devtools/ui/cipher";
import { mono } from "@plugins/devtools/ui/mono";

const NAMES: Record<CipherName, string> = {
  AES: "zdx.label.devtools.cipher.aes",
  DES: "zdx.label.devtools.cipher.des",
  TripleDES: "zdx.label.devtools.cipher.tripleDes",
  Rabbit: "zdx.label.devtools.cipher.rabbit",
  RC4: "zdx.label.devtools.cipher.rc4",
};

export default function CipherTool() {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [source, setSource] = useState("");
  const [key, setKey] = useState("");
  const [iv, setIv] = useState("");
  const [action, setAction] = useState<"encrypt" | "decrypt">("encrypt");
  const [name, setName] = useState<CipherName>("AES");
  const [mode, setMode] = useState<BlockMode>("CBC");
  const [encoding, setEncoding] = useState<CipherEncoding>("Base64");
  const showMode = cipherUsesMode(name);
  const showIv = cipherUsesIv(name, mode);
  const result = useMemo(() => {
    const input = { name, mode, encoding, key, iv: showIv ? iv : "", text: source };
    return action === "encrypt" ? encryptCipher(input) : decryptCipher(input);
  }, [action, name, mode, encoding, key, iv, source, showIv]);

  return (
    <div className="flex max-w-3xl flex-col gap-4 pb-4">
      <Panel>
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("zdx.label.devtools.cipher.action")}>
              <Segmented
                value={action}
                aria-label={t("zdx.label.devtools.cipher.action")}
                options={[
                  { label: t("zdx.label.devtools.cipher.encrypt"), value: "encrypt" },
                  { label: t("zdx.label.devtools.cipher.decrypt"), value: "decrypt" },
                ]}
                onChange={(value) => {
                  if (value === "encrypt" || value === "decrypt") setAction(value);
                }}
              />
            </Field>
            <Field label={t("zdx.label.devtools.cipher.algorithm")}>
              <Select
                className="max-w-xs"
                value={name}
                aria-label={t("zdx.label.devtools.cipher.algorithm")}
                options={CIPHERS.map((item) => ({ value: item, label: t(NAMES[item]) }))}
                onChange={(value) => {
                  if (typeof value === "string" && isCipherName(value)) setName(value);
                }}
              />
            </Field>
          </div>
          {showMode && (
            <Field label={t("zdx.label.devtools.cipher.mode")}>
              <Segmented
                value={mode}
                aria-label={t("zdx.label.devtools.cipher.mode")}
                options={BLOCK_MODES.map((item) => ({ label: item, value: item }))}
                onChange={(value) => {
                  if (typeof value === "string" && isBlockMode(value)) setMode(value);
                }}
              />
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("zdx.label.devtools.cipher.key")}>
              <Input.Password
                value={key}
                autoComplete="off"
                style={mono}
                placeholder={t("zdx.placeholder.devtools.cipher.key")}
                aria-label={t("zdx.label.devtools.cipher.key")}
                onChange={(event) => setKey(event.target.value)}
              />
            </Field>
            <Field label={t("zdx.label.devtools.cipher.encoding")}>
              <Segmented
                value={encoding}
                aria-label={t("zdx.label.devtools.cipher.encoding")}
                options={CIPHER_ENCODINGS.map((item) => ({ label: t(item === "Base64" ? "zdx.label.devtools.cipher.base64" : "zdx.label.devtools.cipher.hex"), value: item }))}
                onChange={(value) => {
                  if (typeof value === "string" && isCipherEncoding(value)) setEncoding(value);
                }}
              />
            </Field>
          </div>
          {showIv && (
            <Field label={t("zdx.label.devtools.cipher.iv")}>
              <Input
                value={iv}
                style={mono}
                placeholder={t("zdx.placeholder.devtools.cipher.iv")}
                aria-label={t("zdx.label.devtools.cipher.iv")}
                onChange={(event) => setIv(event.target.value)}
              />
            </Field>
          )}
          <Field label={t("zdx.label.devtools.cipher.input")}>
            <Input.TextArea
              value={source}
              rows={6}
              spellCheck={false}
              style={mono}
              placeholder={t(action === "encrypt" ? "zdx.placeholder.devtools.cipher.encrypt" : "zdx.placeholder.devtools.cipher.decrypt")}
              aria-label={t("zdx.label.devtools.cipher.input")}
              onChange={(event) => setSource(event.target.value)}
            />
          </Field>
          <Typography.Text type="secondary">{t("zdx.text.devtools.cipher.hint")}</Typography.Text>
        </div>
      </Panel>
      <Panel>
        {!result.ok && result.code === "need_key" && <Typography.Text type="secondary">{t("zdx.text.devtools.cipher.needKey")}</Typography.Text>}
        {!result.ok && result.code === "empty" && (
          <Typography.Text type="secondary">
            {t(action === "encrypt" ? "zdx.text.devtools.cipher.emptyEncrypt" : "zdx.text.devtools.cipher.emptyDecrypt")}
          </Typography.Text>
        )}
        {!result.ok && result.code === "bad_key" && <Alert type="warning" showIcon message={t("zdx.text.devtools.cipher.badKey")} />}
        {!result.ok && result.code === "bad_iv" && <Alert type="warning" showIcon message={t("zdx.text.devtools.cipher.badIv")} />}
        {!result.ok && result.code === "failed" && <Alert type="error" showIcon message={t("zdx.text.devtools.cipher.failed")} />}
        {!result.ok && result.code === "too_long" && <Alert type="warning" showIcon message={t("zdx.text.devtools.cipher.tooLong")} />}
        {result.ok && (
          <div className="rounded-xl border border-solid px-3 py-2" style={{ borderColor: token.colorBorderSecondary }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{t("zdx.label.devtools.cipher.output")}</span>
              <CopyButton text={result.text} />
            </div>
            <pre className="m-0 mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all" style={{ ...mono, color: token.colorText }}>{result.text}</pre>
          </div>
        )}
      </Panel>
    </div>
  );
}
