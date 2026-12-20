import type { TFunction } from "i18next";
import { listen } from "@tauri-apps/api/event";

import { invalidatePluginInstalled, pluginCatalog, pluginInstall, pluginInstalled, pluginRefreshCatalog, pluginRemove, pluginUpdates, type CatalogEntry, type InstalledPlugin, type PluginUpdate } from "@/api/plugins";
import Page from "@/components/Page";
import PluginNavIcon from "@/plugins/navIcon";
import { isDesktop } from "@/utils/desktop";
import { groupPluginCards } from "@/utils/pluginCards";
import { downloadPercent, type PluginDownloadProgress } from "@/utils/pluginDownload";
import { membersChanged } from "@/utils/pluginUpdate";
import { formatBytes } from "@/utils/time";

const PERMISSION_KEYS: Record<string, string> = {
  "dialog:allow-open": "zdx.text.system.plugin.permission.dialog",
  "path:appdata": "zdx.text.system.plugin.permission.data",
  "opener:allow-reveal-item-in-dir": "zdx.text.system.plugin.permission.reveal",
  "opener:allow-open-url": "zdx.text.system.plugin.permission.url",
};

type PluginRow = {
  id: string;
  order: number;
  name: string;
  description: string;
  permissions: string[];
  process: string[];
  categoryId: string;
  category: string;
  icon: string;
  installed: boolean;
  ready: boolean;
  route: string;
};

