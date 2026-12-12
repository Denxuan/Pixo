import { DockerRequestError, dockerDeleteHost, dockerPickFile, dockerSaveHost } from "@plugins/docker/ui/api";
import type { DockerHost, DockerHostAuth, DockerHostDraft } from "@plugins/docker/ui/types";
import { dockerErrorText } from "@plugins/docker/ui/message";

type FormValues = {
  name: string;
  host: string;
  port: number;
  username: string;
  auth: DockerHostAuth;
  keyPath?: string;
};

export default function DockerHostForm({
  open,
  host,
  onClose,
  onSaved,
  onDeleted,
}: {
  open: boolean;
  host: DockerHost | null;
  onClose: () => void;
  onSaved: (host: DockerHost) => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [form] = Form.useForm<FormValues>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const auth = Form.useWatch("auth", form) ?? "password";

  useEffect(() => {
    if (!open) return;
    setError("");
    form.setFieldsValue({
      name: host?.name ?? "",
      host: host?.host ?? "",
      port: host?.port ?? 22,
      username: host?.username ?? "",
      auth: host?.auth ?? "password",
      keyPath: host?.keyPath ?? "",
    });
  }, [form, host, open]);

  async function save(values: FormValues) {
    const draft: DockerHostDraft = {
      id: host?.id,
      name: values.name,
      groupName: host?.groupName,
      host: values.host,
      port: values.port,
      username: values.username,
      auth: values.auth,
      keyPath: values.keyPath,
      remember: host?.remember ?? false,
      startDir: host?.startDir,
      term: host?.term,
      jumps: host?.jumps ?? [],
      agentForward: host?.agentForward ?? false,
      loginCommand: host?.loginCommand ?? null,
      x11Forward: host?.x11Forward ?? false,
      compression: host?.compression ?? false,
      encoding: host?.encoding ?? "utf-8",
      remoteCommand: host?.remoteCommand ?? null,
      proxyCommand: host?.proxyCommand ?? null,
      note: host?.note ?? null,
      icon: host?.icon ?? null,
    };
    setBusy(true);
    setError("");
    try {
      onSaved(await dockerSaveHost(draft));
    } catch (caught) {
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!host) return;
    setBusy(true);
    setError("");
    try {
      await dockerDeleteHost(host.id);
      onDeleted();
    } catch (caught) {
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  async function chooseKey() {
    try {
      const path = await dockerPickFile(t("zdx.label.docker.chooseKey"));
      if (path) form.setFieldValue("keyPath", path);
    } catch (caught) {
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    }
  }

  return (
    <Modal
      title={t(host ? "zdx.label.docker.editHost" : "zdx.label.docker.newHost")}
      open={open}
      zIndex={1200}
      okText={t("zdx.label.docker.save")}
      cancelText={t("zdx.label.docker.cancel")}
      confirmLoading={busy}
      onCancel={onClose}
      onOk={() => form.submit()}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        requiredMark={(label, { required }) => (
          <>
            {label}
            {required && <span style={{ color: token.colorError }}> *</span>}
          </>
        )}
        onFinish={(values) => void save(values)}
      >
        <Form.Item name="name" label={t("zdx.label.docker.name")} rules={[{ required: true, whitespace: true, message: t("zdx.text.docker.hostRequired") }]}>
          <Input placeholder={t("zdx.placeholder.docker.hostName")} />
        </Form.Item>
        <Form.Item name="host" label={t("zdx.label.docker.address")} rules={[{ required: true, whitespace: true, message: t("zdx.text.docker.hostRequired") }]}>
          <Input placeholder={t("zdx.placeholder.docker.address")} />
        </Form.Item>
        <Form.Item name="port" label={t("zdx.label.docker.port")} rules={[{ required: true, message: t("zdx.text.docker.hostRequired") }]}>
          <InputNumber min={1} max={65535} precision={0} className="w-full" />
        </Form.Item>
        <Form.Item name="username" label={t("zdx.label.docker.username")} rules={[{ required: true, whitespace: true, message: t("zdx.text.docker.hostRequired") }]}>
          <Input placeholder={t("zdx.placeholder.docker.username")} />
        </Form.Item>
        <Form.Item name="auth" label={t("zdx.label.docker.auth")}>
          <Segmented
            options={[
              { label: t("zdx.label.docker.authPassword"), value: "password" },
              { label: t("zdx.label.docker.authKey"), value: "key" },
              { label: t("zdx.label.docker.authAgent"), value: "agent" },
            ]}
          />
        </Form.Item>
        {auth === "key" && (
          <Form.Item name="keyPath" label={t("zdx.label.docker.keyPath")} rules={[{ required: true, whitespace: true, message: t("zdx.text.docker.hostRequired") }]}>
            <Input
              placeholder={t("zdx.placeholder.docker.keyPath")}
              addonAfter={<Button type="link" className="px-0" onClick={() => void chooseKey()}>{t("zdx.label.docker.chooseKey")}</Button>}
            />
          </Form.Item>
        )}
        {error && <Alert type="error" showIcon message={error} />}
        {host && (
          <Button danger disabled={busy} onClick={() => void remove()}>{t("zdx.label.docker.deleteHost")}</Button>
        )}
      </Form>
    </Modal>
  );
}
