import type { TFunction } from "i18next";
import type { DragEvent } from "react";

import { readRecentHosts } from "@plugins/ssh/ui/lib/sshSessions";
import { sshEndpoint } from "@plugins/ssh/ui/lib/sshTabs";
import type { SshHost } from "@plugins/ssh/ui/types";

export default function HostList({
  hosts,
  query,
  onQuery,
  onConnect,
  onEdit,
  onDelete,
  onCreate,
  onImport,
  onSettings,
  onReorder,
  onResume,
  openIds = [],
}: {
  hosts: SshHost[];
  query: string;
  onQuery: (query: string) => void;
  onConnect: (host: SshHost) => void;
  onEdit: (host: SshHost) => void;
  onDelete: (host: SshHost) => void;
  onCreate: () => void;
  onImport: () => void;
  onSettings: () => void;
  onReorder: (ids: number[]) => void;
  onResume?: () => void;
  openIds?: number[];
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [dragId, setDragId] = useState<number | null>(null);
  const [mode, setMode] = useState(() => {
    try {
      const value = localStorage.getItem("pixo-ssh-list");
      return value === "false" ? "cards" : value === "tree" ? "tree" : "rows";
    } catch { return "rows"; }
  });
  const list = mode !== "cards";
  const [filter, setFilter] = useState("allHosts");
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [sidebar, setSidebar] = useState(true);
  const recent = readRecentHosts();
  const groupsByName = [...new Set(hosts.map(host => host.groupName || ""))].sort();
  const filters = ["allHosts", "recentHosts", "liveHosts", ...groupsByName.map(name => "/" + name)];
  const scope = filters.includes(filter) ? filter : "allHosts";
  const needle = query.trim().toLocaleLowerCase();
  const visible = hosts.filter((host) => {
    if (scope === "liveHosts" && !openIds.includes(host.id)) return false;
    if (scope === "recentHosts" && !recent.includes(host.id)) return false;
    if (scope.startsWith("/") && scope.slice(1) !== (host.groupName || "")) return false;
    if (!needle) return true;
    return [host.name, host.groupName ?? "", host.host, host.username, host.note ?? ""].some((value) => value.toLocaleLowerCase().includes(needle));
  });
  if (scope === "recentHosts") visible.sort((a,b) => recent.indexOf(a.id) - recent.indexOf(b.id));
  const groups = new Map<string, SshHost[]>();
  for (const host of visible) {
    const key = scope === "recentHosts" ? "" : host.groupName ?? "";
    const list = groups.get(key) ?? [];
    list.push(host);
    groups.set(key, list);
  }
  const sections = [...groups.entries()].sort((left, right) => left[0].localeCompare(right[0]));

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1">
      {sidebar && <aside className="w-[19%] max-w-52 shrink-0 overflow-auto px-2 py-4" style={{ background: token.colorFillQuaternary, borderRight: "1px solid " + token.colorBorderSecondary }}>
        {filters.map((key, index) => (
          <div key={key}>
            {index === 3 && <div className="mb-2 mt-6 px-3 text-xs" style={{color: token.colorTextSecondary}}>{t("zdx.label.ssh.group")}</div>}
            <Button block type="text" aria-pressed={scope === key} onClick={() => setFilter(key)}
              style={{ justifyContent: "start", marginBottom: 3, background: scope === key ? token.colorPrimaryBg : undefined, color: scope === key ? token.colorPrimary : undefined }}
              icon={index === 0 ? <CloudServerOutlined /> : index === 1 ? <ReloadOutlined /> : index === 2 ? <DesktopOutlined /> : <FolderOutlined />}>
              <span className="truncate">{key.startsWith("/") ? key.slice(1) || t("zdx.text.ssh.ungrouped") : t("zdx.label.ssh." + key)}</span>
            </Button>
          </div>
        ))}
      </aside>}
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 pb-3 pt-4">
        <Button type="text" aria-label={t("zdx.label.ssh.showGroups")} aria-pressed={sidebar} icon={<FolderOutlined />} onClick={() => setSidebar(!sidebar)} />
        {onResume && <Button onClick={onResume}>{t("zdx.label.ssh.activeTabs")}</Button>}
        <Input
          allowClear
          className="min-w-36 max-w-sm flex-1"
          aria-label={t("zdx.label.ssh.search")}
          placeholder={t("zdx.placeholder.ssh.search")}
          prefix={<SearchOutlined />}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
        <Segmented aria-label={t("zdx.label.ssh.viewMode")} value={mode}
          options={["rows", "cards", "tree"].map(value => ({ value, label: t("zdx.label.ssh." + value) }))}
          onChange={value => {
            setMode(value);
            try { localStorage.setItem("pixo-ssh-list", value === "tree" ? value : String(value === "rows")); } catch { /* Session only. */ }
          }} />
        <span className="flex-1" />
        <Button type="primary" icon={<PlusOutlined />} onClick={onCreate}>{t("zdx.label.ssh.newHost")}</Button>
        <Tooltip title={t("zdx.label.ssh.importConfig")}>
          <Button aria-label={t("zdx.label.ssh.importConfig")} icon={<ImportOutlined />} onClick={onImport} />
        </Tooltip>
        <Tooltip title={t("zdx.label.nav.settings")}>
          <Button aria-label={t("zdx.label.nav.settings")} icon={<SettingOutlined />} onClick={onSettings} />
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-5 pb-4" aria-label={t("zdx.label.ssh.hosts")}>
        {visible.length === 0 && (
          <div className="py-6">
            <Typography.Text type="secondary">{hosts.length === 0 ? t("zdx.text.ssh.emptyHosts") : t("zdx.text.ssh.noMatch")}</Typography.Text>
          </div>
        )}
        {sections.map(([group, items]) => (
          <section key={group} className="mb-4">
            <button type="button" className="mb-2 flex cursor-pointer items-center gap-2 border-0 bg-transparent py-1 text-xs font-semibold"
              style={{ color: token.colorTextSecondary }} aria-expanded={!collapsed.includes(group)}
              onClick={() => setCollapsed(old => old.includes(group) ? old.filter(name => name !== group) : [...old, group])}>
              {collapsed.includes(group) ? "▸" : "▾"} {scope === "recentHosts" ? t("zdx.label.ssh.recentHosts") : group || t("zdx.text.ssh.ungrouped")} · {items.length}
            </button>
            <div className={list ? "grid grid-cols-1" : "grid gap-3"} style={{...(!list ? cardGrid : {}), display: collapsed.includes(group) ? "none" : "grid", paddingLeft: mode === "tree" ? 16 : 0, borderLeft:mode === "tree" ? "1px solid " + token.colorBorderSecondary : undefined}}>
            {items.map((host) => (
              <HostCard
                key={host.id}
                host={host}
                token={token}
                t={t}
                openCount={openIds.filter((id) => id === host.id).length}
                mode={mode}
                draggable={!needle && scope !== "liveHosts" && scope !== "recentHosts"}
                dragging={dragId === host.id}
                onConnect={onConnect}
                onEdit={onEdit}
                onDelete={onDelete}
                onDragStart={(event) => {
                  if (event.target instanceof Element && event.target.closest("button")) {
                    event.preventDefault();
                    return;
                  }
                  event.dataTransfer.setData("text/plain", String(host.id));
                  event.dataTransfer.effectAllowed = "move";
                  setDragId(host.id);
                }}
                onDragEnd={() => setDragId(null)}
                onDragOver={(event) => {
                  if (dragId && dragId !== host.id) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const from = Number(event.dataTransfer.getData("text/plain"));
                  if (from !== dragId || !Number.isInteger(from) || from === host.id) return;
                  const ids = items.map((item) => item.id);
                  const fromIndex = ids.indexOf(from);
                  const toIndex = ids.indexOf(host.id);
                  if (fromIndex < 0 || toIndex < 0) return;
                  ids.splice(fromIndex, 1);
                  ids.splice(toIndex, 0, from);
                  onReorder(ids);
                  setDragId(null);
                }}
              />
            ))}
            </div>
          </section>
        ))}
      </div>
    </div>
    </div>
  );
}

