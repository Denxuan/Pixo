import type { TFunction } from "i18next";
import type { DragEvent } from "react";

import type { SshHost } from "@/types/ssh";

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
  openIds?: number[];
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [dragId, setDragId] = useState<number | null>(null);
  const [list, setList] = useState(() => {
    try { return localStorage.getItem("pixo-ssh-list") === "true"; } catch { return false; }
  });
  const needle = query.trim().toLocaleLowerCase();
  const visible = hosts.filter((host) => {
    if (!needle) return true;
    return [host.name, host.groupName ?? "", host.host, host.username, host.note ?? ""].some((value) => value.toLocaleLowerCase().includes(needle));
  });
  const groups = new Map<string, SshHost[]>();
  for (const host of visible) {
    const key = host.groupName ?? "";
    const list = groups.get(key) ?? [];
    list.push(host);
    groups.set(key, list);
  }
  const sections = [...groups.entries()].sort((left, right) => left[0].localeCompare(right[0]));

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 pb-3 pt-4">
        <Input
          allowClear
          className="min-w-48 max-w-sm flex-1"
          aria-label={t("zdx.label.ssh.search")}
          placeholder={t("zdx.placeholder.ssh.search")}
          prefix={<SearchOutlined />}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
        <Segmented aria-label={t("zdx.label.ssh.viewMode")} value={list ? "rows" : "cards"}
          options={["cards", "rows"].map(value => ({ value, label: t("zdx.label.ssh." + value) }))}
          onChange={value => {
            setList(value === "rows");
            try { localStorage.setItem("pixo-ssh-list", String(value === "rows")); } catch { /* Session only. */ }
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
          <section key={group || "ungrouped"} className="mb-4">
            <div className="px-0.5 pb-1.5 text-xs font-semibold" style={{ color: token.colorTextSecondary }}>{group || t("zdx.text.ssh.ungrouped")}</div>
            <div className={list ? "grid grid-cols-1 gap-1" : "grid gap-2"} style={list ? undefined : cardGrid}>
            {items.map((host) => (
              <HostCard
                key={host.id}
                host={host}
                token={token}
                t={t}
                openCount={openIds.filter((id) => id === host.id).length}
                draggable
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
                  if (!Number.isInteger(from) || from === host.id) return;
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
  );
}

function HostCard({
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
  const [hot, setHot] = useState(false);
  const sessionLabel = openCount > 0 ? t("zdx.text.ssh.openSession", { count: openCount }) : "";
  const subtitle = [
    `${host.username}@${host.host}:${host.port}`,
    (host.jumps?.length ?? 0) > 0 ? t("zdx.text.ssh.viaJump", { count: host.jumps.length }) : "",
    host.note ?? "",
  ].filter(Boolean).join(" · ");
  return (
    <div
      role="button"
      aria-label={sessionLabel ? `${host.name}. ${sessionLabel}` : host.name}
      tabIndex={0}
      draggable={draggable}
      className="pixo-home-card relative flex cursor-pointer items-center gap-2.5 px-3 py-2.5 text-left focus-visible:ring-2"
      style={{ background: token.colorBgContainer, border: `1px solid ${token.colorBorderSecondary}`, borderRadius: token.borderRadiusLG, opacity: dragging ? 0.55 : 1 }}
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
      <div className="flex h-9 w-9 shrink-0 items-center justify-center text-base" style={{ borderRadius: token.borderRadius, background: token.colorFillQuaternary, color: token.colorTextSecondary }}>
        <HostMark name={host.icon} />
      </div>
      <div className="min-w-0 flex-1 pr-12">
        <div className="flex min-w-0 items-center gap-2">
          <div className="truncate text-sm leading-5 font-medium" style={{ color: token.colorText }}>{host.name}</div>
          {sessionLabel && (
            <span className="inline-flex shrink-0 items-center gap-1 text-xs leading-4" style={{ color: token.colorSuccess }}>
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: token.colorSuccess }} aria-hidden="true" />
              {sessionLabel}
            </span>
          )}
        </div>
        <div className="truncate text-xs leading-4" style={{ color: token.colorTextTertiary }}>{subtitle}</div>
      </div>
      <div
        className="absolute inset-y-0 right-0 flex items-center pr-1.5"
        style={{ opacity: hot ? 1 : 0.65 }}
        onClick={(event) => event.stopPropagation()}
      >
        <Tooltip title={t("zdx.label.ssh.editHost")}>
          <Button type="text" size="small" aria-label={t("zdx.label.ssh.editHost")} icon={<EditOutlined />} onClick={() => onEdit(host)} />
        </Tooltip>
        <Popconfirm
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
