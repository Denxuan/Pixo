import { blankField } from "@plugins/api/ui/model";
import type { Field } from "@plugins/api/ui/types";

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
          <Input aria-label={valueLabel} placeholder={valueLabel} value={row.value} onChange={(event) => update(index, { value: event.target.value })} />
          <Button aria-label={t("zdx.label.api.delete")} icon={<DeleteOutlined />} onClick={() => onChange(rows.filter((_, rowIndex) => rowIndex !== index))} />
        </div>
      ))}
      <Button icon={<PlusOutlined />} onClick={() => onChange([...rows, blankField()])}>{t("zdx.label.api.add")}</Button>
    </div>
  );
}
