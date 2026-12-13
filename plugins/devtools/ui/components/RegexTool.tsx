import Field from "@plugins/devtools/ui/components/Field";
import Panel from "@plugins/devtools/ui/components/Panel";
import { mono } from "@plugins/devtools/ui/mono";
import { normalizeFlags, testRegex, type RegexFlag, type RegexMatch } from "@plugins/devtools/ui/regex";

const FLAGS: Array<{ flag: RegexFlag; key: string }> = [
  { flag: "g", key: "zdx.text.devtools.regex.flag.g" },
  { flag: "i", key: "zdx.text.devtools.regex.flag.i" },
  { flag: "m", key: "zdx.text.devtools.regex.flag.m" },
  { flag: "s", key: "zdx.text.devtools.regex.flag.s" },
  { flag: "u", key: "zdx.text.devtools.regex.flag.u" },
  { flag: "y", key: "zdx.text.devtools.regex.flag.y" },
];

export default function RegexTool() {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [pattern, setPattern] = useState("");
  const [flags, setFlags] = useState("g");
  const [text, setText] = useState("");
  const result = useMemo(() => testRegex(pattern, flags, text), [pattern, flags, text]);
  const parts = useMemo(() => highlight(text, result.matches), [text, result.matches]);

  function toggle(flag: RegexFlag, checked: boolean) {
    const next = new Set(flags);
    if (checked) next.add(flag);
    else next.delete(flag);
    setFlags(normalizeFlags([...next].join("")));
  }

  return (
    <div className="flex flex-col gap-4 pb-4">
      <Panel>
        <div className="flex flex-col gap-4">
          <Field label={t("zdx.label.devtools.regex.pattern")}>
            <Input
              value={pattern}
              spellCheck={false}
              style={mono}
              placeholder={t("zdx.placeholder.devtools.regex.pattern")}
              aria-label={t("zdx.label.devtools.regex.pattern")}
              onChange={(event) => setPattern(event.target.value)}
            />
          </Field>
          <div className="flex flex-wrap gap-x-3 gap-y-2">
            {FLAGS.map((item) => (
              <Tooltip key={item.flag} title={t(item.key)}>
                <Checkbox checked={flags.includes(item.flag)} onChange={(event) => toggle(item.flag, event.target.checked)}>
                  {item.flag}
                </Checkbox>
              </Tooltip>
            ))}
          </div>
          <Field label={t("zdx.label.devtools.regex.text")}>
            <Input.TextArea
              value={text}
              rows={8}
              spellCheck={false}
              style={mono}
              placeholder={t("zdx.placeholder.devtools.regex.text")}
              onChange={(event) => setText(event.target.value)}
            />
          </Field>
        </div>
      </Panel>
      <Panel>
        {result.error === "invalid" && <Alert type="error" showIcon message={t("zdx.text.devtools.regex.invalid")} />}
        {result.error === "too_long" && <Alert type="warning" showIcon message={t("zdx.text.devtools.regex.tooLong")} />}
        {!pattern && !result.error && <Typography.Text type="secondary">{t("zdx.text.devtools.regex.hint")}</Typography.Text>}
        {pattern && !result.error && result.matches.length === 0 && <Typography.Text type="secondary">{t("zdx.text.devtools.regex.none")}</Typography.Text>}
        {result.matches.length > 0 && (
          <div className="flex flex-col gap-4">
            <Typography.Text>{t("zdx.text.devtools.regex.count", { count: result.matches.length })}</Typography.Text>
            {result.truncated && <Alert type="info" showIcon message={t("zdx.text.devtools.regex.truncated")} />}
            <pre className="m-0 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-solid p-3" style={{ ...mono, borderColor: token.colorBorderSecondary, color: token.colorText }}>
              {parts.map((part) => part.mark ? (
                part.text ? (
                  <mark key={part.key} className="rounded-sm px-0.5" style={{ background: token.colorSuccessBg, color: token.colorText }}>{part.text}</mark>
                ) : (
                  <mark key={part.key} className="inline-block w-0.5" style={{ background: token.colorSuccess }} />
                )
              ) : (
                <span key={part.key}>{part.text}</span>
              ))}
            </pre>
            <div className="flex flex-col gap-2">
              {result.matches.map((match, index) => (
                <div key={`${match.start}-${index}`} className="rounded-xl border border-solid px-3 py-2" style={{ borderColor: token.colorBorderSecondary }}>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span style={mono}>{match.text || t("zdx.text.devtools.regex.unmatched")}</span>
                    <span style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{t("zdx.text.devtools.regex.range", { start: match.start, end: match.end })}</span>
                  </div>
                  {match.groups.length > 0 && (
                    <div className="mt-2 flex flex-col gap-1">
                      {match.groups.map((group) => (
                        <div key={group.index} style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>
                          <span>{group.name ?? t("zdx.label.devtools.regex.group", { index: group.index })}</span>
                          {" "}
                          <span style={{ ...mono, color: token.colorText }}>{group.value ?? t("zdx.text.devtools.regex.unmatched")}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}

function highlight(text: string, matches: RegexMatch[]) {
  const ranges = matches.map((match) => ({ start: match.start, end: match.end })).sort((left, right) => left.start - right.start || left.end - right.end);
  const parts: Array<{ key: string; text: string; mark: boolean }> = [];
  let cursor = 0;
  ranges.forEach((range, index) => {
    const start = Math.max(range.start, cursor);
    const end = Math.max(range.end, start);
    if (start > cursor) parts.push({ key: `t-${cursor}`, text: text.slice(cursor, start), mark: false });
    parts.push({ key: `m-${index}`, text: text.slice(start, end), mark: true });
    cursor = end;
  });
  if (cursor < text.length) parts.push({ key: `t-${cursor}`, text: text.slice(cursor), mark: false });
  return parts;
}
