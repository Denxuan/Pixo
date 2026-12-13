import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import { generateRsaKeyPair, isRsaSize, RSA_SIZES, type RsaSize } from "@plugins/devtools/ui/rsa";
import { mono } from "@plugins/devtools/ui/mono";

type KeyPair = { publicKey: string; privateKey: string };

export default function RsaTool() {
  const { t } = useTranslation();
  const [size, setSize] = useState<RsaSize>(2048);
  const [pair, setPair] = useState<KeyPair | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function generate() {
    if (pending) return;
    setPending(true);
    setFailed(false);
    try {
      const next = await generateRsaKeyPair(size);
      setPair({ publicKey: next.publicKey, privateKey: next.privateKey });
    } catch {
      setPair(null);
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4 pb-4">
      <Panel>
        <div className="flex flex-col gap-4">
          <Field label={t("zdx.label.devtools.rsa.size")}>
            <Segmented
              value={size}
              aria-label={t("zdx.label.devtools.rsa.size")}
              options={RSA_SIZES.map((item) => ({ label: t("zdx.label.devtools.rsa.bits", { bits: item }), value: item }))}
              onChange={(value) => {
                const next = typeof value === "number" ? value : Number(value);
                if (isRsaSize(next)) setSize(next);
              }}
            />
          </Field>
          <div>
            <Button type="primary" loading={pending} onClick={() => void generate()}>{t("zdx.label.devtools.generate")}</Button>
          </div>
          <Typography.Text type="secondary">{t("zdx.text.devtools.rsa.hint")}</Typography.Text>
        </div>
      </Panel>
      <Panel>
        {!pair && !failed && <Typography.Text type="secondary">{t("zdx.text.devtools.rsa.empty")}</Typography.Text>}
        {failed && <Alert type="error" showIcon message={t("zdx.text.devtools.rsa.failed")} />}
        {pair && (
          <div className="flex flex-col gap-4">
            <PemBlock title={t("zdx.label.devtools.rsa.public")} text={pair.publicKey} />
            <PemBlock title={t("zdx.label.devtools.rsa.private")} text={pair.privateKey} />
          </div>
        )}
      </Panel>
    </div>
  );
}

function PemBlock({ title, text }: { title: string; text: string }) {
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
