import type { DockerEndpoint, DockerKind } from "@plugins/docker/ui/types";

export default function EndpointList({
  endpoints,
  connectedId,
  sshEnabled,
  phase,
  onConnect,
  onCreate,
  onEdit,
  onDelete,
  onImport,
  onSettings,
}: {
  endpoints: DockerEndpoint[];
  connectedId: number | null;
  sshEnabled: boolean;
  phase: string;
  onConnect: (endpoint: DockerEndpoint) => void;
  onCreate: () => void;
  onEdit: (endpoint: DockerEndpoint) => void;
  onDelete: (endpoint: DockerEndpoint) => void;
  onImport: () => void;
  onSettings: () => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const visible = endpoints.filter((endpoint) => {
    if (!needle) return true;
    const haystack = [endpoint.name, endpoint.host, endpoint.socketPath, endpoint.remoteSocket].filter(Boolean).join(" ").toLowerCase();
    return haystack.includes(needle);
  });

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pb-3 pt-4">
        <Input
          allowClear
          className="min-w-48 max-w-sm flex-1"
          value={query}
          placeholder={t("zdx.placeholder.docker.search")}
          aria-label={t("zdx.label.docker.search")}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Button type="primary" icon={<PlusOutlined />} onClick={onCreate}>{t("zdx.label.docker.newEndpoint")}</Button>
        <Tooltip title={t("zdx.label.docker.importContexts")}>
          <Button icon={<ImportOutlined />} aria-label={t("zdx.label.docker.importContexts")} onClick={onImport} />
        </Tooltip>
        <Tooltip title={t("zdx.label.nav.settings")}>
          <Button icon={<SettingOutlined />} aria-label={t("zdx.label.nav.settings")} onClick={onSettings} />
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {endpoints.length === 0 && (
          <div className="py-6"><Typography.Text type="secondary">{t("zdx.text.docker.emptyEndpoints")}</Typography.Text></div>
        )}
        {endpoints.length > 0 && visible.length === 0 && (
          <div className="py-6"><Typography.Text type="secondary">{t("zdx.text.docker.noMatch")}</Typography.Text></div>
        )}
        <div className="grid gap-2" style={cardGrid}>
          {visible.map((endpoint) => (
            <EndpointCard
              key={endpoint.id}
              endpoint={endpoint}
              live={endpoint.id === connectedId}
              phase={phase}
              sshOff={endpoint.kind === "ssh" && !sshEnabled}
              token={token}
              t={t}
              onConnect={onConnect}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

const cardGrid = { gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" };

function EndpointCard({
  endpoint,
  live,
  phase,
  sshOff,
  token,
  t,
  onConnect,
  onEdit,
  onDelete,
}: {
  endpoint: DockerEndpoint;
  live: boolean;
  phase: string;
  sshOff: boolean;
  token: { colorBgElevated: string; colorPrimary: string; colorText: string; colorTextTertiary: string; colorWarning: string; colorFillQuaternary: string; colorFillSecondary: string; colorSuccess: string; colorError: string };
  t: (key: string, options?: Record<string, unknown>) => string;
  onConnect: (endpoint: DockerEndpoint) => void;
  onEdit: (endpoint: DockerEndpoint) => void;
  onDelete: (endpoint: DockerEndpoint) => void;
}) {
  const [hot, setHot] = useState(false);
  const detail = endpointDetail(endpoint);
  const subtitle = [kindLabel(t, endpoint.kind), detail].filter(Boolean).join(" · ");
  const status = sshOff ? t("zdx.text.docker.sshOff") : live ? phaseText(t, phase) : "";
  const dot = sshOff || (live && phase !== "ready" && phase !== "closed")
    ? token.colorWarning
    : phase === "closed"
      ? token.colorError
      : token.colorSuccess;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={endpoint.name}
      className="relative flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left outline-none"
      style={{ background: hot ? token.colorFillSecondary : token.colorFillQuaternary }}
      onClick={() => onConnect(endpoint)}
      onKeyDown={(event) => { if (event.key === "Enter") onConnect(endpoint); }}
      onMouseEnter={() => setHot(true)}
      onMouseLeave={() => setHot(false)}
      onFocus={() => setHot(true)}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setHot(false);
      }}
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-base" style={{ background: token.colorBgElevated, color: token.colorPrimary }}>
        <CloudServerOutlined />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm leading-5 font-medium" style={{ color: token.colorText }}>{endpoint.name}</div>
        <div className="truncate text-xs leading-4" style={{ color: token.colorTextTertiary }}>{subtitle}</div>
      </div>
      {status && (
        <Tooltip title={status}>
          <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: dot }} aria-label={status} />
        </Tooltip>
      )}
      <div
        className="absolute inset-y-0 right-0 flex items-center pr-1.5"
        style={{ opacity: hot ? 1 : 0, pointerEvents: hot ? "auto" : "none", background: token.colorFillSecondary }}
        onClick={(event) => event.stopPropagation()}
      >
        <Tooltip title={t("zdx.label.docker.editEndpoint")}>
          <Button type="text" size="small" aria-label={t("zdx.label.docker.editEndpoint")} icon={<EditOutlined />} onClick={() => onEdit(endpoint)} />
        </Tooltip>
        <Tooltip title={t("zdx.label.docker.deleteEndpoint")}>
          <Button type="text" size="small" danger aria-label={t("zdx.label.docker.deleteEndpoint")} icon={<DeleteOutlined />} onClick={() => onDelete(endpoint)} />
        </Tooltip>
      </div>
    </div>
  );
}

function phaseText(t: (key: string) => string, phase: string) {
  if (phase === "ready") return t("zdx.text.docker.ready");
  if (phase === "closed") return t("zdx.text.docker.unreachableTitle");
  if (phase === "connecting") return t("zdx.text.docker.connecting");
  return "";
}

function kindLabel(t: (key: string) => string, kind: DockerKind) {
  if (kind === "local") return t("zdx.label.docker.kindLocal");
  return t("zdx.label.docker.kindSsh");
}

function endpointDetail(endpoint: DockerEndpoint) {
  if (endpoint.kind === "local") return endpoint.socketPath || "";
  return endpoint.remoteSocket || "";
}
