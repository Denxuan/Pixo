import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";

import { invalidatePluginInstalled, pluginInstalled, type InstalledPlugin } from "@/api/plugins";
import { usePageActive, usePageChrome } from "@/components/PageChrome";
import { useInstalledPlugins } from "@/hooks/useInstalledPlugins";
import { useToolPresence } from "@/hooks/useToolPresence";
import PluginNavIcon from "@/plugins/navIcon";
import { isDesktop } from "@/utils/desktop";
import { arrangeSidebar } from "@/utils/navPlace";
import { homeMatches } from "@/utils/shellNav";

type HomeCard = {
  id: string;
  route: string;
  title: string;
  description: string;
  icon: ReactNode;
  off?: boolean;
  update?: boolean;
  notReady?: boolean;
};

export default function HomePage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const chrome = usePageChrome();
  const setChrome = chrome?.setChrome;
  const extraHost = chrome?.extraHost;
  const active = usePageActive();
  const { plugins: installedPlugins } = useInstalledPlugins();
  const presence = useToolPresence();
  const [query, setQuery] = useState("");
  const [installedAll, setInstalledAll] = useState<InstalledPlugin[]>([]);

  useEffect(() => {
    if (!isDesktop()) return;
    let alive = true;
    const load = () => {
      void pluginInstalled(i18n.language || "zh-CN").then((items) => {
        if (alive) setInstalledAll(items);
      }).catch(() => undefined);
    };
    load();
    const unlisten = listen("plugin://changed", () => {
      invalidatePluginInstalled();
      load();
    });
    return () => {
      alive = false;
      void unlisten.then((stop) => stop());
    };
  }, [i18n.language]);

  useLayoutEffect(() => {
    if (!setChrome || !active) return;
    setChrome({ title: "Pixo" });
  }, [active, setChrome]);

  const placed = arrangeSidebar(installedPlugins.map((plugin) => ({
    id: plugin.id,
    order: plugin.order,
    group: plugin.navGroup,
    route: plugin.route,
    title: plugin.name,
    description: plugin.description,
    icon: <PluginNavIcon name={plugin.icon} />,
    off: presence.pluginOn[plugin.id] === false,
    update: presence.pluginUpdateIds.includes(plugin.id),
  })));

  const daily: HomeCard[] = [
    {
      id: "clipboard",
      route: "/clipboard",
      title: t("zdx.label.nav.clipboard"),
      description: t("zdx.text.clipboard.description"),
      icon: <HistoryOutlined />,
      off: presence.clipboardOn === false,
    },
    {
      id: "screenshot",
      route: "/screenshot",
      title: t("zdx.label.nav.screenshot"),
      description: t("zdx.text.intro.tool.screenshot"),
      icon: <ScissorOutlined />,
      off: presence.screenshotOn === false,
    },
    ...placed.common,
  ];
  const notReady = arrangeSidebar(installedAll.filter((plugin) => !plugin.ready).map((plugin) => ({
    id: plugin.id,
    order: plugin.order,
    group: plugin.navGroup,
    route: "/plugins",
    title: plugin.name,
    description: plugin.description,
    icon: <PluginNavIcon name={plugin.icon} />,
    notReady: true,
  })));
  const dailyCards = [...daily, ...notReady.common];
  const more = [...placed.more, ...notReady.more];
  const appCards: HomeCard[] = [
    {
      id: "plugins",
      route: "/plugins",
      title: t("zdx.label.nav.plugins"),
      description: t("zdx.text.home.plugins"),
      icon: <AppstoreOutlined />,
      update: presence.pluginUpdateCount > 0,
    },
    {
      id: "settings",
      route: "/settings",
      title: t("zdx.label.nav.settings"),
      description: t("zdx.text.home.settings"),
      icon: <SettingOutlined />,
    },
  ];
  const searching = query.trim().length > 0;
  const visibleDaily = dailyCards.filter((card) => homeMatches(query, card.title, card.description));
  const visibleMore = more.filter((card) => homeMatches(query, card.title, card.description));
  const visibleApps = searching ? appCards.filter((card) => homeMatches(query, card.title, card.description)) : [];
  const empty = searching && visibleDaily.length === 0 && visibleMore.length === 0 && visibleApps.length === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto px-8 pb-8 pt-5">
      <div className="mx-auto flex w-full max-w-[920px] flex-col gap-6">
        <Input
          allowClear
          prefix={<SearchOutlined />}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("zdx.placeholder.home.search")}
          aria-label={t("zdx.label.home.search")}
          onPressEnter={() => {
            const first = [...visibleDaily, ...visibleMore, ...visibleApps][0];
            if (first) navigate(first.route);
          }}
        />
        {active && extraHost ? createPortal(
          <div className="flex items-center gap-2">
            <Button icon={presence.pluginUpdateCount > 0 ? <Badge dot><AppstoreOutlined /></Badge> : <AppstoreOutlined />} onClick={() => navigate("/plugins")}>
              {t("zdx.label.nav.plugins")}
            </Button>
            <Button icon={<SettingOutlined />} onClick={() => navigate("/settings")}>
              {t("zdx.label.nav.settings")}
            </Button>
          </div>,
          extraHost,
        ) : null}
        {visibleDaily.length > 0 && <HomeSection title={t("zdx.label.nav.daily")} cards={visibleDaily} onOpen={(route) => navigate(route)} />}
        {visibleMore.length > 0 && <HomeSection title={t("zdx.label.nav.more")} cards={visibleMore} onOpen={(route) => navigate(route)} />}
        {visibleApps.length > 0 && <HomeSection title={t("zdx.label.home.app")} cards={visibleApps} onOpen={(route) => navigate(route)} />}
        {empty && <Typography.Text type="secondary">{t("zdx.text.home.noMatch")}</Typography.Text>}
      </div>
    </div>
  );
}

