import type { DockerEndpoint, DockerKind } from "@plugins/docker/ui/types";

export default function EndpointList({
  endpoints,
  selectedId,
  connectedId,
  sshEnabled,
  phase,
  onSelect,
  onConnect,
  onCreate,
  onEdit,
  onDelete,
  onImport,
  onSettings,
}: {
  endpoints: DockerEndpoint[];
  selectedId: number | null;
  connectedId: number | null;
  sshEnabled: boolean;
  phase: string;
  onSelect: (endpoint: DockerEndpoint) => void;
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((endpoint) => {
            const selected = endpoint.id === selectedId;
            const sshOff = endpoint.kind === "ssh" && !sshEnabled;
            const detail = endpointDetail(endpoint);
            const live = endpoint.id === connectedId;
            return (
              <div
                key={endpoint.id}
                role="button"
                tabIndex={0}
                aria-label={endpoint.name}
                className="group flex h-full cursor-pointer flex-col gap-3 rounded-xl p-3 text-left outline-none"
                style={{ background: token.colorBgElevated, boxShadow: `inset 0 0 0 1px ${selected ? token.colorPrimary : token.colorBorderSecondary}` }}
                onClick={() => { onSelect(endpoint); onConnect(endpoint); }}
                onKeyDown={(event) => { if (event.key === "Enter") { onSelect(endpoint); onConnect(endpoint); } }}
              >
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-lg" style={{ background: token.colorFillQuaternary, color: token.colorPrimary }}>
                    <CloudServerOutlined />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium" style={{ color: token.colorText }}>{endpoint.name}</div>
                    {detail && <div className="truncate text-xs" style={{ color: token.colorTextTertiary }}>{detail}</div>}
                  </div>
                  <div className="flex shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" onClick={(event) => event.stopPropagation()}>
                    <Tooltip title={t("zdx.label.docker.editEndpoint")}>
                      <Button type="text" size="small" aria-label={t("zdx.label.docker.editEndpoint")} icon={<EditOutlined />} onClick={() => onEdit(endpoint)} />
                    </Tooltip>
                    <Tooltip title={t("zdx.label.docker.deleteEndpoint")}>
                      <Button type="text" size="small" danger aria-label={t("zdx.label.docker.deleteEndpoint")} icon={<DeleteOutlined />} onClick={() => onDelete(endpoint)} />
                    </Tooltip>
                  </div>
                </div>
                <div className="mt-auto flex flex-wrap items-center gap-1">
                  <Tag style={badgeStyle}>{kindLabel(t, endpoint.kind)}</Tag>
                  {live && phase === "ready" && <Tag color="success" style={badgeStyle}>{t("zdx.text.docker.ready")}</Tag>}
                  {live && phase === "connecting" && <Tag style={badgeStyle}>{t("zdx.text.docker.connecting")}</Tag>}
                  {live && phase === "closed" && <Tag color="error" style={badgeStyle}>{t("zdx.text.docker.unreachableTitle")}</Tag>}
                </div>
                {sshOff && <div className="text-xs" style={{ color: token.colorWarning }}>{t("zdx.text.docker.sshOff")}</div>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const badgeStyle = { margin: 0, fontSize: 12, lineHeight: "16px", paddingInline: 6 };

function kindLabel(t: (key: string) => string, kind: DockerKind) {
  if (kind === "local") return t("zdx.label.docker.kindLocal");
  return t("zdx.label.docker.kindSsh");
}

function endpointDetail(endpoint: DockerEndpoint) {
  if (endpoint.kind === "local") return endpoint.socketPath || "";
  return endpoint.remoteSocket || "";
}
