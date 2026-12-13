import { ClearOutlined, PlusOutlined, SafetyCertificateOutlined, SaveOutlined } from "@ant-design/icons";

import {
  apiSettingsSet,
  apiVariableDelete,
  apiVariableSave,
  toApiError,
} from "@plugins/api/ui/api";
import { apiErrorText } from "@plugins/api/ui/message";
import type { ApiSettings, Variable } from "@plugins/api/ui/types";

export function NameDialog({
  open,
  title,
  initial,
  onCancel,
  onSubmit,
}: {
  open: boolean;
  title: string;
  initial: string;
  onCancel: () => void;
  onSubmit: (name: string) => void;
}) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  useEffect(() => {
    if (open) setValue(initial);
  }, [open, initial]);
  return (
    <Modal
      open={open}
      title={title}
      okText={t("zdx.label.api.save")}
      cancelText={t("zdx.label.api.cancel")}
      okButtonProps={{ disabled: value.trim().length === 0 }}
      onCancel={onCancel}
      onOk={() => onSubmit(value.trim())}
    >
      <Input aria-label={t("zdx.label.api.name")} value={value} onChange={(event) => setValue(event.target.value)} />
    </Modal>
  );
}

export function VariableDialog({
  open,
  title,
  scope,
  ownerId,
  variables,
  onClose,
  onChanged,
  onError,
}: {
  open: boolean;
  title: string;
  scope: "collection" | "environment";
  ownerId: number;
  variables: Variable[];
  onClose: () => void;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<Variable[]>(variables);
  useEffect(() => {
    if (open) setRows(variables);
  }, [open, variables]);

  async function save(row: Variable) {
    try {
      await apiVariableSave(scope, ownerId, row.name.trim(), row.value, row.secret);
      onChanged();
    } catch (caught) {
      onError(apiErrorText(t, toApiError(caught)));
    }
  }

  async function remove(name: string) {
    try {
      await apiVariableDelete(scope, ownerId, name);
      onChanged();
    } catch (caught) {
      onError(apiErrorText(t, toApiError(caught)));
    }
  }

  return (
    <Modal open={open} title={title} footer={null} onCancel={onClose} width={640}>
      <div className="flex flex-col gap-2">
        {rows.map((row, index) => (
          <div key={`${row.name}-${index}`} className="grid items-center gap-2" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.4fr) auto auto auto" }}>
            <Input aria-label={t("zdx.label.api.name")} value={row.name} onChange={(event) => setRows(rows.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} />
            <Input.Password aria-label={t("zdx.label.api.value")} value={row.value} visibilityToggle={!row.secret} onChange={(event) => setRows(rows.map((item, itemIndex) => itemIndex === index ? { ...item, value: event.target.value } : item))} />
            <Checkbox className="whitespace-nowrap" checked={row.secret} onChange={(event) => setRows(rows.map((item, itemIndex) => itemIndex === index ? { ...item, secret: event.target.checked } : item))}>{t("zdx.label.api.secretVar")}</Checkbox>
            <Tooltip title={t("zdx.label.api.save")}>
              <Button aria-label={t("zdx.label.api.save")} icon={<SaveOutlined />} onClick={() => void save(row)} />
            </Tooltip>
            <Tooltip title={t("zdx.label.api.delete")}>
              <Button aria-label={t("zdx.label.api.delete")} icon={<DeleteOutlined />} onClick={() => void remove(row.name)} />
            </Tooltip>
          </div>
        ))}
        <Tooltip title={t("zdx.label.api.add")}>
          <Button type="dashed" aria-label={t("zdx.label.api.add")} icon={<PlusOutlined />} onClick={() => setRows([...rows, { name: "", secret: false, value: "" }])} />
        </Tooltip>
      </div>
    </Modal>
  );
}

export function SettingsDialog({
  open,
  settings,
  onClose,
  onChanged,
  onError,
}: {
  open: boolean;
  settings: ApiSettings | null;
  onClose: () => void;
  onChanged: (settings: ApiSettings) => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  if (!settings) return null;
  async function save(payload: { timeoutSeconds?: number; followRedirects?: boolean; ca?: "pick" | "clear" | null }) {
    try {
      const next = await apiSettingsSet({ ...payload, title: t("zdx.label.api.pickCa") });
      onChanged(next);
    } catch (caught) {
      onError(apiErrorText(t, toApiError(caught)));
    }
  }
  return (
    <Modal open={open} title={t("zdx.label.api.settings")} footer={null} onCancel={onClose}>
      <div className="flex flex-col gap-3">
        <Flex gap={8} align="center">
          <span>{t("zdx.label.api.timeout")}</span>
          <InputNumber
            aria-label={t("zdx.label.api.timeout")}
            min={1}
            max={600}
            value={settings.timeoutSeconds}
            onChange={(value) => { if (typeof value === "number") void save({ timeoutSeconds: value }); }}
          />
        </Flex>
        <Checkbox checked={settings.followRedirects} onChange={(event) => void save({ followRedirects: event.target.checked })}>
          {t("zdx.label.api.followRedirects")}
        </Checkbox>
        <Typography.Text type="secondary">{settings.hasCa ? t("zdx.text.api.hasCa") : t("zdx.text.api.noCa")}</Typography.Text>
        <Flex gap={8}>
          <Button icon={<SafetyCertificateOutlined />} onClick={() => void save({ ca: "pick" })}>{t("zdx.label.api.pickCa")}</Button>
          <Button icon={<ClearOutlined />} disabled={!settings.hasCa} onClick={() => void save({ ca: "clear" })}>{t("zdx.label.api.clearCa")}</Button>
        </Flex>
        <Typography.Paragraph type="secondary">{t("zdx.text.api.settingsHint")}</Typography.Paragraph>
      </div>
    </Modal>
  );
}
