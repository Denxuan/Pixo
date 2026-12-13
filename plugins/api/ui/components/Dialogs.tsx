import {
  apiEnvironmentActivate,
  apiEnvironmentDelete,
  apiEnvironmentSave,
  apiSettingsSet,
  apiVariableDelete,
  apiVariableSave,
  toApiError,
} from "@plugins/api/ui/api";
import { apiErrorText } from "@plugins/api/ui/message";
import type { ApiSettings, Environment, Variable } from "@plugins/api/ui/types";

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
          <Flex key={`${row.name}-${index}`} gap={8}>
            <Input aria-label={t("zdx.label.api.name")} value={row.name} onChange={(event) => setRows(rows.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} />
            <Input.Password aria-label={t("zdx.label.api.value")} value={row.value} visibilityToggle={!row.secret} onChange={(event) => setRows(rows.map((item, itemIndex) => itemIndex === index ? { ...item, value: event.target.value } : item))} />
            <Checkbox checked={row.secret} onChange={(event) => setRows(rows.map((item, itemIndex) => itemIndex === index ? { ...item, secret: event.target.checked } : item))}>{t("zdx.label.api.secretVar")}</Checkbox>
            <Button onClick={() => void save(row)}>{t("zdx.label.api.save")}</Button>
            <Button aria-label={t("zdx.label.api.delete")} icon={<DeleteOutlined />} onClick={() => void remove(row.name)} />
          </Flex>
        ))}
        <Button icon={<PlusOutlined />} onClick={() => setRows([...rows, { name: "", secret: false, value: "" }])}>{t("zdx.label.api.add")}</Button>
      </div>
    </Modal>
  );
}

export function EnvironmentDialog({
  open,
  environments,
  activeId,
  onClose,
  onChanged,
  onError,
}: {
  open: boolean;
  environments: Environment[];
  activeId: number | null;
  onClose: () => void;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<number | null>(null);
  const current = environments.find((item) => item.id === selected) ?? null;
  useEffect(() => {
    if (open) setSelected(null);
  }, [open]);

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      onChanged();
    } catch (caught) {
      onError(apiErrorText(t, toApiError(caught)));
    }
  }

  return (
    <Modal open={open} title={t("zdx.label.api.manageEnvironments")} footer={null} onCancel={onClose} width={720}>
      <div className="flex flex-col gap-3">
        <Flex gap={8} wrap>
          <Button icon={<PlusOutlined />} onClick={() => void run(() => apiEnvironmentSave(null, t("zdx.text.api.defaultEnvironment")))}>{t("zdx.label.api.newEnvironment")}</Button>
          <Button disabled={activeId == null} onClick={() => void run(() => apiEnvironmentActivate(null))}>{t("zdx.label.api.noEnvironment")}</Button>
        </Flex>
        {environments.map((environment) => (
          <Flex key={environment.id} gap={8} align="center">
            <Button type={environment.id === selected ? "primary" : "default"} onClick={() => setSelected(environment.id)}>{environment.name}</Button>
            {environment.id === activeId && <Tag>{t("zdx.label.api.active")}</Tag>}
            <Button onClick={() => void run(() => apiEnvironmentActivate(environment.id))}>{t("zdx.label.api.activate")}</Button>
            <Button aria-label={t("zdx.label.api.delete")} icon={<DeleteOutlined />} onClick={() => void run(() => apiEnvironmentDelete(environment.id))} />
          </Flex>
        ))}
        {current && (
          <VariableDialog
            open
            title={t("zdx.label.api.variables")}
            scope="environment"
            ownerId={current.id}
            variables={current.variables}
            onClose={() => setSelected(null)}
            onChanged={onChanged}
            onError={onError}
          />
        )}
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
          <Button onClick={() => void save({ ca: "pick" })}>{t("zdx.label.api.pickCa")}</Button>
          <Button disabled={!settings.hasCa} onClick={() => void save({ ca: "clear" })}>{t("zdx.label.api.clearCa")}</Button>
        </Flex>
        <Typography.Paragraph type="secondary">{t("zdx.text.api.settingsHint")}</Typography.Paragraph>
      </div>
    </Modal>
  );
}
