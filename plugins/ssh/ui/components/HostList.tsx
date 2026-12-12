import type { DragEvent } from "react";

import type { SshHost } from "@/types/ssh";

export default function HostList({
  hosts,
  query,
  selectedId,
  onQuery,
  onSelect,
  onConnect,
  onEdit,
  onDelete,
  onCreate,
  onImport,
  onSettings,
  onReorder,
  phases = {},
}: {
  hosts: SshHost[];
  query: string;
  selectedId: number | null;
  onQuery: (query: string) => void;
  onSelect: (id: number) => void;
  onConnect: (host: SshHost) => void;
  onEdit: (host: SshHost) => void;
  onDelete: (host: SshHost) => void;
  onCreate: () => void;
  onImport: () => void;
  onSettings: () => void;
  onReorder: (ids: number[]) => void;
  phases?: Record<number, string>;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [dragId, setDragId] = useState<number | null>(null);
  const needle = query.trim().toLocaleLowerCase();
  const visible = hosts.filter((host) => {
    if (!needle) return true;
    return [host.name, host.groupName ?? "", host.host, host.username, host.note ?? ""].some((value) => value.toLocaleLowerCase().includes(needle));
  });
  const recent = needle ? [] : [...hosts].filter((host) => host.lastUsedAt > 0).sort((left, right) => right.lastUsedAt - left.lastUsedAt || right.id - left.id).slice(0, 6);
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
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 pb-3 pt-4">
        <Input
          allowClear
          className="min-w-48 max-w-sm flex-1"
          aria-label={t("zdx.label.ssh.search")}
          placeholder={t("zdx.placeholder.ssh.search")}
          prefix={<SearchOutlined />}
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
        <Button type="primary" icon={<PlusOutlined />} onClick={onCreate}>{t("zdx.label.ssh.newHost")}</Button>
        <Tooltip title={t("zdx.label.ssh.importConfig")}>
          <Button aria-label={t("zdx.label.ssh.importConfig")} icon={<ImportOutlined />} onClick={onImport} />
        </Tooltip>
        <Tooltip title={t("zdx.label.nav.settings")}>
          <Button aria-label={t("zdx.label.nav.settings")} icon={<SettingOutlined />} onClick={onSettings} />
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-4" aria-label={t("zdx.label.ssh.hosts")}>
        {visible.length === 0 && (
          <div className="py-6">
            <Typography.Text type="secondary">{hosts.length === 0 ? t("zdx.text.ssh.emptyHosts") : t("zdx.text.ssh.noMatch")}</Typography.Text>
          </div>
        )}
        {recent.length > 0 && (
          <section className="mb-5">
            <div className="pb-2 text-xs" style={{ color: token.colorTextSecondary }}>{t("zdx.label.ssh.recent")}</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {recent.map((host) => (
                <HostCard key={`recent-${host.id}`} host={host} selected={host.id === selectedId} phase={phases[host.id]} token={token} t={t} onSelect={onSelect} onConnect={onConnect} onEdit={onEdit} onDelete={onDelete} />
              ))}
            </div>
          </section>
        )}
        {sections.map(([group, items]) => (
          <section key={group || "ungrouped"} className="mb-5">
            <div className="pb-2 text-xs" style={{ color: token.colorTextSecondary }}>{group || t("zdx.text.ssh.ungrouped")}</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((host) => (
              <HostCard
                key={host.id}
                host={host}
                selected={host.id === selectedId}
                phase={phases[host.id]}
                token={token}
                t={t}
                draggable
                dragging={dragId === host.id}
                onSelect={onSelect}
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
  selected,
  phase,
  token,
  t,
  draggable = false,
  dragging = false,
  onSelect,
  onConnect,
  onEdit,
  onDelete,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: {
  host: SshHost;
  selected: boolean;
  phase?: string;
  token: { colorBgElevated: string; colorBorderSecondary: string; colorPrimary: string; colorText: string; colorTextTertiary: string; colorFillQuaternary: string };
  t: (key: string, options?: Record<string, unknown>) => string;
  draggable?: boolean;
  dragging?: boolean;
  onSelect: (id: number) => void;
  onConnect: (host: SshHost) => void;
  onEdit: (host: SshHost) => void;
  onDelete: (host: SshHost) => void;
  onDragStart?: (event: DragEvent<HTMLDivElement>) => void;
  onDragEnd?: () => void;
  onDragOver?: (event: DragEvent<HTMLDivElement>) => void;
  onDrop?: (event: DragEvent<HTMLDivElement>) => void;
}) {
  const status = phaseText(t, phase);
  return (
    <div
      role="button"
      aria-label={host.name}
      tabIndex={0}
      draggable={draggable}
      className="group flex h-full cursor-pointer flex-col gap-3 rounded-xl p-3 text-left outline-none"
      style={{ background: token.colorBgElevated, boxShadow: `inset 0 0 0 1px ${selected ? token.colorPrimary : token.colorBorderSecondary}`, opacity: dragging ? 0.55 : 1 }}
      onClick={() => { onSelect(host.id); onConnect(host); }}
      onKeyDown={(event) => {
        if (event.key === "Enter") { onSelect(host.id); onConnect(host); }
      }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-lg" style={{ background: token.colorFillQuaternary, color: token.colorPrimary }}>
          <HostMark name={host.icon} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium" style={{ color: token.colorText }}>{host.name}</div>
          <div className="truncate text-xs" style={{ color: token.colorTextTertiary }}>{host.username}@{host.host}:{host.port}</div>
        </div>
        <div className="flex shrink-0 items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" onClick={(event) => event.stopPropagation()}>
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
      {host.note && <div className="truncate text-xs" style={{ color: token.colorTextTertiary }}>{host.note}</div>}
      {((host.jumps?.length ?? 0) > 0 || status) && (
        <div className="mt-auto flex flex-wrap items-center gap-1">
          {(host.jumps?.length ?? 0) > 0 && <Tag style={badgeStyle}>{t("zdx.text.ssh.viaJump", { count: host.jumps.length })}</Tag>}
          {status && <Tag color={phase === "ready" ? "success" : phase === "closed" ? "error" : undefined} style={badgeStyle}>{status}</Tag>}
        </div>
      )}
    </div>
  );
}

const badgeStyle = { margin: 0, fontSize: 12, lineHeight: "16px", paddingInline: 6 };

function phaseText(t: (key: string) => string, phase?: string) {
  if (phase === "ready") return t("zdx.text.ssh.ready");
  if (phase === "closed") return t("zdx.text.ssh.closed");
  if (phase === "connecting" || phase === "authenticating" || phase === "verifying") return t("zdx.text.ssh.connecting");
  return "";
}

function HostMark({ name }: { name?: string | null }) {
  if (name === "cloud") return <CloudOutlined />;
  if (name === "database") return <DatabaseOutlined />;
  if (name === "code") return <CodeOutlined />;
  if (name === "desktop") return <DesktopOutlined />;
  return <CloudServerOutlined />;
}
