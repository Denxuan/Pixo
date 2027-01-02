import VariableInput from "@plugins/api/ui/components/VariableInput";
import { blankField } from "@plugins/api/ui/model";
import type { Field } from "@plugins/api/ui/types";
import { FIELD_TYPES } from "@plugins/api/ui/types";

export default function FieldList({
  rows,
  nameLabel,
  valueLabel,
  onChange,
}: {
  rows: Field[];
  nameLabel: string;
  valueLabel: string;
  onChange: (rows: Field[]) => void;
}) {
  const { t } = useTranslation();

  function update(index: number, patch: Partial<Field>) {
    onChange(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }

  return (
    <div className="flex flex-col gap-2">
      {rows.map((row, index) => (
        <div className="flex items-center gap-2" key={index}>
          <Checkbox checked={row.enabled} aria-label={t("zdx.label.api.rowEnabled")} onChange={(event) => update(index, { enabled: event.target.checked })} />
          <Input aria-label={nameLabel} placeholder={nameLabel} value={row.name} onChange={(event) => update(index, { name: event.target.value })} />
          <VariableInput aria-label={valueLabel} placeholder={valueLabel} value={row.value} onValue={value => update(index, { value })} />
          <Tooltip title={t("zdx.label.api.delete")}>
            <Button aria-label={t("zdx.label.api.delete")} icon={<DeleteOutlined />} onClick={() => onChange(rows.filter((_, rowIndex) => rowIndex !== index))} />
          </Tooltip>
        </div>
      ))}
      <Tooltip title={t("zdx.label.api.add")}>
        <Button type="dashed" aria-label={t("zdx.label.api.add")} icon={<PlusOutlined />} onClick={() => onChange([...rows, blankField()])} />
      </Tooltip>
    </div>
  );
}

const paramColumns = "32px minmax(166px, 1.3fr) minmax(0, 1fr) minmax(0, 1fr)";

export function ParamTable({
  compact,
  title,
  rows,
  lockNames,
  hint,
  onChange,
  onAdd,
}: {
  compact?: boolean;
  title: string;
  rows: Field[];
  lockNames?: boolean;
  hint?: string;
  onChange: (rows: Field[]) => void;
  onAdd?: () => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [open, setOpen] = useState(true);
  const allOn = rows.length > 0 && rows.every((row) => row.enabled);
  const someOn = rows.some((row) => row.enabled);

  function update(index: number, patch: Partial<Field>) {
    onChange(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }

  return (
    <div className="flex flex-col items-stretch gap-2">
      {!compact && <button type="button" className="flex items-center gap-1 self-start" aria-expanded={open} style={{ background: "transparent", border: 0, padding: 0, cursor: "pointer" }} onClick={() => setOpen((value) => !value)}>
        <span style={{ display: "inline-block", width: 12, color: token.colorTextSecondary, transform: open ? "rotate(90deg)" : "none" }}>{">"}</span>
        <Typography.Text type="secondary">{title}</Typography.Text>
      </button>}
      {open && (
        <div style={{ border: `1px solid ${token.colorBorderSecondary}`, borderRadius: token.borderRadius }}>
          <div className="grid items-center" style={{ gridTemplateColumns: paramColumns, background: token.colorFillQuaternary, borderBottom: `1px solid ${token.colorBorderSecondary}`, minHeight: 32 }}>
            <span className="flex justify-center">
              <Checkbox
                aria-label={t("zdx.label.api.rowEnabled")}
                disabled={!rows.length}
                checked={allOn}
                indeterminate={!allOn && someOn}
                onChange={(event) => onChange(rows.map((row) => ({ ...row, enabled: event.target.checked })))}
              />
            </span>
            <Typography.Text type="secondary">{t("zdx.label.api.paramName")}</Typography.Text>
            <Typography.Text type="secondary">{t("zdx.label.api.paramValue")}</Typography.Text>
            <Typography.Text type="secondary">{t("zdx.label.api.paramDescription")}</Typography.Text>
          </div>
          {rows.map((row, index) => (
            <div key={index} className="group relative grid items-center" style={{ gridTemplateColumns: paramColumns, borderBottom: `1px solid ${token.colorBorderSecondary}`, minHeight: 32 }}>
              <span className="flex justify-center">
                <Checkbox checked={row.enabled} aria-label={t("zdx.label.api.rowEnabled")} onChange={(event) => update(index, { enabled: event.target.checked })} />
              </span>
              <Flex align="center" gap={6} className="min-w-0 pr-2">
                <Input
                  aria-label={t("zdx.label.api.paramName")}
                  variant="borderless"
                  value={row.name}
                  readOnly={lockNames}
                  placeholder={t("zdx.label.api.paramName")}
                  onChange={(event) => update(index, { name: event.target.value })}
                />
                <Dropdown
                  menu={{
                    items: FIELD_TYPES.map((type) => ({
                      key: type,
                      label: t(`zdx.label.api.field.${type}`),
                      onClick: () => update(index, { type }),
                    })),
                  }}
                >
                  <button type="button" className="shrink-0" aria-label={t("zdx.label.api.fieldType")} style={{ color: token.colorTextSecondary, fontSize:11, background: token.colorFillQuaternary, border: 0, padding: 0, cursor: "pointer" }}>
                    {row.type || "string"}
                  </button>
                </Dropdown>
                <button
                  type="button"
                  aria-label={t("zdx.label.api.required")}
                  aria-pressed={row.required}
                  className="shrink-0"
                  style={{
                    width: 22,
                    height: 22,
                    border: `1px solid ${token.colorBorder}`,
                    borderRadius: 2,
                    background: "transparent",
                    color: row.required ? token.colorWarning : token.colorTextQuaternary,
                    cursor: "pointer",
                  }}
                  onClick={() => update(index, { required: !row.required })}
                >
                  *
                </button>
              </Flex>
              <VariableInput
                aria-label={t("zdx.label.api.paramValue")}
                variant="borderless"
                value={row.value}
                placeholder={t("zdx.label.api.paramValue")}
                onValue={value => update(index, { value })}
              />
              <Input
                aria-label={t("zdx.label.api.paramDescription")}
                variant="borderless"
                value={row.description}
                placeholder={t("zdx.label.api.paramDescription")}
                style={{ paddingRight: 28 }}
                onChange={(event) => update(index, { description: event.target.value })}
              />
              <Tooltip title={t("zdx.label.api.delete")}>
                <Button
                  aria-label={t("zdx.label.api.delete")}
                  type="text"
                  size="small"
                  icon={<DeleteOutlined />}
                  className="opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                  style={{ position: "absolute", right: 4, top: 4 }}
                  onClick={() => onChange(rows.filter((_, rowIndex) => rowIndex !== index))}
                />
              </Tooltip>
            </div>
          ))}
          {rows.length === 0 && hint ? <div className="px-3 py-2"><Typography.Text type="secondary">{hint}</Typography.Text></div> : null}
          <Tooltip title={t("zdx.label.api.add")}>
            <Button type="text" block aria-label={t("zdx.label.api.add")} icon={<PlusOutlined />} onClick={() => (onAdd ? onAdd() : onChange([...rows, blankField()]))}>{t("zdx.label.api.add")}</Button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
