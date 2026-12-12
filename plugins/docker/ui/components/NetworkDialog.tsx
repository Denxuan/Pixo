import { DockerRequestError, dockerNetworkCreate } from "@plugins/docker/ui/api";
import { dockerErrorText } from "@plugins/docker/ui/message";

export default function NetworkDialog({
  open,
  endpointId,
  onClose,
  onDone,
  onError,
}: {
  open: boolean;
  endpointId: number;
  onClose: () => void;
  onDone: () => void;
  onError: (caught: unknown) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [subnet, setSubnet] = useState("");
  const [gateway, setGateway] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName("");
    setSubnet("");
    setGateway("");
    setError("");
    setSaving(false);
  }, [open]);

  async function create() {
    if (!validName(name) || !validSubnet(subnet) || !validGateway(subnet, gateway)) {
      setError(t("zdx.text.docker.error.invalid_input"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      await dockerNetworkCreate(endpointId, { name: name.trim(), subnet: subnet.trim(), gateway: gateway.trim() });
      onDone();
    } catch (caught) {
      if (caught instanceof DockerRequestError) {
        setError(dockerErrorText(t, caught));
        if (caught.code === "disconnected" || caught.code === "unreachable" || caught.code === "timeout") onError(caught);
      }
      setSaving(false);
    }
  }

  return (
    <Modal
      title={t("zdx.text.docker.networkCreateTitle")}
      open={open}
      centered
      onCancel={() => { if (!saving) onClose(); }}
      onOk={() => void create()}
      okText={t("zdx.label.docker.createNetwork")}
      cancelText={t("zdx.label.docker.cancel")}
      confirmLoading={saving}
      destroyOnHidden
    >
      <div className="flex flex-col gap-3">
        {error && <Alert type="error" showIcon message={error} />}
        <Typography.Text type="secondary">{t("zdx.text.docker.networkCreateHint")}</Typography.Text>
        <Input
          value={name}
          disabled={saving}
          aria-label={t("zdx.label.docker.netName")}
          placeholder={t("zdx.placeholder.docker.networkName")}
          onChange={(event) => setName(event.target.value)}
        />
        <Input
          value={subnet}
          disabled={saving}
          aria-label={t("zdx.label.docker.subnet")}
          placeholder={t("zdx.placeholder.docker.subnet")}
          onChange={(event) => setSubnet(event.target.value)}
        />
        <Input
          value={gateway}
          disabled={saving}
          aria-label={t("zdx.label.docker.gateway")}
          placeholder={t("zdx.placeholder.docker.gateway")}
          onChange={(event) => setGateway(event.target.value)}
        />
      </div>
    </Modal>
  );
}

function validName(value: string) {
  const name = value.trim();
  return /^[A-Za-z0-9_.-]{1,128}$/.test(name) && name !== "bridge" && name !== "host" && name !== "none" && !name.includes(":");
}

function validSubnet(value: string) {
  const text = value.trim();
  if (!text) return true;
  const [ip, prefix] = text.split("/");
  if (!prefix || text.split("/").length !== 2 || !validIpv4(ip)) return false;
  return /^\d{1,2}$/.test(prefix) && Number(prefix) <= 32;
}

function validGateway(subnet: string, gateway: string) {
  const text = gateway.trim();
  if (!text) return true;
  return Boolean(subnet.trim()) && validIpv4(text);
}

function validIpv4(value: string) {
  const parts = value.split(".");
  return parts.length === 4 && parts.every((part) => part === "0" || (/^\d{1,3}$/.test(part) && !part.startsWith("0") && Number(part) <= 255));
}