function HomeSection({ title, cards, onOpen }: { title: string; cards: HomeCard[]; onOpen: (route: string) => void }) {
  return (
    <section className="flex flex-col gap-3" aria-label={title}>
      <Typography.Text className="px-0.5" style={{ fontSize: 12, fontWeight: 600 }} type="secondary">{title}</Typography.Text>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {cards.map((card) => <HomeToolCard key={card.id} card={card} onOpen={() => onOpen(card.route)} />)}
      </div>
    </section>
  );
}

function HomeToolCard({ card, onOpen }: { card: HomeCard; onOpen: () => void }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const offLabel = t("zdx.label.home.off");
  const updateLabel = t("zdx.label.home.update");
  const notReadyLabel = t("zdx.label.home.notReady");
  const status = card.notReady ? notReadyLabel : card.off ? offLabel : card.update ? updateLabel : "";
  return (
    <button
      type="button"
      className="pixo-home-card flex min-h-[76px] w-full cursor-pointer items-center gap-3 px-3.5 py-3 text-left"
      style={{
        background: token.colorBgContainer,
        color: token.colorText,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        font: "inherit",
      }}
      aria-label={status ? `${card.title}. ${status}. ${card.description}` : `${card.title}. ${card.description}`}
      onClick={onOpen}
    >
      <span
        className="flex h-9 w-9 shrink-0 items-center justify-center text-[16px]"
        style={{ borderRadius: token.borderRadius, background: token.colorFillQuaternary, color: token.colorTextSecondary }}
        aria-hidden="true"
      >
        {card.icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="truncate text-[14px] font-semibold leading-5">{card.title}</span>
          {status && (
            <span className="shrink-0" style={{ fontSize: token.fontSizeSM, color: card.update && !card.off ? token.colorPrimary : token.colorTextSecondary }}>{status}</span>
          )}
        </span>
        <span className="mt-0.5 line-clamp-2 block text-[12px] leading-4" style={{ color: token.colorTextSecondary }}>{card.description}</span>
      </span>
    </button>
  );
}
