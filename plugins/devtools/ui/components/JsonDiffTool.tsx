import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import { diffJsonText, type DiffKind } from "@plugins/devtools/ui/jsonDiff";
import { mono } from "@plugins/devtools/ui/mono";

const KINDS: Record<DiffKind, { color: string; key: string }> = {
  added: { color: "success", key: "zdx.label.devtools.json.added" },
  removed: { color: "error", key: "zdx.label.devtools.json.removed" },
  changed: { color: "processing", key: "zdx.label.devtools.json.changed" },
  type: { color: "warning", key: "zdx.label.devtools.json.type" },
};

export default function JsonDiffTool() {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [left, setLeft] = useState("");
  const [right, setRight] = useState("");
  const result = useMemo(() => diffJsonText(left, right), [left, right]);
  const leftInvalid = result.state === "invalid" ? result.side !== "right" : result.state === "incomplete" && result.invalid === "left";
  const rightInvalid = result.state === "invalid" ? result.side !== "left" : result.state === "incomplete" && result.invalid === "right";

  return (
    <div className="flex flex-col gap-4 pb-4">
      <div className="grid gap-4 pb-4" style={{gridTemplateColumns:"repeat(auto-fit,minmax(min(100%, 360px),1fr))"}}>
        <Panel>
          <Field label={t("zdx.label.devtools.json.left")}>
            <Input.TextArea value={left} rows={14} spellCheck={false} style={mono} placeholder={t("zdx.placeholder.devtools.json.left")} onChange={(event) => setLeft(event.target.value)} />
          </Field>
          {leftInvalid && <div className="mt-3"><Alert type="error" showIcon message={t("zdx.text.devtools.json.invalid")} /></div>}
        </Panel>
        <Panel>
          <Field label={t("zdx.label.devtools.json.right")}>
            <Input.TextArea value={right} rows={14} spellCheck={false} style={mono} placeholder={t("zdx.placeholder.devtools.json.right")} onChange={(event) => setRight(event.target.value)} />
          </Field>
          {rightInvalid && <div className="mt-3"><Alert type="error" showIcon message={t("zdx.text.devtools.json.invalid")} /></div>}
        </Panel>
      </div>
      <Panel>
        {result.state === "empty" && <Typography.Text type="secondary">{t("zdx.text.devtools.json.hint")}</Typography.Text>}
        {result.state === "incomplete" && <Typography.Text type="secondary">{t("zdx.text.devtools.json.incomplete")}</Typography.Text>}
        {result.state === "same" && <Alert type="success" showIcon message={t("zdx.text.devtools.json.same")} />}
        {result.state === "invalid" && <Typography.Text type="secondary">{t("zdx.text.devtools.json.hint")}</Typography.Text>}
        {result.state === "diff" && (
          <div className="flex flex-col gap-3">
            <Typography.Text>{t("zdx.text.devtools.json.count", { count: result.entries.length })}</Typography.Text>
            {result.truncated && <Alert type="info" showIcon message={t("zdx.text.devtools.json.truncated")} />}
            <div className="flex max-h-[480px] flex-col gap-2 overflow-auto">
              {result.entries.map((entry) => {
                const kind = KINDS[entry.kind];
                return (
                  <div key={`${entry.kind}-${entry.path}`} className="rounded-xl border border-solid px-3 py-2" style={{ borderColor: token.colorBorderSecondary }}>
                    <div className="flex flex-wrap items-center gap-2">
                      <Tag color={kind.color}>{t(kind.key)}</Tag>
                      <span style={{ ...mono, color: token.colorText }}>{entry.path || t("zdx.label.devtools.json.root")}</span>
                    </div>
                    <div className="mt-2 grid gap-2 md:grid-cols-2">
                      {entry.before != null && <ValueText label={t("zdx.label.devtools.json.before")} value={entry.before} />}
                      {entry.after != null && <ValueText label={t("zdx.label.devtools.json.after")} value={entry.after} />}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}

function ValueText({ label, value }: { label: string; value: string }) {
  const { token } = antdTheme.useToken();
  return (
    <div className="min-w-0">
      <div style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{label}</div>
      <div className="break-all" style={{ ...mono, color: token.colorText }}>{value}</div>
    </div>
  );
}
