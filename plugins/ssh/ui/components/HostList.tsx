import { Import, Plus, Server, Settings, SquarePen, Trash2, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Input } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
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
}) {
  const { t } = useTranslation();
  const needle = query.trim().toLocaleLowerCase();
  const visible = hosts.filter((host) => {
    if (!needle) return true;
    return [host.name, host.groupName ?? "", host.host, host.username].some((value) => value.toLocaleLowerCase().includes(needle));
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
    <div className="flex h-full min-h-0 flex-col border-r border-border bg-background">
      <div className="flex shrink-0 flex-col gap-2 px-3 pb-3 pt-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" />
          <Input
            aria-label={t("zdx.label.ssh.search")}
            placeholder={t("zdx.placeholder.ssh.search")}
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            className="pl-8"
          />
        </div>
        <div className="flex items-center gap-2">
          <Button className="min-w-0 flex-1" onClick={onCreate}><Plus />{t("zdx.label.ssh.newHost")}</Button>
          <Tooltip label={t("zdx.label.ssh.importConfig")}>
            <Button variant="outline" size="icon" aria-label={t("zdx.label.ssh.importConfig")} onClick={onImport}><Import /></Button>
          </Tooltip>
          <Tooltip label={t("zdx.label.nav.settings")}>
            <Button variant="outline" size="icon" aria-label={t("zdx.label.nav.settings")} onClick={onSettings}><Settings /></Button>
          </Tooltip>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-2 pb-3" role="listbox" aria-label={t("zdx.label.ssh.hosts")}>
        {visible.length === 0 && (
          <p className="px-2 py-6 text-sm text-muted-foreground">{hosts.length === 0 ? t("zdx.text.ssh.emptyHosts") : t("zdx.text.ssh.noMatch")}</p>
        )}
        {sections.map(([group, items]) => (
          <section key={group || "ungrouped"} className="mb-3">
            <div className="px-2 pb-1 text-xs text-muted-foreground">{group || t("zdx.text.ssh.ungrouped")}</div>
            {items.map((host) => {
              const selected = host.id === selectedId;
              return (
                <div
                  key={host.id}
                  role="option"
                  aria-selected={selected}
                  tabIndex={0}
                  className={selected
                    ? "group mb-1 flex cursor-pointer items-center gap-2 rounded-md bg-accent px-2 py-1.5 outline-none"
                    : "group mb-1 flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 outline-none hover:bg-muted"}
                  onClick={() => onSelect(host.id)}
                  onDoubleClick={() => onConnect(host)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") onConnect(host);
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-foreground">{host.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{host.username}@{host.host}:{host.port}</div>
                    {(host.jumps?.length ?? 0) > 0 && <div className="truncate text-xs text-muted-foreground">{t("zdx.text.ssh.viaJump", { count: host.jumps.length })}</div>}
                  </div>
                  <div className={selected ? "flex shrink-0 items-center" : "flex shrink-0 items-center opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}>
                    <Tooltip label={t("zdx.label.ssh.connect")}>
                      <Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.ssh.connect")} onClick={(event) => { event.stopPropagation(); onConnect(host); }}><Server /></Button>
                    </Tooltip>
                    <Tooltip label={t("zdx.label.ssh.editHost")}>
                      <Button variant="ghost" size="icon-sm" aria-label={t("zdx.label.ssh.editHost")} onClick={(event) => { event.stopPropagation(); onEdit(host); }}><SquarePen /></Button>
                    </Tooltip>
                    <Tooltip label={t("zdx.label.ssh.deleteHost")}>
                      <Button variant="ghost" size="icon-sm" className="text-destructive" aria-label={t("zdx.label.ssh.deleteHost")} onClick={(event) => {
                        event.stopPropagation();
                        confirm({
                          title: t("zdx.text.ssh.deleteConfirm", { name: host.name }),
                          okText: t("zdx.label.ssh.deleteHost"),
                          cancelText: t("zdx.label.ssh.cancel"),
                          okButtonProps: { danger: true },
                          onOk: () => onDelete(host),
                        });
                      }}><Trash2 /></Button>
                    </Tooltip>
                  </div>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
