import { Import, Plus, Server, Settings, SquarePen, Trash2, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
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
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const visible = endpoints.filter((endpoint) => {
    if (!needle) return true;
    const haystack = [endpoint.name, endpoint.host, endpoint.socketPath, endpoint.remoteSocket].filter(Boolean).join(" ").toLowerCase();
    return haystack.includes(needle);
  });

  return (
    <div className="flex h-full min-h-0 flex-col border-r border-border bg-background">
      <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-3">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
          <Input
            value={query}
            placeholder={t("zdx.placeholder.docker.search")}
            aria-label={t("zdx.label.docker.search")}
            className="pl-8"
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>
      <div className="flex shrink-0 gap-2 px-3 pb-2">
        <Button className="min-w-0 flex-1" onClick={onCreate}><Plus />{t("zdx.label.docker.newEndpoint")}</Button>
        <Tooltip label={t("zdx.label.docker.importContexts")}>
          <Button variant="outline" size="icon" aria-label={t("zdx.label.docker.importContexts")} onClick={onImport}><Import /></Button>
        </Tooltip>
        <Tooltip label={t("zdx.label.nav.settings")}>
          <Button variant="outline" size="icon" aria-label={t("zdx.label.nav.settings")} onClick={onSettings}><Settings /></Button>
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {endpoints.length === 0 && <p className="px-2 py-6 text-sm text-muted-foreground">{t("zdx.text.docker.emptyEndpoints")}</p>}
        {endpoints.length > 0 && visible.length === 0 && <p className="px-2 py-6 text-sm text-muted-foreground">{t("zdx.text.docker.noMatch")}</p>}
        <div className="flex flex-col gap-1">
          {visible.map((endpoint) => {
            const selected = endpoint.id === selectedId;
            const sshOff = endpoint.kind === "ssh" && !sshEnabled;
            const detail = endpointDetail(endpoint);
            return (
              <div
                key={endpoint.id}
                className={selected ? "group flex items-start gap-1 rounded-md bg-accent px-2 py-1.5" : "group flex items-start gap-1 rounded-md px-2 py-1.5 hover:bg-muted"}
              >
                <button
                  type="button"
                  className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left"
                  onClick={() => onSelect(endpoint)}
                  onDoubleClick={() => onConnect(endpoint)}
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-1">
                    <span className="truncate text-sm font-medium text-foreground">{endpoint.name}</span>
                    <span className="inline-flex h-5 items-center rounded-md border border-border bg-muted px-1.5 text-xs text-muted-foreground">{kindLabel(t, endpoint.kind)}</span>
                    {endpoint.id === connectedId && phase === "ready" && <span className="inline-flex h-5 items-center rounded-md border border-border bg-muted px-1.5 text-xs text-green-600 dark:text-green-400">{t("zdx.text.docker.ready")}</span>}
                    {endpoint.id === connectedId && phase === "connecting" && <span className="inline-flex h-5 items-center rounded-md border border-border bg-muted px-1.5 text-xs text-muted-foreground">{t("zdx.text.docker.connecting")}</span>}
                    {endpoint.id === connectedId && phase === "closed" && <span className="inline-flex h-5 items-center rounded-md border border-destructive px-1.5 text-xs text-destructive">{t("zdx.text.docker.unreachableTitle")}</span>}
                  </div>
                  {detail && <div className="truncate text-xs text-muted-foreground">{detail}</div>}
                  {sshOff && <div className="text-xs text-amber-600 dark:text-amber-400">{t("zdx.text.docker.sshOff")}</div>}
                </button>
                <div className={selected ? "flex shrink-0" : "flex shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}>
                  <Tooltip label={t("zdx.label.docker.connect")}>
                    <Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.docker.connect")} onClick={() => onConnect(endpoint)}><Server /></Button>
                  </Tooltip>
                  <Tooltip label={t("zdx.label.docker.editEndpoint")}>
                    <Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.docker.editEndpoint")} onClick={() => onEdit(endpoint)}><SquarePen /></Button>
                  </Tooltip>
                  <Tooltip label={t("zdx.label.docker.deleteEndpoint")}>
                    <Button variant="ghost" size="icon-sm" className="text-destructive" aria-label={t("zdx.label.docker.deleteEndpoint")} onClick={() => onDelete(endpoint)}><Trash2 /></Button>
                  </Tooltip>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function kindLabel(t: (key: string) => string, kind: DockerKind) {
  if (kind === "local") return t("zdx.label.docker.kindLocal");
  return t("zdx.label.docker.kindSsh");
}

function endpointDetail(endpoint: DockerEndpoint) {
  if (endpoint.kind === "local") return endpoint.socketPath || "";
  return endpoint.remoteSocket || "";
}
