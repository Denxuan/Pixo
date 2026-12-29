import WorkspaceMenu from "@/components/WorkspaceMenu";
import type { TFunction } from "i18next";
import type { DockerEndpoint, DockerKind } from "@plugins/docker/ui/types";

export default function EndpointList({
  endpoints,
  onConnect,
  onCreate,
  onEdit,
  onDelete,
  onImport,
  onSettings,
}: {
  endpoints: DockerEndpoint[];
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
  const [list, setList] = useState(() => {
    try { return localStorage.getItem("pixo-docker-list") === "true"; } catch { return false; }
  });
  const [kind,setKind] = useState<"all" | DockerKind>("all");
  const needle = query.trim().toLowerCase();
  const visible = endpoints.filter((endpoint) => {
    if (kind !== "all" && endpoint.kind !== kind) return false;
    if (!needle) return true;
    const haystack = [endpoint.name, endpoint.host, endpoint.socketPath, endpoint.remoteSocket].filter(Boolean).join(" ").toLowerCase();
    return haystack.includes(needle);
  });

  return (
    <WorkspaceMenu storageKey="docker-endpoints" toggleLabel={t("zdx.label.docker.toggleSidebar")} label={t("zdx.label.docker.backToEndpoints")} items={
      (["all","local","ssh"] as const).map(id => ({
        id, label:id === "all" ? t("zdx.label.docker.backToEndpoints") : kindLabel(t,id),
        count:endpoints.filter(item => id === "all" || item.kind === id).length,
        selected:kind === id, select:() => setKind(id)
      }))
    }>
      <div className="flex shrink-0 flex-wrap items-center gap-2 pb-3">
        <Input
          allowClear
          className="min-w-48 max-w-sm flex-1"
          prefix={<SearchOutlined />}
          value={query}
          placeholder={t("zdx.placeholder.docker.search")}
          aria-label={t("zdx.label.docker.search")}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Segmented aria-label={t("zdx.label.docker.viewMode")} value={list ? "rows" : "cards"}
          options={["cards", "rows"].map(value => ({ value, label: t("zdx.label.docker." + value) }))}
          onChange={value => {
            setList(value === "rows");
            try { localStorage.setItem("pixo-docker-list", String(value === "rows")); } catch { /* Session only. */ }
          }} />
        <span className="flex-1" />
        <Button type="primary" icon={<PlusOutlined />} onClick={onCreate}>{t("zdx.label.docker.newEndpoint")}</Button>
        <Tooltip title={t("zdx.label.docker.importContexts")}>
          <Button icon={<ImportOutlined />} aria-label={t("zdx.label.docker.importContexts")} onClick={onImport} />
        </Tooltip>
        <Tooltip title={t("zdx.label.nav.settings")}>
          <Button icon={<SettingOutlined />} aria-label={t("zdx.label.nav.settings")} onClick={onSettings} />
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {endpoints.length === 0 && (
          <div className="py-6"><Typography.Text type="secondary">{t("zdx.text.docker.emptyEndpoints")}</Typography.Text></div>
        )}
        {endpoints.length > 0 && visible.length === 0 && (
          <div className="py-6"><Typography.Text type="secondary">{t("zdx.text.docker.noMatch")}</Typography.Text></div>
        )}
        <div className={list ? "grid grid-cols-1 gap-1" : "grid gap-2"} style={list ? undefined : cardGrid}>
          {visible.map((endpoint) => (
            <EndpointCard
              key={endpoint.id}
              list={list}
              endpoint={endpoint}
              token={token}
              t={t}
              onConnect={onConnect}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          ))}
        </div>
      </div>
    </WorkspaceMenu>
  );
}

const cardGrid = { gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 268px), 1fr))" };

function EndpointCard({
  list,
  endpoint,
  token,
  t,
  onConnect,
  onEdit,
  onDelete,
}: {
  list:boolean;
  endpoint: DockerEndpoint;
  token: { colorBgContainer: string; colorBorderSecondary: string; colorText: string; colorTextSecondary: string; colorTextTertiary: string; colorFillQuaternary: string; borderRadius: number; borderRadiusLG: number };
  t: TFunction;
  onConnect: (endpoint: DockerEndpoint) => void;
  onEdit: (endpoint: DockerEndpoint) => void;
  onDelete: (endpoint: DockerEndpoint) => void;
}) {
  const [hot, setHot] = useState(false);
  const detail = endpointDetail(endpoint);
  const subtitle = [kindLabel(t, endpoint.kind), detail].filter(Boolean).join(" · ");
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={endpoint.name}
      className={list ? "relative flex cursor-pointer items-center gap-3 px-3 py-3 text-left" : "pixo-home-card relative flex cursor-pointer flex-col items-start gap-3 p-4 text-left"}
      style={{ background: hot ? token.colorFillQuaternary : token.colorBgContainer, border: list ? undefined : "1px solid "+token.colorBorderSecondary, borderBottom:"1px solid "+token.colorBorderSecondary, borderRadius: list ? 0 : token.borderRadiusLG }}
      onClick={() => onConnect(endpoint)}
      onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        onConnect(endpoint);
      } }}
      onMouseEnter={() => setHot(true)}
      onMouseLeave={() => setHot(false)}
      onFocus={() => setHot(true)}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setHot(false);
      }}
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center text-base" style={{ borderRadius: token.borderRadius, background: endpoint.kind === "local" ? "#2694f01a" : "#18ad901a", color: endpoint.kind === "local" ? "#328ddd" : "#1aa38d" }}>
        <CloudServerOutlined />
      </div>
      <div className={list ? "min-w-0 flex-1 pr-14" : "w-full min-w-0"}>
        <div className="truncate text-sm leading-5 font-medium" style={{ color: token.colorText }}>{endpoint.name}</div>
        <div className="truncate text-xs leading-4" style={{ color: token.colorTextSecondary }}>{subtitle}</div>
      </div>
      <div
        className={list ? "absolute inset-y-0 right-0 flex items-center pr-1.5" : "absolute right-3 top-4 flex items-center"}
        style={{ opacity: hot ? 1 : 0.65 }}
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

function kindLabel(t: TFunction, kind: DockerKind) {
  if (kind === "local") return t("zdx.label.docker.kindLocal");
  return t("zdx.label.docker.kindSsh");
}

function endpointDetail(endpoint: DockerEndpoint) {
  if (endpoint.kind === "local") return endpoint.socketPath || "";
  return endpoint.remoteSocket || "";
}
