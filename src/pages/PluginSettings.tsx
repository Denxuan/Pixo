import type { TFunction } from "i18next";
import { listen } from "@tauri-apps/api/event";

import { invalidatePluginInstalled, pluginCatalog, pluginInstall, pluginInstalled, pluginRefreshCatalog, pluginRemove, pluginUpdates, type CatalogEntry, type InstalledPlugin, type PluginUpdate } from "@/api/plugins";
import Page from "@/components/Page";
import PluginNavIcon from "@/plugins/navIcon";
import { isDesktop } from "@/utils/desktop";
import { groupPluginCards } from "@/utils/pluginCards";
import { membersChanged } from "@/utils/pluginUpdate";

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
};

export default function PluginSettings() {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();
  const desktop = isDesktop();
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [installed, setInstalled] = useState<InstalledPlugin[]>([]);
  const [updates, setUpdates] = useState<PluginUpdate[]>([]);
  const [errorCode, setErrorCode] = useState("");
  const [busy, setBusy] = useState("");
  const [catalogPhase, setCatalogPhase] = useState<"loading" | "ready">(desktop ? "loading" : "ready");
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef(0);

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
    return () => {
      void unlisten.then((stop) => stop());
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
      onOk: async () => {
        setBusy(item.id);
        setErrorCode("");
        try {
          await pluginInstall(item.id, i18n.language || "zh-CN");
          invalidatePluginInstalled();
          await load();
        } catch {
          setErrorCode("update");
        } finally {
          setBusy("");
        }
      },
    });
  }

  function install(entry: CatalogEntry) {
    Modal.confirm({
      title: t("zdx.label.plugin.install"),
      content: describe(t, entry.description, entry.permissions, entry.process),
      okText: t("zdx.label.plugin.install"),
      cancelText: t("zdx.label.plugin.cancel"),
      onOk: async () => {
        setBusy(entry.id);
        setErrorCode("");
        try {
          await pluginInstall(entry.id, i18n.language || "zh-CN");
          invalidatePluginInstalled();
          await load();
        } catch {
          setErrorCode("install");
        } finally {
          setBusy("");
        }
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

  async function remove(id: string) {
    setBusy(id);
    setErrorCode("");
    try {
      await pluginRemove(id);
      invalidatePluginInstalled();
      await load();
    } catch {
      setErrorCode("remove");
    } finally {
      setBusy("");
    }
  }

  const installedIds = new Set(installed.map((item) => item.id));
  const rows: PluginRow[] = [
    ...installed.map((item) => ({ ...item, installed: true })),
    ...catalog.filter((item) => !installedIds.has(item.id)).map((item) => ({ ...item, installed: false, ready: false })),
  ];
  const groups = groupPluginCards(rows).map((group) => ({
    ...group,
    title: group.title || t("zdx.label.plugin.other"),
  }));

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
      <Flex vertical gap={16}>
        {!desktop && <Alert type="info" showIcon message={t("zdx.text.system.desktopOnly")} />}
        {error && <Alert type="error" showIcon message={error} />}
        {catalogPhase === "loading" && <Flex justify="center"><Spin /></Flex>}
        {catalogPhase === "ready" && rows.length === 0 && <Empty description={t("zdx.text.system.plugin.empty")} />}
        {groups.map((group) => (
          <section key={group.id} className="flex flex-col gap-2" aria-label={group.title}>
            <Typography.Text className="px-1" style={{ fontSize: token.fontSizeSM, fontWeight: 600, color: token.colorTextSecondary }}>{group.title}</Typography.Text>
            <div className="grid grid-cols-2 gap-2">
              {group.items.map((item) => {
                const update = item.installed ? updates.find((candidate) => candidate.id === item.id) : undefined;
                return (
                <Card key={item.id} size="small">
                  <Flex gap={8} align="center">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center" style={{ borderRadius: token.borderRadiusSM, background: token.colorPrimaryBg, color: token.colorPrimary }} aria-hidden="true">
                      <PluginNavIcon name={item.icon} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <Typography.Text strong className="block truncate" style={{ fontSize: token.fontSize }}>{item.name}</Typography.Text>
                      <Typography.Text type="secondary" className="block truncate" style={{ fontSize: token.fontSizeSM }}>{item.description}</Typography.Text>
                      {item.installed && !item.ready && (
                        <Typography.Text type="warning" className="block truncate" style={{ fontSize: token.fontSizeSM }}>{t("zdx.text.system.plugin.unavailable")}</Typography.Text>
                      )}
                      {update && (
                        <Typography.Text className="block truncate" style={{ fontSize: token.fontSizeSM }}>{t("zdx.text.system.plugin.updateVersion", { current: update.current, latest: update.latest })}</Typography.Text>
                      )}
                    </div>
                    {item.installed ? (
                      <Flex gap={4} className="shrink-0">
                        {update && (
                          <Button size="small" type="primary" disabled={busy === item.id} loading={busy === item.id} onClick={() => updatePlugin(item)}>{t("zdx.label.plugin.update")}</Button>
                        )}
                        <Button size="small" danger disabled={busy === item.id} loading={busy === item.id} onClick={() => confirmRemove(item.id, item.name)}>{t("zdx.label.plugin.remove")}</Button>
                      </Flex>
                    ) : (
                      <Button size="small" type="primary" loading={busy === item.id} disabled={!desktop} onClick={() => {
                        const entry = catalog.find((candidate) => candidate.id === item.id);
                        if (entry) install(entry);
                      }}>{t("zdx.label.plugin.install")}</Button>
                    )}
                  </Flex>
                </Card>
                );
              })}
            </div>
          </section>
        ))}
      </Flex>
    </Page>
  );
}

function describe(t: TFunction, description: string, permissions: string[], process: string[]) {
  const permissionText = permissions.map((permission) => t(PERMISSION_KEYS[permission] ?? permission)).join("、");
  const processText = process.length > 0 ? t("zdx.text.system.plugin.process", { names: process.join("、") }) : "";
  return [description, permissionText, processText].filter(Boolean).join(" ");
}
