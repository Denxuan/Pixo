import { listen } from "@tauri-apps/api/event";

import { invalidatePluginInstalled, pluginCatalog, pluginInstall, pluginInstalled, pluginRemove, type CatalogEntry, type InstalledPlugin } from "@/api/plugins";
import Page from "@/components/Page";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { confirm } from "@/components/ui/confirm";
import { Spinner } from "@/components/ui/spinner";
import PluginNavIcon from "@/plugins/navIcon";
import { isDesktop } from "@/utils/desktop";
import { groupPluginCards } from "@/utils/pluginCards";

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
    confirm({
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
    confirm({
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
        : "";

  return (
    <Page title={t("zdx.label.nav.plugins")} description={t("zdx.text.system.sectionPlugins")}>
      <div className="flex flex-col gap-4">
        {!desktop && <Alert>{t("zdx.text.system.desktopOnly")}</Alert>}
        {error && <Alert tone="error">{error}</Alert>}
        {catalogPhase === "loading" && <div className="flex justify-center py-8"><Spinner /></div>}
        {catalogPhase === "ready" && rows.length === 0 && <p className="py-8 text-sm text-muted-foreground">{t("zdx.text.system.plugin.empty")}</p>}
        {groups.map((group) => (
          <section key={group.id} className="flex flex-col gap-2" aria-label={group.title}>
            <h2 className="px-1 text-xs font-medium text-muted-foreground">{group.title}</h2>
            <div className="grid grid-cols-1 gap-2 min-[880px]:grid-cols-2">
              {group.items.map((item) => (
                <article key={item.id} className="flex items-center gap-3 rounded-lg border border-border bg-card p-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted text-foreground" aria-hidden="true">
                    <PluginNavIcon name={item.icon} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-foreground">{item.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{item.description}</div>
                    {item.installed && !item.ready && (
                      <div className="truncate text-xs text-amber-600 dark:text-amber-400">{t("zdx.text.system.plugin.unavailable")}</div>
                    )}
                  </div>
                  {item.installed ? (
                    <Button size="sm" variant="outline" className="text-destructive" loading={busy === item.id} onClick={() => confirmRemove(item.id, item.name)}>{t("zdx.label.plugin.remove")}</Button>
                  ) : (
                    <Button size="sm" loading={busy === item.id} disabled={!desktop} onClick={() => {
                      const entry = catalog.find((candidate) => candidate.id === item.id);
                      if (entry) install(entry);
                    }}>{t("zdx.label.plugin.install")}</Button>
                  )}
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Page>
  );
}

function describe(t: (key: string, options?: Record<string, unknown>) => string, description: string, permissions: string[], process: string[]) {
  const permissionText = permissions.map((permission) => t(PERMISSION_KEYS[permission] ?? permission)).join("、");
  const processText = process.length > 0 ? t("zdx.text.system.plugin.process", { names: process.join("、") }) : "";
  return [description, permissionText, processText].filter(Boolean).join(" ");
}