function HostCard({
  mode,
  host,
  token,
  t,
  openCount = 0,
  draggable = false,
  dragging = false,
  onConnect,
  onEdit,
  onDelete,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: {
  mode: string;
  host: SshHost;
  token: { colorBgContainer: string; colorBorderSecondary: string; colorSuccess: string; colorText: string; colorTextSecondary: string; colorTextTertiary: string; colorFillQuaternary: string; borderRadius: number; borderRadiusLG: number };
  t: TFunction;
  openCount?: number;
  draggable?: boolean;
  dragging?: boolean;
  onConnect: (host: SshHost) => void;
  onEdit: (host: SshHost) => void;
  onDelete: (host: SshHost) => void;
  onDragStart?: (event: DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  onDragOver?: (event: DragEvent<HTMLDivElement>) => void;
  onDrop?: (event: DragEvent<HTMLDivElement>) => void;
}) {
  const { i18n } = useTranslation();
  const [confirm, setConfirm] = useState(false);
  const accent = hostAccent(host.id);
  const [hot, setHot] = useState(false);
  const sessionLabel = openCount > 0 ? t("zdx.text.ssh.openSession", { count: openCount }) : "";
  const subtitle = [
    `${host.username}@${host.host}:${host.port}`,
    (host.jumps?.length ?? 0) > 0 ? t("zdx.text.ssh.viaJump", { count: host.jumps.length }) : "",
    host.note ?? "",
  ].filter(Boolean).join(" · ");
  return (
    <Dropdown trigger={["contextMenu"]} menu={{ items: [
      {key:"connect", label:t("zdx.label.ssh.connect"), onClick:() => onConnect(host)},
      {key:"copy", label:t("zdx.label.ssh.copyConnection"), onClick:() => void navigator.clipboard.writeText(sshEndpoint(host))},
      {key:"edit", label:t("zdx.label.ssh.editHost"), onClick:() => onEdit(host)},
      {key:"delete", danger:true, label:t("zdx.label.ssh.deleteHost"), onClick:() => setConfirm(true)},
    ]}}>
    <div
      role="button"
      aria-label={sessionLabel ? `${host.name}. ${sessionLabel}` : host.name}
      title={mode === "tree" ? subtitle : undefined}
      tabIndex={0}
      draggable={draggable}
      className="relative flex cursor-pointer items-center gap-2.5 px-3 text-left focus-visible:ring-2"
      style={{ paddingBlock: mode === "tree" ? 4 : mode === "cards" ? 16 : 10, background: hot ? token.colorFillQuaternary : mode === "cards" ? token.colorBgContainer : undefined, border: mode === "cards" ? "1px solid " + token.colorBorderSecondary : undefined, borderBottom: "1px solid " + token.colorBorderSecondary, borderRadius: mode === "cards" ? token.borderRadiusLG : 0, opacity: dragging ? 0.55 : 1 }}
      onClick={() => onConnect(host)}
      onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        onConnect(host);
      } }}
      onMouseEnter={() => setHot(true)}
      onMouseLeave={() => setHot(false)}
      onFocus={() => setHot(true)}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setHot(false);
      }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div className="flex h-9 w-9 shrink-0 items-center justify-center text-base" style={{ width:mode === "tree" ? 24 : 36, height:mode === "tree" ? 24 : 36, borderRadius: token.borderRadius, background: accent + "1c", color: accent }}>
        <HostMark name={host.icon} />
      </div>
      <div className="min-w-0 flex-1 pr-14">
        <div className="flex min-w-0 items-center gap-2">
          <div className="truncate text-sm leading-5 font-medium" style={{ color: token.colorText }}>{host.name}</div>
          {sessionLabel && (
            <span className="inline-flex shrink-0 items-center gap-1 text-xs leading-4" style={{ color: token.colorSuccess }}>
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: token.colorSuccess }} aria-hidden="true" />
              {sessionLabel}
            </span>
          )}
        </div>
        {mode !== "tree" && <div className="truncate text-xs leading-4" title={subtitle} style={{ color: token.colorTextSecondary }}>{subtitle}</div>}
      </div>
      {mode === "rows" && host.lastUsedAt > 0 && <span className="mr-14 shrink-0 text-xs" style={{color: token.colorTextSecondary}} title={t("zdx.label.ssh.lastAccess")}>
        {new Date(host.lastUsedAt < 1e12 ? host.lastUsedAt * 1000 : host.lastUsedAt).toLocaleString(i18n.language, {month:"short", day:"numeric", hour:"2-digit", minute:"2-digit"})}
      </span>}
      <div
        className="absolute inset-y-0 right-0 flex items-center pr-1.5"
        style={{ opacity: hot ? 1 : 0.65 }}
        onClick={(event) => event.stopPropagation()}
      >
        <Tooltip title={t("zdx.label.ssh.editHost")}>
          <Button type="text" size="small" aria-label={t("zdx.label.ssh.editHost")} icon={<EditOutlined />} onClick={() => onEdit(host)} />
        </Tooltip>
        <Popconfirm open={confirm} onOpenChange={setConfirm}
          title={t("zdx.text.ssh.deleteConfirm", { name: host.name })}
          okText={t("zdx.label.ssh.deleteHost")}
          cancelText={t("zdx.label.ssh.cancel")}
          okButtonProps={{ danger: true }}
          onConfirm={() => onDelete(host)}
        >
          <Button type="text" size="small" danger aria-label={t("zdx.label.ssh.deleteHost")} icon={<DeleteOutlined />} onClick={(event) => event.stopPropagation()} />
        </Popconfirm>
      </div>
    </div>
    </Dropdown>
  );
}

const cardGrid = { gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 268px), 1fr))" };

function HostMark({ name }: { name?: string | null }) {
  if (name === "cloud") return <CloudOutlined />;
  if (name === "database") return <DatabaseOutlined />;
  if (name === "code") return <CodeOutlined />;
  if (name === "desktop") return <DesktopOutlined />;
  return <CloudServerOutlined />;
}


function hostAccent(id: number) {
  try { return localStorage.getItem("pixo-ssh-color-" + id) || "#6292dc"; }
  catch { return "#6292dc"; }
}
