import type { TFunction } from "i18next";
import { listen } from "@tauri-apps/api/event";

import type { useToolPresence } from "@/hooks/useToolPresence";
import { usePluginPreferences } from "@/stores/pluginPreferences";
import { orderedPlugins } from "@/utils/pluginOrder";
import { pluginCall, pluginCatalog, pluginInstall, pluginRefreshCatalog, pluginRemove, pluginUpdates, type CatalogEntry, type PluginUpdate } from "@/api/plugins";
import PluginDevelopment from "@/components/PluginDevelopment";
import Page from "@/components/Page";
import ToolGlyph from "@/components/ToolGlyph";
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
  workspace?: boolean;
  toggleCommand?: string;
  ready: boolean;
  route: string;
};

type Presence = ReturnType<typeof useToolPresence>;
type Controls = (item: PluginRow) => ReactNode;

export default function PluginSettings({ presence }: { presence: Presence }) {
  const prefs = usePluginPreferences();
  const [changing, setChanging] = useState("");
  const [problem, setProblem] = useState("");
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const desktop = isDesktop();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("all");
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const installed = presence.installedAll;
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
    const nextUpdates = await pluginUpdates(language).catch(() => [] as PluginUpdate[]);
    if (ticket !== request.current) return;
    setUpdates(nextUpdates);
    try {
      const nextCatalog = await pluginCatalog(language);
      if (ticket !== request.current) return;
      setCatalog(nextCatalog);
      setErrorCode((code) => (code === "catalog" || code === "signature" ? "" : code));
    } catch (error) {
      if (ticket !== request.current) return;
      setCatalog([]);
      setErrorCode(error === "signature" ? "signature" : "catalog");
    } finally {
      if (ticket === request.current) setCatalogPhase("ready");
    }
  }, [i18n.language]);

  useEffect(() => {
    if (!desktop) return;
    void load();
    const unlisten = listen<string | { id: string } | null>("plugin://changed", ({ payload }) => {
      if (typeof payload !== "string") void load();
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
      await presence.refreshPlugins();
      await pluginRefreshCatalog();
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
    const versionText = t("zdx.text.system.plugin.updateConfirm", { name: item.name, version: entry.version });
    const added = entry.permissions.filter(permission => !item.permissions.includes(permission));
    const programs = entry.process.filter(program => !item.process.includes(program));
    const granted = changed ? describe(t, t("zdx.text.system.plugin.newAccess"), added, programs) : "";
    Modal.confirm({
      title: t("zdx.label.plugin.update"),
      content: <div className="flex flex-col gap-2"><span>{versionText}</span>{(added.length > 0 || programs.length > 0) && <strong>{granted}</strong>}{trustSummary(t, entry)}</div>,
      okText: t("zdx.label.plugin.update"),
      cancelText: t("zdx.label.plugin.cancel"),
      onOk: () => {
        void startDownload(entry, "update");
      },
    });
  }

  function install(entry: CatalogEntry) {
    Modal.confirm({
      title: t("zdx.label.plugin.install"),
      content: <div className="flex flex-col gap-2"><span>{describe(t, entry.description, entry.permissions, entry.process)}</span>{trustSummary(t, entry)}</div>,
      okText: t("zdx.label.plugin.install"),
      cancelText: t("zdx.label.plugin.cancel"),
      onOk: () => {
        void startDownload(entry, "install");
      },
    });
  }

  function confirmRemove(id: string, name: string) {
    let deleteData = false;
    Modal.confirm({
      title: t("zdx.text.system.plugin.removeTitle", { name }),
      content: (
        <div className="flex flex-col gap-3">
          <span>{t("zdx.text.system.plugin.removeBody")}</span>
          <Checkbox onChange={event => { deleteData = event.target.checked; }}>
            {t("zdx.label.plugin.deleteData")}
          </Checkbox>
        </div>
      ),
      okText: t("zdx.label.plugin.remove"),
      cancelText: t("zdx.label.plugin.cancel"),
      okButtonProps: { danger: true },
      onOk: () => remove(id, deleteData),
    });
  }

  async function startDownload(entry: CatalogEntry, kind: "install" | "update") {
    const { id } = entry;
    if (activeDownloads.current.has(id) || removing === id) return;
    activeDownloads.current.add(id);
    setDownloads((current) => ({ ...current, [id]: { id, received: 0, total: null } }));
    setErrorCode("");
    try {
      await pluginInstall(entry, i18n.language || "zh-CN");
      await load();
    } catch (error) {
      setErrorCode(typeof error === "string" && ["busy", "signature", "approval_changed", "sandbox_unavailable", "integrity", "checksum"].includes(error) ? error : kind);
    } finally {
      activeDownloads.current.delete(id);
      setDownloads((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
  }

  async function remove(id: string, deleteData: boolean) {
    if (activeDownloads.current.has(id) || removing) return;
    setRemoving(id);
    setErrorCode("");
    try {
      await pluginRemove(id, deleteData);
      await load();
    } catch (error) {
      if (error === "cleanup_failed") await load();
      setErrorCode(error === "busy" || error === "cleanup_failed" ? error : "remove");
    } finally {
      setRemoving("");
    }
  }

  const installedIds = new Set(installed.map((item) => item.id));
  const rows: PluginRow[] = [
    ...installed.map((item) => ({ ...item, installed: true })),
    ...catalog.filter((item) => presence.loaded && !presence.pluginLoadFailed && !installedIds.has(item.id)).map((item) => ({ ...item, installed: false, ready: false, route: "" })),
  ];
  const keyword = query.trim().toLowerCase();
  const matches = rows.filter(item => {
    if (scope === "updates" && !updates.some(update => update.id === item.id)) return false;
    if (scope === "installed" && !item.installed) return false;
    return [item.name, item.id, item.category, item.description].some(text => text.toLowerCase().includes(keyword));
  });
  const groups = groupPluginCards(matches).map((group) => ({
    ...group,
    title: group.title || t("zdx.label.plugin.other"),
  }));
  const ordered = groups.flatMap((group) => group.items.map((item) => ({ ...item, category: group.title })));
  const installedRows = orderedPlugins(ordered.filter(item => item.installed), prefs);
  const ids = orderedPlugins(installed.filter(item => item.ready), prefs).map(item => item.id);
  const canMove = !keyword && scope !== "updates";

  function changeEnabled(item: PluginRow, enabled: boolean) {
    const command = item.toggleCommand;
    if (!command) return;
    const name = item.name;
    Modal.confirm({
      title: t(enabled ? "zdx.label.plugin.turnOn" : "zdx.label.plugin.turnOff", { name }),
      content: enabled ? undefined : t("zdx.text.plugin.stop", { name }),
      okText: t(enabled ? "zdx.label.plugin.enable" : "zdx.label.plugin.disable"),
      cancelText: t("zdx.label.plugin.cancel"),
      okButtonProps: { danger: !enabled },
      onOk: async () => {
        setProblem("");
        if (!enabled && !window.dispatchEvent(new Event("pixo:before-disable:" + item.id, { cancelable: true }))) {
          setProblem(t("zdx.text.plugin.dirty", { name }));
          return;
        }
        setChanging(item.id);
        try {
          const status = await pluginCall<{ enabled: boolean }>(item.id, command, { enabled });
          if (status.enabled !== enabled) throw new Error("status");
          presence.updateEnabled(item.id, enabled);
        } catch {
          setProblem(t("zdx.text.plugin.changeFailed", { name }));
        } finally {
          setChanging("");
        }
      },
    });
  }

  function controls(item: PluginRow) {
    const { id, name } = item;
    if (!item.ready) return null;
    const favorite = prefs.favorites.includes(id);
    const enabled = presence.pluginOn[id];
    const label = t(favorite ? "zdx.label.plugin.unfavorite" : "zdx.label.plugin.favorite", { name });
    const index = ids.indexOf(id);
    return (
      <div className="mr-2 flex items-center gap-1">
        <Tooltip title={label}>
          <Button size="small" type="text" aria-label={label} aria-pressed={favorite}
            icon={favorite ? <PushpinFilled /> : <PushpinOutlined />}
            onClick={() => prefs.toggleFavorite(id)} />
        </Tooltip>
        {canMove && [-1, 1].map(delta => {
          const target = ids[index + delta];
          const title = t(delta < 0 ? "zdx.label.plugin.up" : "zdx.label.plugin.down", { name });
          return <Tooltip key={delta} title={title}>
            <Button type="text" size="small" aria-label={title} icon={<ArrowUpOutlined rotate={delta < 0 ? 0 : 180} />}
              disabled={!target || prefs.favorites.includes(target) !== favorite}
              onClick={() => prefs.move(ids, id, target)} />
          </Tooltip>;
        })}
        {!item.toggleCommand ? null : typeof enabled === "boolean" ? (
          <Switch className="ml-2" size="small" aria-label={t("zdx.label.plugin.toggle", { name })}
            checked={enabled} loading={changing === id} disabled={Boolean(changing || downloads[id] || removing === id)}
            onChange={value => changeEnabled(item, value)} />
        ) : <Typography.Text type="secondary">{t("zdx.label.plugin.unknown")}</Typography.Text>}
      </div>
    );
  }
  const availableRows = ordered.filter((item) => !item.installed);

  const error = errorCode === "integrity" || errorCode === "checksum"
    ? t("zdx.text.system.plugin.integrityFailed")
    : errorCode === "signature"
    ? t("zdx.text.system.plugin.signatureFailed")
    : errorCode === "approval_changed"
    ? t("zdx.text.system.plugin.approvalChanged")
    : errorCode === "sandbox_unavailable"
    ? t("zdx.text.system.plugin.sandboxUnavailable")
    : errorCode === "busy"
    ? t("zdx.text.system.plugin.busy")
    : errorCode === "cleanup_failed"
    ? t("zdx.text.system.plugin.cleanupFailed")
    : errorCode === "catalog"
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
      <div className="mx-auto flex w-full max-w-[920px] flex-col gap-5">
        {import.meta.env.DEV && desktop && <PluginDevelopment />}
        <Flex gap={8} align="center" wrap>
          <Input className="min-w-[144px] flex-1" prefix={<SearchOutlined />} value={query} allowClear
            aria-label={t("zdx.label.plugin.search")} placeholder={t("zdx.placeholder.plugin.search")}
            onChange={event => setQuery(event.target.value)} />
          <Segmented aria-label={t("zdx.label.nav.plugins")} value={scope} onChange={setScope} options={[
            { value: "all", label: t("zdx.label.plugin.all") },
            { value: "installed", label: t("zdx.label.plugin.installed") },
            { value: "updates", label: t("zdx.label.plugin.updates", { count: updates.length }) },
          ]} />
          {(prefs.order.length > 0 || prefs.favorites.length > 0) && (
            <Button type="text" onClick={prefs.reset}>{t("zdx.label.plugin.reset")}</Button>
          )}
        </Flex>
        {presence.pluginLoadFailed && <Alert type="warning" showIcon message={t("zdx.text.plugin.loadFailed")}
          action={<Button onClick={() => void presence.refreshPlugins()}>{t("zdx.label.plugin.retry")}</Button>} />}
        {problem && <Alert type="warning" showIcon message={problem} closable onClose={() => setProblem("")} />}
        {rows.length > 0 && !matches.length && <Empty description={t("zdx.text.plugin.noMatch")} />}
        {!desktop && <Alert type="info" showIcon message={t("zdx.text.system.desktopOnly")} />}
        {error && <Alert type="error" showIcon message={error} />}
        {catalogPhase === "loading" && <Flex justify="center"><Spin /></Flex>}
        {catalogPhase === "ready" && rows.length === 0 && <Empty description={t("zdx.text.system.plugin.empty")} />}
        {installedRows.length > 0 && (
          <PluginCatalogSection
            title={t("zdx.label.plugin.installed")}
            items={installedRows}
            controls={controls}
            updates={updates}
            downloads={downloads}
            removing={changing || removing}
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
  controls,
}: {
  controls?: Controls;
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
      <div className={controls ? "grid grid-cols-1 gap-2" : "grid grid-cols-1 gap-2.5 sm:grid-cols-2"}>
        {items.map((item) => (
          <PluginCatalogCard
            key={item.id}
            controls={controls}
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
  controls,
}: {
  controls?: Controls;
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
  const canOpen = Boolean(item.installed && item.ready && item.route && onOpen && !download && !removing);
  const percent = download ? downloadPercent(download.received, download.total) : null;
  return (
    <article
      className={canOpen
        ? "pixo-home-card flex cursor-pointer flex-wrap items-center gap-3 px-4 py-3"
        : "flex flex-col gap-3 p-3.5"}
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
      <div className={item.installed ? "flex min-w-0 flex-1 items-center gap-3" : "flex items-start gap-3"}>
        <ToolGlyph id={item.id} icon={item.icon} size={36} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <Typography.Text strong className="block truncate" style={{ fontSize: 14 }}>{item.name}</Typography.Text>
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
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
        {item.installed ? (
          <>
            {controls?.(item)}
            {canOpen && <Button onClick={() => onOpen?.(item.route)}>{t("zdx.label.plugin.open")}</Button>}
            {update && <Button type="primary" disabled={Boolean(download) || removing} onClick={() => onUpdate(item)}>{t("zdx.label.plugin.update")}</Button>}
            {!item.workspace && <Dropdown trigger={["click"]} menu={{ items: [
              { key: "remove", danger: true, label: t("zdx.label.plugin.remove"), onClick: () => onRemove(item.id, item.name) },
            ] }}>
              <Button type="text" aria-label={t("zdx.label.nav.moreActions")} icon={<EllipsisOutlined />} disabled={Boolean(download) || removing} loading={removing} />
            </Dropdown>}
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


function trustSummary(t: TFunction, entry: CatalogEntry) {
  return <>
    <span>{entry.verified ? t("zdx.text.system.plugin.verified") : t("zdx.text.system.plugin.unsigned")}</span>
    <span>{entry.isolated ? t("zdx.text.system.plugin.isolated") : t("zdx.text.system.plugin.trusted")}</span>
  </>;
}
