import { listen } from "@tauri-apps/api/event";

import { invalidatePluginInstalled, pluginCatalog, pluginInstall, pluginInstalled, pluginRemove, type CatalogEntry, type InstalledPlugin } from "@/api/plugins";
import Page from "@/components/Page";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import { isDesktop } from "@/utils/desktop";

const PERMISSION_KEYS: Record<string, string> = {
  "dialog:allow-open": "zdx.text.system.plugin.permission.dialog",
  "path:appdata": "zdx.text.system.plugin.permission.data",
  "opener:allow-reveal-item-in-dir": "zdx.text.system.plugin.permission.reveal",
  "opener:allow-open-url": "zdx.text.system.plugin.permission.url",
};

export default function PluginSettings() {
  const { t, i18n } = useTranslation();
  const desktop = isDesktop();
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [installed, setInstalled] = useState<InstalledPlugin[]>([]);
  const [errorCode, setErrorCode] = useState("");
  const [busy, setBusy] = useState("");
  const [catalogPhase, setCatalogPhase] = useState<"loading" | "ready">(desktop ? "loading" : "ready");
  const request = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++request.current;
    const language = i18n.language || "zh-CN";
    const nextInstalled = await pluginInstalled(language).catch(() => [] as InstalledPlugin[]);
    if (ticket !== request.current) return;
    setInstalled(nextInstalled);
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
  const rows = [
    ...installed.map((item) => ({ ...item, installed: true, catalog: false })),
    ...catalog.filter((item) => !installedIds.has(item.id)).map((item) => ({ ...item, installed: false, ready: false, route: "", navGroup: "", uiPath: "", catalog: true })),
  ];

  const error = errorCode === "catalog"
    ? t("zdx.text.system.plugin.catalogFailed")
    : errorCode === "install"
      ? t("zdx.text.system.plugin.installFailed")
      : errorCode === "remove"
        ? t("zdx.text.system.plugin.removeFailed")
        : "";

  return (
    <Page title={t("zdx.label.nav.plugins")} description={t("zdx.text.system.sectionPlugins")}>
      <Flex vertical gap={24}>
      {!desktop && <Alert type="info" showIcon message={t("zdx.text.system.desktopOnly")} />}
      {error && <Alert type="error" showIcon message={error} />}
      <SettingGroup title={t("zdx.label.system.plugins")}>
        {catalogPhase === "loading" && (
          <SettingRow label={t("zdx.label.system.plugins")} description={t("zdx.text.system.plugin.loading")}>
            <Spin />
          </SettingRow>
        )}
        {catalogPhase === "ready" && rows.length === 0 && <SettingRow label={t("zdx.label.system.plugins")} description={t("zdx.text.system.plugin.empty")} />}
        {rows.map((item) => (
          <SettingRow key={item.id} label={item.name} description={rowDescription(t, item)}>
            {item.installed ? (
              <Button danger loading={busy === item.id} onClick={() => void remove(item.id)}>{t("zdx.label.plugin.remove")}</Button>
            ) : (
              <Button type="primary" loading={busy === item.id} disabled={!desktop} onClick={() => {
                const entry = catalog.find((candidate) => candidate.id === item.id);
                if (entry) install(entry);
              }}>{t("zdx.label.plugin.install")}</Button>
            )}
          </SettingRow>
        ))}
      </SettingGroup>
      </Flex>
    </Page>
  );
}

function rowDescription(
  t: (key: string, options?: Record<string, unknown>) => string,
  item: { description: string; permissions: string[]; process: string[]; installed: boolean; ready: boolean },
) {
  const body = describe(t, item.description, item.permissions, item.process);
  if (!item.installed || item.ready) return body;
  const unavailable = t("zdx.text.system.plugin.unavailable");
  return body ? `${body} ${unavailable}` : unavailable;
}

function describe(t: (key: string, options?: Record<string, unknown>) => string, description: string, permissions: string[], process: string[]) {
  const permissionText = permissions.map((permission) => t(PERMISSION_KEYS[permission] ?? permission)).join("、");
  const processText = process.length > 0 ? t("zdx.text.system.plugin.process", { names: process.join("、") }) : "";
  return [description, permissionText, processText].filter(Boolean).join(" ");
}
