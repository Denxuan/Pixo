import { DockerRequestError, dockerSaveEndpoint, dockerSockets } from "@plugins/docker/ui/api";
import DockerHostForm from "@plugins/docker/ui/components/DockerHostForm";
import type { DockerEndpoint, DockerEndpointDraft, DockerHost, DockerKind, DockerSocket } from "@plugins/docker/ui/types";
import { dockerErrorText } from "@plugins/docker/ui/message";

const REMOTE_SOCKETS = ["/var/run/docker.sock", "/run/podman/podman.sock", "/run/user/1000/podman/podman.sock"];

type FormValues = {
  name: string;
  kind: DockerKind;
  socketPath?: string;
  sshHostId?: number;
  remoteSocket?: string;
};

export default function EndpointForm({
  open,
  endpoint,
  sshHosts,
  sshEnabled,
  onClose,
  onSaved,
  onHostsChanged,
}: {
  open: boolean;
  endpoint: DockerEndpoint | null;
  sshHosts: DockerHost[];
  sshEnabled: boolean;
  onClose: () => void;
  onSaved: () => void;
  onHostsChanged: () => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [form] = Form.useForm<FormValues>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sockets, setSockets] = useState<DockerSocket[]>([]);
  const [hostOpen, setHostOpen] = useState(false);
  const [editingHost, setEditingHost] = useState<DockerHost | null>(null);
  const kind = Form.useWatch("kind", form) ?? "local";
  const sshHostId = Form.useWatch("sshHostId", form);

  useEffect(() => {
    if (!open) return;
    setError("");
    const kind = endpoint?.kind === "ssh" ? "ssh" : "local";
    form.setFieldsValue({
      name: endpoint?.name ?? "",
      kind,
      socketPath: endpoint?.socketPath ?? "",
      sshHostId: endpoint?.sshHostId ?? undefined,
      remoteSocket: endpoint?.remoteSocket ?? "/var/run/docker.sock",
    });
    void dockerSockets().then(setSockets).catch(() => setSockets([]));
  }, [endpoint, form, open]);

  async function save() {
    const values = await form.validateFields();
    const draft: DockerEndpointDraft = {
      id: endpoint?.id,
      name: values.name,
      kind: values.kind,
    };
    if (values.kind === "local") draft.socketPath = values.socketPath || undefined;
    if (values.kind === "ssh") {
      draft.sshHostId = values.sshHostId;
      draft.remoteSocket = values.remoteSocket || "/var/run/docker.sock";
    }
    setBusy(true);
    setError("");
    try {
      await dockerSaveEndpoint(draft);
      onSaved();
    } catch (caught) {
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={t(endpoint ? "zdx.label.docker.editEndpoint" : "zdx.label.docker.newEndpoint")}
      open={open}
      okText={t("zdx.label.docker.save")}
      cancelText={t("zdx.label.docker.cancel")}
      confirmLoading={busy}
      onCancel={onClose}
      onOk={() => void save()}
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
      >
        <Form.Item name="name" label={t("zdx.label.docker.name")}>
          <Input placeholder={t("zdx.placeholder.docker.name")} />
        </Form.Item>
        <Form.Item name="kind" label={t("zdx.label.docker.kind")}>
          <Segmented
            options={[
              { label: t("zdx.label.docker.kindLocal"), value: "local" },
              { label: t("zdx.label.docker.kindSsh"), value: "ssh", disabled: !sshEnabled && kind !== "ssh" },
            ]}
          />
        </Form.Item>
        {kind === "local" && (
          <Form.Item name="socketPath" label={t("zdx.label.docker.socket")} extra={t("zdx.text.docker.socketHelp")}>
            <AutoComplete
              options={[{ value: "", label: t("zdx.text.docker.socketAuto") }, ...sockets.map((item) => ({ value: item.path, label: `${item.hint} ${item.path}` }))]}
              placeholder={t("zdx.placeholder.docker.socket")}
            />
          </Form.Item>
        )}
        {kind === "ssh" && (
          <>
            {!sshEnabled && <Alert type="warning" showIcon message={t("zdx.text.docker.sshOff")} />}
            {sshHosts.length === 0 && <Alert type="info" showIcon message={t("zdx.text.docker.sshRequired")} />}
            <Form.Item name="sshHostId" label={t("zdx.label.docker.sshHost")} rules={[{ required: true, message: t("zdx.text.docker.chooseSshHost") }]}>
              <Select
                showSearch
                optionFilterProp="label"
                placeholder={t("zdx.placeholder.docker.sshHost")}
                disabled={sshHosts.length === 0}
                options={sshHosts.map((item) => ({ value: item.id, label: `${item.name} (${item.username}@${item.host})` }))}
              />
            </Form.Item>
            <Space>
              <Button
                htmlType="button"
                icon={<PlusOutlined />}
                onClick={() => {
                  setEditingHost(null);
                  setHostOpen(true);
                }}
              >
                {t("zdx.label.docker.newHost")}
              </Button>
              <Button
                htmlType="button"
                disabled={sshHostId == null}
                onClick={() => {
                  setEditingHost(sshHosts.find((item) => item.id === sshHostId) ?? null);
                  setHostOpen(true);
                }}
              >
                {t("zdx.label.docker.editHost")}
              </Button>
            </Space>
            <DockerHostForm
              open={hostOpen}
              host={editingHost}
              onClose={() => setHostOpen(false)}
              onSaved={(saved) => {
                setHostOpen(false);
                form.setFieldValue("sshHostId", saved.id);
                onHostsChanged();
              }}
              onDeleted={() => {
                setHostOpen(false);
                form.setFieldValue("sshHostId", undefined);
                onHostsChanged();
              }}
            />
            <Form.Item name="remoteSocket" label={t("zdx.label.docker.remoteSocket")} extra={t("zdx.text.docker.remoteSocketHelp")}>
              <AutoComplete options={REMOTE_SOCKETS.map((value) => ({ value }))} placeholder={t("zdx.placeholder.docker.remoteSocket")} />
            </Form.Item>
          </>
        )}
        {error && <Alert type="error" showIcon message={error} />}
      </Form>
    </Modal>
  );
}
