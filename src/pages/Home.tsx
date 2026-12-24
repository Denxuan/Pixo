import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";

import { clipboardCopy, clipboardList, clipboardStatus } from "@/api/clipboard";
import { invalidatePluginInstalled, pluginCall, pluginInstalled, type InstalledPlugin } from "@/api/plugins";
import { screenshotGetSettings, screenshotLibrary, screenshotLibraryCopy } from "@/api/screenshot";
import { usePageActive, usePageChrome } from "@/components/PageChrome";
import { useInstalledPlugins } from "@/hooks/useInstalledPlugins";
import { useToolPresence } from "@/hooks/useToolPresence";
import PluginNavIcon from "@/plugins/navIcon";
import { isDesktop } from "@/utils/desktop";
import { clipHit, rankHomeHits, readPluginHits, shotHit, toolHit, type HomeHit } from "@/utils/homeSearch";
import { arrangeSidebar } from "@/utils/navPlace";
import { homeMatches } from "@/utils/shellNav";
import { formatRelativeTime } from "@/utils/time";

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

const SEARCH_LIMIT = 6;

export default function HomePage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const chrome = usePageChrome();
  const setChrome = chrome?.setChrome;
  const extraHost = chrome?.extraHost;
  const active = usePageActive();
  const { plugins: installedPlugins } = useInstalledPlugins();
  const presence = useToolPresence();
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [installedAll, setInstalledAll] = useState<InstalledPlugin[]>([]);
  const [hits, setHits] = useState<HomeHit[]>([]);
  const [index, setIndex] = useState(0);
  const [notice, setNotice] = useState("");
  const searchRef = useRef<{ focus: () => void } | null>(null);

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

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 80);
    return () => window.clearTimeout(timer);
  }, [query]);

  useLayoutEffect(() => {
    if (!setChrome || !active) return;
    setChrome({ title: "Pixo" });
  }, [active, setChrome]);

  useEffect(() => {
    if (!active) return;
    const state = location.state as { focusSearch?: boolean } | null;
    if (!state?.focusSearch) return;
    searchRef.current?.focus();
    navigate("/", { replace: true, state: null });
  }, [active, location.state, navigate]);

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
  const toolHits = searching
    ? [...visibleDaily, ...visibleMore, ...visibleApps].map((card) => toolHit(card.id, card.route, card.title, card.description))
    : [];
  const results = searching ? rankHomeHits([...hits, ...toolHits]) : [];
  const empty = searching && results.length === 0;

  useEffect(() => {
    if (!isDesktop() || !active || !searching) {
      setHits([]);
      return;
    }
    if (!debounced) return;
    let alive = true;
    const load = async () => {
      const next: HomeHit[] = [];
      try {
        const status = await clipboardStatus();
        if (status.enabled) {
          const page = await clipboardList({ query: debounced, limit: SEARCH_LIMIT });
          next.push(...page.items.map(clipHit));
        }
      } catch {
        // Clipboard may be unavailable in this session.
      }
      try {
        const settings = await screenshotGetSettings();
        if (settings.enabled) {
          const shots = await screenshotLibrary(debounced);
          next.push(...shots.slice(0, SEARCH_LIMIT).map(shotHit));
        }
      } catch {
        // Screenshot library stays hidden when the tool cannot be read.
      }
      const plugins = installedAll.filter((plugin) => plugin.ready && plugin.searchCommand);
      await Promise.all(plugins.map(async (plugin) => {
        if (presence.pluginOn[plugin.id] === false) return;
        try {
          const value = await pluginCall(plugin.id, plugin.searchCommand || "", {
            query: debounced,
            limit: SEARCH_LIMIT,
            language: i18n.language || "zh-CN",
          });
          next.push(...readPluginHits(plugin.id, value, SEARCH_LIMIT));
        } catch {
          // Older plugin builds ignore home search.
        }
      }));
      if (!alive) return;
      setHits(rankHomeHits(next));
      setIndex(0);
    };
    void load();
    const stops = [
      listen("clipboard://changed", () => { void load(); }),
      listen("screenshot://library", () => { void load(); }),
      listen("plugin://changed", () => { void load(); }),
    ];
    return () => {
      alive = false;
      for (const stop of stops) void stop.then((unlisten) => unlisten());
    };
  }, [active, debounced, i18n.language, installedAll, presence.pluginOn, searching]);

  async function activateHit(hit: HomeHit) {
    setNotice("");
    try {
      if (hit.clipId != null) {
        await clipboardCopy(hit.clipId);
        setNotice(t("zdx.text.clipboard.copied"));
        return;
      }
      if (hit.shotId != null) {
        await screenshotLibraryCopy(hit.shotId);
        setNotice(t("zdx.text.clipboard.copied"));
        return;
      }
      if (hit.pluginId) {
        navigate(`/${hit.pluginId}`, {
          state: {
            ...(hit.hostId != null ? { hostId: hit.hostId } : {}),
            ...(hit.focus ? { focus: hit.focus } : {}),
          },
        });
        return;
      }
      if (hit.route) navigate(hit.route);
    } catch {
      setNotice(t("zdx.text.home.searchFailed"));
    }
  }

  function move(delta: number) {
    if (results.length === 0) return;
    setIndex((current) => (current + delta + results.length) % results.length);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto px-8 pb-8 pt-5">
      <div className="mx-auto flex w-full max-w-[920px] flex-col gap-6">
        <Input
          id="home-search"
          ref={(node) => {
            searchRef.current = node;
          }}
          allowClear
          prefix={<SearchOutlined />}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("zdx.placeholder.home.search")}
          aria-label={t("zdx.label.home.search")}
          aria-controls="home-results"
          aria-activedescendant={results[index] ? `home-hit-${results[index].id}` : undefined}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              move(1);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              move(-1);
            } else if (event.key === "Escape" && query) {
              event.preventDefault();
              setQuery("");
            } else if (event.key === "Enter") {
              const hit = results[index] ?? results[0];
              if (hit) {
                event.preventDefault();
                void activateHit(hit);
                return;
              }
              const first = [...visibleDaily, ...visibleMore, ...visibleApps][0];
              if (first) {
                event.preventDefault();
                navigate(first.route);
              }
            }
          }}
        />
        {notice && <Typography.Text type="secondary">{notice}</Typography.Text>}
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
        {searching && (
          <HomeHits
            items={results}
            index={index}
            language={i18n.language}
            onHover={setIndex}
            onOpen={(hit) => void activateHit(hit)}
          />
        )}
        {!searching && visibleDaily.length > 0 && <HomeSection title={t("zdx.label.nav.daily")} cards={visibleDaily} onOpen={(route) => navigate(route)} />}
        {!searching && visibleMore.length > 0 && <HomeSection title={t("zdx.label.nav.more")} cards={visibleMore} onOpen={(route) => navigate(route)} />}
        {empty && <Typography.Text type="secondary">{t("zdx.text.home.noMatch")}</Typography.Text>}
      </div>
    </div>
  );
}

