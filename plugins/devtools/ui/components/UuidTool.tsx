import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import { mono } from "@plugins/devtools/ui/mono";
import { generateUuids, type UuidVersion } from "@plugins/devtools/ui/uuid";

function whole(value: number | string | null, min: number, max: number, fallback: number) {
  const next = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(next)) return fallback;
  return Math.min(max, Math.max(min, next));
}

export default function UuidTool() {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [version, setVersion] = useState<UuidVersion>("v4");
  const [count, setCount] = useState(5);
  const [upper, setUpper] = useState(false);
  const [hyphen, setHyphen] = useState(true);
  const [values, setValues] = useState(() => generateUuids("v4", 5, { upper: false, hyphen: true }));

  function generate() {
    setValues(generateUuids(version, count, { upper, hyphen }));
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4 pb-4">
      <Panel>
        <div className="flex flex-col gap-4">
          <Field label={t("zdx.label.devtools.uuid.version")}>
            <Segmented
              value={version}
              aria-label={t("zdx.label.devtools.uuid.version")}
              options={[
                { label: t("zdx.label.devtools.uuid.v4"), value: "v4" },
                { label: t("zdx.label.devtools.uuid.v7"), value: "v7" },
              ]}
              onChange={(value) => {
                if (value === "v4" || value === "v7") setVersion(value);
              }}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t("zdx.label.devtools.uuid.count")}>
              <InputNumber
                className="w-full"
                min={1}
                max={100}
                value={count}
                aria-label={t("zdx.label.devtools.uuid.count")}
                onChange={(value) => setCount(whole(value, 1, 100, count))}
              />
            </Field>
            <SwitchLine label={t("zdx.label.devtools.uuid.upper")} checked={upper} onChange={setUpper} />
            <SwitchLine label={t("zdx.label.devtools.uuid.hyphen")} checked={hyphen} onChange={setHyphen} />
          </div>
          <div>
            <Button type="primary" onClick={generate}>{t("zdx.label.devtools.generate")}</Button>
          </div>
          <Typography.Text type="secondary">{t("zdx.text.devtools.uuid.hint")}</Typography.Text>
        </div>
      </Panel>
      {values.length > 0 && (
        <Panel>
          <div className="mb-3 flex justify-end">
            <CopyButton text={values.join("\n")} label={t("zdx.label.devtools.copyAll")} />
          </div>
          <div className="flex flex-col gap-2">
            {values.map((value, index) => (
              <div key={`${index}-${value}`} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate" style={{ ...mono, color: token.colorText }}>{value}</span>
                <CopyButton text={value} />
              </div>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}

function SwitchLine({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const { token } = antdTheme.useToken();
  return (
    <div className="flex items-center justify-between gap-3 self-end rounded-xl border border-solid px-3 py-1.5" style={{ borderColor: token.colorBorderSecondary }}>
      <span style={{ color: token.colorText }}>{label}</span>
      <Switch checked={checked} aria-label={label} onChange={onChange} />
    </div>
  );
}
