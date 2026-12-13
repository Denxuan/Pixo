import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import { mono } from "@plugins/devtools/ui/mono";
import { AMBIGUOUS, SYMBOLS, generatePasswords, type PasswordFailure } from "@plugins/devtools/ui/password";

const initial = { length: 16, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: true };

function whole(value: number | string | null, min: number, max: number, fallback: number) {
  const next = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(next)) return fallback;
  return Math.min(max, Math.max(min, next));
}

export default function PasswordTool() {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [length, setLength] = useState(initial.length);
  const [count, setCount] = useState(1);
  const [lower, setLower] = useState(initial.lower);
  const [upper, setUpper] = useState(initial.upper);
  const [digits, setDigits] = useState(initial.digits);
  const [symbols, setSymbols] = useState(initial.symbols);
  const [avoidAmbiguous, setAvoidAmbiguous] = useState(initial.avoidAmbiguous);
  const [failure, setFailure] = useState<PasswordFailure | null>(null);
  const [passwords, setPasswords] = useState(() => {
    const next = generatePasswords(initial, 1);
    return next.ok ? next.passwords : [];
  });

  function generate() {
    const next = generatePasswords({ length, lower, upper, digits, symbols, avoidAmbiguous }, count);
    if (!next.ok) {
      setFailure(next.code);
      setPasswords([]);
      return;
    }
    setFailure(null);
    setPasswords(next.passwords);
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4 pb-4">
      <Panel>
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("zdx.label.devtools.password.length")}>
              <InputNumber className="w-full" min={4} max={128} value={length} aria-label={t("zdx.label.devtools.password.length")} onChange={(value) => setLength(whole(value, 4, 128, length))} />
            </Field>
            <Field label={t("zdx.label.devtools.password.count")}>
              <InputNumber className="w-full" min={1} max={20} value={count} aria-label={t("zdx.label.devtools.password.count")} onChange={(value) => setCount(whole(value, 1, 20, count))} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <Checkbox checked={lower} onChange={(event) => setLower(event.target.checked)}>{t("zdx.label.devtools.password.lower")}</Checkbox>
            <Checkbox checked={upper} onChange={(event) => setUpper(event.target.checked)}>{t("zdx.label.devtools.password.upper")}</Checkbox>
            <Checkbox checked={digits} onChange={(event) => setDigits(event.target.checked)}>{t("zdx.label.devtools.password.digits")}</Checkbox>
            <Checkbox checked={symbols} onChange={(event) => setSymbols(event.target.checked)}>{t("zdx.label.devtools.password.symbols")}</Checkbox>
          </div>
          <div>
            <Checkbox checked={avoidAmbiguous} onChange={(event) => setAvoidAmbiguous(event.target.checked)}>
              {t("zdx.label.devtools.password.ambiguous", { chars: AMBIGUOUS })}
            </Checkbox>
          </div>
          <div>
            <Button type="primary" onClick={generate}>{t("zdx.label.devtools.generate")}</Button>
          </div>
          <Typography.Text type="secondary">{t("zdx.text.devtools.password.hint")}</Typography.Text>
          <Typography.Text type="secondary">{t("zdx.text.devtools.password.symbols", { symbols: SYMBOLS })}</Typography.Text>
          {failure === "empty" && <Alert type="warning" showIcon message={t("zdx.text.devtools.password.empty")} />}
        </div>
      </Panel>
      {passwords.length > 0 && (
        <Panel>
          <div className="mb-3 flex justify-end">
            <CopyButton text={passwords.join("\n")} label={t("zdx.label.devtools.copyAll")} />
          </div>
          <div className="flex flex-col gap-2">
            {passwords.map((password, index) => (
              <div key={`${index}-${password}`} className="flex items-center justify-between gap-3">
                <span className="min-w-0 break-all" style={{ ...mono, color: token.colorText }}>{password}</span>
                <CopyButton text={password} />
              </div>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}