function HomeHits({
  title,
  items,
  index,
  language,
  onHover,
  onOpen,
}: {
  title?: string;
  items: HomeHit[];
  index: number;
  language: string;
  onHover?: (index: number) => void;
  onOpen: (hit: HomeHit) => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-2" aria-label={title ?? t("zdx.label.home.results")}>
      {title && <Typography.Text className="px-0.5" style={{ fontSize: 12, fontWeight: 600 }} type="secondary">{title}</Typography.Text>}
      <div id={title ? undefined : "home-results"} role="listbox" aria-label={title ?? t("zdx.label.home.results")} className="flex flex-col gap-1">
        {items.map((item, itemIndex) => {
          const selected = itemIndex === index;
          return (
            <button
              key={item.id}
              id={`home-hit-${item.id}`}
              type="button"
              role="option"
              aria-selected={selected}
              className="flex w-full cursor-pointer items-center gap-3 px-3 py-2 text-left"
              style={{
                background: selected ? token.colorFillSecondary : token.colorBgContainer,
                color: token.colorText,
                border: `1px solid ${token.colorBorderSecondary}`,
                borderRadius: token.borderRadius,
                font: "inherit",
              }}
              onMouseEnter={() => onHover?.(itemIndex)}
              onClick={() => onOpen(item)}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium leading-5">{item.title}</span>
                <span className="block truncate text-[12px] leading-4" style={{ color: token.colorTextSecondary }}>
                  {item.group === "tool" ? item.subtitle : `${groupLabel(t, item.group)}${item.subtitle ? ` · ${item.subtitle}` : ""}`}
                </span>
              </span>
              {item.usedAt > 0 && (
                <span className="shrink-0 text-[12px]" style={{ color: token.colorTextSecondary }}>
                  {formatRelativeTime(item.usedAt, language)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

function groupLabel(t: (key: string) => string, group: HomeHit["group"]) {
  if (group === "clipboard") return t("zdx.label.nav.clipboard");
  if (group === "screenshot") return t("zdx.label.nav.screenshot");
  if (group === "plugin") return t("zdx.label.home.objects");
  return t("zdx.label.home.title");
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