export default function PluginSettings() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const desktop = isDesktop();
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [installed, setInstalled] = useState<InstalledPlugin[]>([]);
  const [updates, setUpdates] = useState<PluginUpdate[]>([]);
  const [errorCode, setErrorCode] = useState("");
  const [downloads, setDownloads] = useState<Record<string, PluginDownloadProgress>>({});
  const [removing, setRemoving] = useState("");
  const [catalogPhase, setCatalogPhase] = useState<"loading" | "ready">(desktop ? "loading" : "ready");
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef(0);
  const activeDownloads = useRef(new Set<string>());

  const load = useCallback(async () => {
    const ticket = ++request.current;
    const language = i18n.language || "zh-CN";
    const nextInstalled = await pluginInstalled(language).catch(() => [] as InstalledPlugin[]);
    if (ticket !== request.current) return;
    setInstalled(nextInstalled);
    const nextUpdates = await pluginUpdates(language).catch(() => [] as PluginUpdate[]);
    if (ticket !== request.current) return;
    setUpdates(nextUpdates);
    try {
      const nextCatalog = await pluginCatalog(language);
      if (ticket !== request.current) return;
      setCatalog(nextCatalog);
      setErrorCode((code) => (code === "catalog" ? "" : code));
    } catch {
      if (ticket !== request.current) return;
      setCatalog([]);
      setErrorCode("catalog");
    } finally {
      if (ticket === request.current) setCatalogPhase("ready");
    }
  }, [i18n.language]);

  useEffect(() => {
    if (!desktop) return;
    void load();
    const unlisten = listen("plugin://changed", () => {
      invalidatePluginInstalled();
      void load();
    });
    const progress = listen<PluginDownloadProgress>("plugin://download", (event) => {
      const next = event.payload;
      if (!next?.id || !activeDownloads.current.has(next.id)) return;
      setDownloads((current) => ({ ...current, [next.id]: next }));
    });
    return () => {
      void unlisten.then((stop) => stop());
      void progress.then((stop) => stop());
    };
  }, [desktop, load]);

  async function refresh() {
    setRefreshing(true);
    setErrorCode("");
    try {
      await pluginRefreshCatalog();
      invalidatePluginInstalled();
      await load();
    } catch {
      setErrorCode("catalog");
    } finally {
      setRefreshing(false);
    }
  }

  function updatePlugin(item: { id: string; name: string; permissions: string[]; process: string[] }) {
    const entry = catalog.find((candidate) => candidate.id === item.id);
    const pending = updates.find((candidate) => candidate.id === item.id);
    if (!entry || !pending) return;
    const changed = membersChanged(item.permissions, entry.permissions) || membersChanged(item.process, entry.process);
    const versionText = t("zdx.text.system.plugin.updateConfirm", { name: item.name, version: pending.latest });
    const granted = changed ? describe(t, "", entry.permissions, entry.process) : "";
    Modal.confirm({
      title: t("zdx.label.plugin.update"),
      content: [versionText, granted].filter(Boolean).join(" "),
      okText: t("zdx.label.plugin.update"),
      cancelText: t("zdx.label.plugin.cancel"),
      onOk: () => {
        void startDownload(item.id, "update");
      },
    });
  }

  function install(entry: CatalogEntry) {
    Modal.confirm({
      title: t("zdx.label.plugin.install"),
      content: describe(t, entry.description, entry.permissions, entry.process),
      okText: t("zdx.label.plugin.install"),
      cancelText: t("zdx.label.plugin.cancel"),
      onOk: () => {
        void startDownload(entry.id, "install");
      },
    });
  }

  function confirmRemove(id: string, name: string) {
    Modal.confirm({
      title: t("zdx.text.system.plugin.removeTitle", { name }),
      content: t("zdx.text.system.plugin.removeBody"),
      okText: t("zdx.label.plugin.remove"),
      cancelText: t("zdx.label.plugin.cancel"),
      okButtonProps: { danger: true },
      onOk: () => remove(id),
    });
  }

  async function startDownload(id: string, kind: "install" | "update") {
    if (activeDownloads.current.has(id) || removing === id) return;
    activeDownloads.current.add(id);
    setDownloads((current) => ({ ...current, [id]: { id, received: 0, total: null } }));
    setErrorCode("");
    try {
      const installedPlugin = await pluginInstall(id, i18n.language || "zh-CN");
      invalidatePluginInstalled();
      await load();
      if (kind === "install" && installedPlugin.ready && installedPlugin.route && activeDownloads.current.size === 1) {
        navigate(installedPlugin.route);
      }
    } catch {
      setErrorCode(kind);
    } finally {
      activeDownloads.current.delete(id);
      setDownloads((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
  }

  async function remove(id: string) {
    if (activeDownloads.current.has(id) || removing) return;
    setRemoving(id);
    setErrorCode("");
    try {
      await pluginRemove(id);
      invalidatePluginInstalled();
      await load();
    } catch {
      setErrorCode("remove");
    } finally {
      setRemoving("");
    }
  }

  const installedIds = new Set(installed.map((item) => item.id));
  const rows: PluginRow[] = [
    ...installed.map((item) => ({ ...item, installed: true })),
    ...catalog.filter((item) => !installedIds.has(item.id)).map((item) => ({ ...item, installed: false, ready: false, route: "" })),
  ];
  const groups = groupPluginCards(rows).map((group) => ({
    ...group,
    title: group.title || t("zdx.label.plugin.other"),
  }));
  const ordered = groups.flatMap((group) => group.items.map((item) => ({ ...item, category: group.title })));
  const installedRows = ordered.filter((item) => item.installed);
  const availableRows = ordered.filter((item) => !item.installed);

  const error = errorCode === "catalog"
    ? t("zdx.text.system.plugin.catalogFailed")
    : errorCode === "install"
      ? t("zdx.text.system.plugin.installFailed")
      : errorCode === "remove"
        ? t("zdx.text.system.plugin.removeFailed")
        : errorCode === "update"
          ? t("zdx.text.system.plugin.updateFailed")
          : "";

  return (
    <Page
      wide
      title={t("zdx.label.nav.plugins")}
      description={t("zdx.text.system.sectionPlugins")}
      extra={(
        <Button
          icon={<ReloadOutlined />}
          loading={refreshing}
          disabled={!desktop || catalogPhase === "loading"}
          onClick={() => void refresh()}
        >
          {t("zdx.label.plugin.refresh")}
        </Button>
      )}
    >
      <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-5">
        {!desktop && <Alert type="info" showIcon message={t("zdx.text.system.desktopOnly")} />}
        {error && <Alert type="error" showIcon message={error} />}
        {catalogPhase === "loading" && <Flex justify="center"><Spin /></Flex>}
        {catalogPhase === "ready" && rows.length === 0 && <Empty description={t("zdx.text.system.plugin.empty")} />}
        {installedRows.length > 0 && (
          <PluginCatalogSection
            title={availableRows.length > 0 ? t("zdx.label.plugin.installed") : ""}
            items={installedRows}
            updates={updates}
            downloads={downloads}
            removing={removing}
            desktop={desktop}
            onOpen={(route) => navigate(route)}
            onUpdate={updatePlugin}
            onRemove={confirmRemove}
          />
        )}
        {availableRows.length > 0 && (
          <PluginCatalogSection
            title={installedRows.length > 0 ? t("zdx.label.plugin.available") : ""}
            items={availableRows}
            updates={updates}
            downloads={downloads}
            removing={removing}
            desktop={desktop}
            onUpdate={updatePlugin}
            onRemove={confirmRemove}
            onInstall={(id) => {
              const entry = catalog.find((candidate) => candidate.id === id);
              if (entry) install(entry);
            }}
          />
        )}
      </div>
    </Page>
  );
}

function PluginCatalogSection({
  title,
  items,
  updates,
  downloads,
  removing,
  desktop,
  onOpen,
  onUpdate,
  onRemove,
  onInstall,
}: {
  title: string;
  items: Array<PluginRow & { category: string }>;
  updates: PluginUpdate[];
  downloads: Record<string, PluginDownloadProgress>;
  removing: string;
  desktop: boolean;
  onOpen?: (route: string) => void;
  onUpdate: (item: { id: string; name: string; permissions: string[]; process: string[] }) => void;
  onRemove: (id: string, name: string) => void;
  onInstall?: (id: string) => void;
}) {
  return (
    <section className="flex flex-col gap-3" aria-label={title || undefined}>
      {title && <Typography.Text type="secondary" style={{ fontSize: 12, fontWeight: 600 }}>{title}</Typography.Text>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => (
          <PluginCatalogCard
            key={item.id}
            item={item}
            update={item.installed ? updates.find((candidate) => candidate.id === item.id) : undefined}
            download={downloads[item.id]}
            removing={removing === item.id}
            desktop={desktop}
            onOpen={onOpen}
            onUpdate={onUpdate}
            onRemove={onRemove}
            onInstall={onInstall}
          />
        ))}
      </div>
    </section>
  );
}

function PluginCatalogCard({
  item,
  update,
  download,
  removing,
  desktop,
  onOpen,
  onUpdate,
  onRemove,
  onInstall,
}: {
  item: PluginRow & { category: string };
  update?: PluginUpdate;
  download?: PluginDownloadProgress;
  removing: boolean;
  desktop: boolean;
  onOpen?: (route: string) => void;
  onUpdate: (item: { id: string; name: string; permissions: string[]; process: string[] }) => void;
  onRemove: (id: string, name: string) => void;
  onInstall?: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();
  const canOpen = Boolean(item.installed && item.ready && item.route && onOpen && !download);
  const percent = download ? downloadPercent(download.received, download.total) : null;
  return (
    <article
      className={canOpen ? "flex min-h-[168px] cursor-pointer flex-col gap-3 p-4" : "flex min-h-[168px] flex-col gap-3 p-4"}
      style={{
        background: token.colorBgContainer,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
      }}
      role={canOpen ? "link" : undefined}
      tabIndex={canOpen ? 0 : undefined}
      aria-label={canOpen ? t("zdx.label.plugin.openNamed", { name: item.name }) : undefined}
      onClick={() => {
        if (canOpen) onOpen?.(item.route);
      }}
      onKeyDown={(event) => {
        if (!canOpen || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        onOpen?.(item.route);
      }}
    >
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center text-lg" style={{ borderRadius: token.borderRadius, background: token.colorPrimaryBg, color: token.colorPrimary }} aria-hidden="true">
          <PluginNavIcon name={item.icon} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <Typography.Text strong className="block truncate" style={{ fontSize: 15 }}>{item.name}</Typography.Text>
            <Typography.Text type="secondary" className="shrink-0" style={{ fontSize: token.fontSizeSM }}>{item.category}</Typography.Text>
          </div>
          <Typography.Paragraph type="secondary" className="!mb-0 mt-1 line-clamp-2" style={{ fontSize: token.fontSizeSM }}>{item.description}</Typography.Paragraph>
        </div>
      </div>
      {item.installed && !item.ready && (
        <Typography.Text type="warning" style={{ fontSize: token.fontSizeSM }}>{t("zdx.text.system.plugin.unavailable")}</Typography.Text>
      )}
      {update && !download && (
        <Typography.Text style={{ fontSize: token.fontSizeSM }}>{t("zdx.text.system.plugin.updateVersion", { current: update.current, latest: update.latest })}</Typography.Text>
      )}
      {download && (
        <div className="flex flex-col gap-1">
          <Progress percent={percent ?? 0} status="active" showInfo={false} aria-label={t("zdx.label.plugin.downloading", { name: item.name })} />
          <Typography.Text type="secondary" style={{ fontSize: token.fontSizeSM }}>
            {percent == null
              ? t("zdx.text.system.plugin.downloadingBytes", { size: formatBytes(download.received, i18n.language) })
              : t("zdx.text.system.plugin.downloading", { percent })}
          </Typography.Text>
        </div>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-end gap-2" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
        {item.installed ? (
          <>
            {canOpen && <Button onClick={() => onOpen?.(item.route)}>{t("zdx.label.plugin.open")}</Button>}
            {update && <Button type="primary" disabled={Boolean(download) || removing} onClick={() => onUpdate(item)}>{t("zdx.label.plugin.update")}</Button>}
            <Button type="text" danger disabled={Boolean(download)} loading={removing} onClick={() => onRemove(item.id, item.name)}>{t("zdx.label.plugin.remove")}</Button>
          </>
        ) : (
          <Button type="primary" disabled={!desktop || Boolean(download)} onClick={() => onInstall?.(item.id)}>{t("zdx.label.plugin.install")}</Button>
        )}
      </div>
    </article>
  );
}

function describe(t: TFunction, description: string, permissions: string[], process: string[]) {
  const permissionText = permissions.map((permission) => t(PERMISSION_KEYS[permission] ?? permission)).join("、");
  const processText = process.length > 0 ? t("zdx.text.system.plugin.process", { names: process.join("、") }) : "";
  return [description, permissionText, processText].filter(Boolean).join(" ");
}
