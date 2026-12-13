import type { TFunction } from "i18next";
import { DockerRequestError, dockerContainerForm } from "@plugins/docker/ui/api";
import type { ContainerForm } from "@plugins/docker/ui/types";
import { dockerErrorText } from "@plugins/docker/ui/message";

export default function ContainerDetails({
  endpointId,
  container,
  onClose,
  onEdit,
  onRaw,
}: {
  endpointId: number;
  container: { id: string; name: string } | null;
  onClose: () => void;
  onEdit: (form: ContainerForm) => void;
  onRaw: () => void;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState<ContainerForm | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!container) {
      setForm(null);
      setError("");
      return;
    }
    let alive = true;
    setLoading(true);
    setError("");
    setForm(null);
    void dockerContainerForm(endpointId, container.id).then((value) => {
      if (alive) setForm(value);
    }).catch((caught: unknown) => {
      if (!alive) return;
      setError(caught instanceof DockerRequestError ? dockerErrorText(t, caught) : t("zdx.text.docker.error.unknown"));
    }).finally(() => {
      if (alive) setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [container, endpointId, t]);

  return (
    <Drawer
      title={container?.name || t("zdx.label.docker.details")}
      open={container !== null}
      width={560}
      onClose={onClose}
      extra={form ? (
        <div className="flex gap-2">
          <Button onClick={onRaw}>{t("zdx.label.docker.raw")}</Button>
          <Button type="primary" onClick={() => onEdit(form)}>{t("zdx.label.docker.edit")}</Button>
        </div>
      ) : null}
    >
      {loading && <Spin />}
      {error && <Alert type="error" showIcon message={error} />}
      {form && (
        <div className="flex flex-col gap-3">
          <Line label={t("zdx.label.docker.image")} value={form.image} />
          <Line label={t("zdx.label.docker.status")} value={t(form.running ? "zdx.text.docker.containerState.running" : "zdx.text.docker.containerState.exited")} />
          <Line label={t("zdx.label.docker.restartPolicy")} value={restartLabel(t, form.restart)} />
          <Line label={t("zdx.label.docker.network")} value={networkLabel(t, form.network)} />
          <Line label={t("zdx.label.docker.memoryLimit")} value={form.memoryMb > 0 ? `${form.memoryMb} MB` : t("zdx.label.docker.unlimited")} />
          <Line label={t("zdx.label.docker.cpuLimit")} value={form.cpu || t("zdx.label.docker.unlimited")} />
          <Line label={t("zdx.label.docker.privileged")} value={t(form.privileged ? "zdx.label.docker.yes" : "zdx.label.docker.no")} />
          <Line label={t("zdx.label.docker.gpu")} value={t(form.gpu ? "zdx.label.docker.yes" : "zdx.label.docker.no")} />
          <Line label={t("zdx.label.docker.ports")} value={form.ports.join(", ") || t("zdx.text.docker.unset")} />
          <Line label={t("zdx.label.docker.storageSection")} value={form.mounts.map((row) => `${row.source} → ${row.target}`).join("\n") || t("zdx.text.docker.unset")} />
          <Line label={t("zdx.label.docker.env")} value={form.env.map((row) => `${row.key}=${row.value}`).join("\n") || t("zdx.text.docker.unset")} />
          <Line label={t("zdx.label.docker.command")} value={form.command || t("zdx.text.docker.unset")} />
          <Line label={t("zdx.label.docker.workdir")} value={form.workdir || t("zdx.text.docker.unset")} />
        </div>
      )}
    </Drawer>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  const { token } = antdTheme.useToken();
  return (
    <div className="flex gap-3">
      <span className="w-28 shrink-0 text-xs" style={{ color: token.colorTextSecondary }}>{label}</span>
      <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{value}</span>
    </div>
  );
}

function restartLabel(t: TFunction, value: string) {
  if (value === "always") return t("zdx.label.docker.restartAlways");
  if (value === "unless-stopped") return t("zdx.label.docker.restartUnlessStopped");
  if (value === "on-failure") return t("zdx.label.docker.restartOnFailure");
  return t("zdx.label.docker.restartNo");
}

function networkLabel(t: TFunction, value: string) {
  if (value === "host") return t("zdx.label.docker.netHost");
  if (value === "none") return t("zdx.label.docker.netNone");
  return value || "bridge";
}
