import { useAppIcon } from "@/hooks/useAppIcon";
import { listen } from "@tauri-apps/api/event";

import { clipboardCopy, clipboardList, clipboardStatus } from "@/api/clipboard";
import { pluginCall } from "@/api/plugins";
import { screenshotErrorText } from "@/utils/screenshotMessage";
import { screenshotStartMode, toScreenshotError, screenshotGetSettings, screenshotLibrary, screenshotLibraryCopy } from "@/api/screenshot";
import { usePageActive, usePageChrome } from "@/components/PageChrome";
import type { useToolPresence } from "@/hooks/useToolPresence";
import ToolGlyph from "@/components/ToolGlyph";
import Kbd from "@/components/Kbd";
import { useWorkspaceTools, type WorkspaceTool } from "@/hooks/useWorkspaceTools";
import { useHostOs } from "@/hooks/useHostOs";
import { isDesktop } from "@/utils/desktop";
import { parseHomeQuery, collectSearchHits, visibleSearchHits, type SearchBatch, clipHit, rankHomeHits, readPluginHits, shotHit, toolHit, type HomeHit } from "@/utils/homeSearch";
import { homeMatches } from "@/utils/shellNav";
import { formatRelativeTime } from "@/utils/time";

const SEARCH_LIMIT = 6;

export default function HomePage({ onDismiss, presence }: { onDismiss?: () => void; presence: ReturnType<typeof useToolPresence> }) {
  const appIcon = useAppIcon();
  const palette = Boolean(onDismiss);
  const scope = palette ? "palette" : "home";
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const chrome = usePageChrome();
  const setChrome = palette ? undefined : chrome?.setChrome;
  const active = usePageActive();
  const { installedAll } = presence;
  const host = useHostOs();
  const { token } = antdTheme.useToken();

  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [batch, setBatch] = useState<SearchBatch | null>(null);
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const searchRef = useRef<{ focus: () => void } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 80);
    return () => window.clearTimeout(timer);
  }, [query]);

  useLayoutEffect(() => {
    if (!setChrome || !active) return;
    setChrome({ title: "Pixo" });
  }, [active, setChrome]);

  useEffect(() => {
    if (!active || palette) return;
    const state = location.state as { focusSearch?: boolean } | null;
    if (!state?.focusSearch) return;
    searchRef.current?.focus();
    navigate("/", { replace: true, state: null });
  }, [active, location.state, navigate, palette]);

  const tools = useWorkspaceTools(presence);
  const cards: WorkspaceTool[] = [...tools, ...installedAll.filter(p => !p.ready).map(plugin => ({
    id: plugin.id, route: "/plugins", title: plugin.name, icon: plugin.icon, description: plugin.description, notReady: true,
  }))];
  const searchable = [...cards,
    { id: "plugins", route: "/plugins", title: t("zdx.label.nav.plugins"), description: t("zdx.text.home.plugins") },
    { id: "settings", route: "/settings", title: t("zdx.label.nav.settings"), description: t("zdx.text.home.settings") },
  ];
  const searching = query.trim().length > 0;
  const { commands, plugin: target, term } = parseHomeQuery(query, installedAll.filter(p =>
    p.ready && p.searchCommand && presence.pluginOn[p.id] !== false).map(p => p.id));
  const toolHits = target ? [] : searchable.filter(card => homeMatches(term, card.title, card.description)
    || card.id.toLowerCase().startsWith(term.toLowerCase()))
    .map(card => toolHit(card.id, card.route, card.title, card.description));
  if (!target && presence.screenshotOn) {
    for (const mode of ["capture", "scroll", "record", "ocr"] as const) {
      const title = t(`zdx.label.home.${mode}`);
      const subtitle = t("zdx.label.nav.screenshot");
      if (homeMatches(term, title, mode + " " + subtitle)) {
        toolHits.push({ id: "action:" + mode, group: "tool", mode, title, subtitle, usedAt: 0 });
      }
    }
  }
  const pending = isDesktop() && searching && !commands && (batch?.query !== query.trim() || !batch.complete);
  const hits = commands ? [] : visibleSearchHits(query, batch);
  const results = searching ? rankHomeHits([...hits, ...toolHits], term) :
    palette ? toolHits : [];
  const index = Math.max(0, results.findIndex(hit => hit.id === selected));
  const selectedId = results[index]?.id;
  useLayoutEffect(() => {
    if (active && selectedId) document.getElementById(scope + "-hit-" + selectedId)?.scrollIntoView({ block: "nearest" });
  }, [active, scope, selectedId, index]);
  const empty = searching && results.length === 0;

  useEffect(() => {
    if (!isDesktop() || !active || commands || !debounced || debounced !== query.trim()) return;
    let generation = 0;
    const load = async () => {
      const current = ++generation;
      const sources = [
        ...(target ? [] : [
          async () => (await clipboardStatus()).enabled
            ? (await clipboardList({ query: debounced, limit: SEARCH_LIMIT })).items.map(clipHit) : [],
          async () => (await screenshotGetSettings()).enabled
            ? (await screenshotLibrary(debounced)).slice(0, SEARCH_LIMIT).map(shotHit) : [],
        ]),
        ...installedAll.filter(p => (!target || p.id === target) && p.ready && p.searchCommand && presence.pluginOn[p.id] !== false)
          .map(plugin => async () => readPluginHits(plugin.id, await pluginCall(plugin.id, plugin.searchCommand ?? "", {
            query: term, ...(target ? { scoped: true } : {}), limit: SEARCH_LIMIT, language: i18n.language || "zh-CN",
          }), SEARCH_LIMIT).map(hit => ({ ...hit, subtitle: [plugin.name, hit.subtitle].filter(Boolean).join(" · ") }))),
      ];
      await collectSearchHits(debounced, sources, next => {
        if (current === generation) setBatch(next);
      });
    };
    void load();
    const stops = [
      listen("clipboard://changed", () => { void load(); }),
      listen("screenshot://library", () => { void load(); }),
      listen("plugin://changed", () => { void load(); }),
    ];
    return () => {
      generation++;
      for (const stop of stops) void stop.then((unlisten) => unlisten());
    };
  }, [active, commands, target, term, debounced, i18n.language, installedAll, presence.pluginOn, query]);

  async function activateHit(hit: HomeHit) {
    setNotice("");
    try {
      if (hit.mode) {
        try {
          await screenshotStartMode(hit.mode);
          onDismiss?.();
        } catch (error) {
          setNotice(screenshotErrorText(t, toScreenshotError(error)));
        }
        return;
      }
      if (hit.clipId != null) {
        await clipboardCopy(hit.clipId);
        setNotice(t("zdx.text.clipboard.copied"));
        onDismiss?.();
        return;
      }
      if (hit.shotId != null) {
        await screenshotLibraryCopy(hit.shotId);
        setNotice(t("zdx.text.clipboard.copied"));
        onDismiss?.();
        return;
      }
      onDismiss?.();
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
    setSelected(results[(index + delta + results.length) % results.length].id);
  }

  return (
    <div className={palette ? "flex max-h-[60vh] flex-col overflow-hidden" : "flex min-h-0 flex-1 flex-col overflow-auto px-6 pb-8"}>
      <div className={palette ? "flex min-h-0 flex-col gap-3" : "mx-auto flex w-full max-w-[608px] shrink-0 flex-col gap-5 py-5"}
        style={palette ? undefined : { marginTop: "clamp(8px, calc(50vh - 274px), 200px)" }}>
        {!palette && (
          <h1 className="m-0 flex items-center justify-center gap-3 text-[34px] font-semibold tracking-[-1.3px]" style={{ color: token.colorText }}>
            <img src={appIcon} width={48} height={48} alt="" />Pixo
          </h1>
        )}
        <Input
          style={palette ? { height: 44, fontSize: 16 } : { height: 48, borderRadius: 16, paddingInline: 16, fontSize: 15, background: token.colorBgElevated }}
          className={palette ? undefined : "pixo-launch-search"}
          id={scope + "-search"} role="combobox" aria-expanded={results.length > 0}
          ref={(node) => {
            searchRef.current = node;
          }}
          allowClear
          prefix={<SearchOutlined />}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected("");
            setBatch(null);
            setNotice("");
          }}
          suffix={pending ? <Spin size="small" /> : palette ? <span /> : <Kbd>{host === "macos" ? "⌘K" : "Ctrl+K"}</Kbd>}
          placeholder={t(palette ? "zdx.placeholder.home.palette" : "zdx.placeholder.home.search")}
          aria-label={t("zdx.label.home.search")}
          aria-controls={results.length ? scope + "-results" : undefined}
          aria-activedescendant={results[index] ? `${scope}-hit-${results[index].id}` : undefined}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              move(1);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              move(-1);
            } else if (event.key === "Escape" && query) {
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
              setBatch(null);
              setSelected("");
              setNotice("");
            } else if (event.key === "Enter") {
              const hit = results[index] ?? results[0];
              if (hit) {
                event.preventDefault();
                void activateHit(hit);
                return;
              }
            }
          }}
        />
        {notice && <Typography.Text type="secondary">{notice}</Typography.Text>}
        {(searching || palette) && (
          <div className={palette ? "min-h-0 overflow-auto" : "max-h-[min(40vh,360px)] overflow-auto"}>
            <HomeHits
              scope={scope}
              items={results}
              index={index}
              language={i18n.language}
              onHover={i => setSelected(results[i].id)}
              onOpen={(hit) => void activateHit(hit)}
            />
          </div>
        )}
        {palette && (
          <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: token.colorTextSecondary }}>
            <Kbd>↑ ↓</Kbd>{t("zdx.label.home.select")}
            <Kbd>↵</Kbd>{t("zdx.label.home.run")}
            <Kbd>Esc</Kbd>{t("zdx.label.home.back")}
            <Button type="text" size="small" className="ml-auto" onClick={() => {
              setQuery("> ");
              setSelected("");
              setBatch(null);
              setNotice("");
              searchRef.current?.focus();
            }}>{t("zdx.label.home.commands")}</Button>
          </div>
        )}
        {!palette && !searching && (
          <section aria-label={t("zdx.label.nav.tools")} className="mt-1 grid w-full grid-cols-4 gap-y-2">
            {cards.map(card => <LauncherItem key={card.id} card={card} onOpen={() => navigate(card.route)} />)}
          </section>
        )}
        {empty && !pending && <Typography.Text type="secondary">{t("zdx.text.home.noMatch")}</Typography.Text>}
      </div>
    </div>
  );
}

function HomeHits({
  scope,
  title,
  items,
  index,
  language,
  onHover,
  onOpen,
}: {
  scope: string;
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
      <div id={title ? undefined : scope + "-results"} role="listbox" aria-label={title ?? t("zdx.label.home.results")} className="flex flex-col gap-1">
        {items.map((item, itemIndex) => {
          const selected = itemIndex === index;
          return (
            <button
              key={item.id}
              id={`${scope}-hit-${item.id}`}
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
              onMouseMove={() => onHover?.(itemIndex)}
              onClick={() => onOpen(item)}
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium leading-5">{item.title}</span>
                <span className="block truncate text-[12px] leading-4" style={{ color: token.colorTextSecondary }}>
                  {item.group === "tool" || item.group === "plugin" ? item.subtitle : `${groupLabel(t, item.group)}${item.subtitle ? ` · ${item.subtitle}` : ""}`}
                </span>
              </span>
              <span className="shrink-0 text-xs" style={{ color: selected ? token.colorPrimaryText : token.colorTextSecondary }}>
                {t(item.mode ? "zdx.label.home.run" : item.clipId != null || item.shotId != null ? "zdx.label.clipboard.copy" :
                  "zdx.label.home.open")}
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
  return t("zdx.label.home.title");
}

function LauncherItem({ card, onOpen }: { card: WorkspaceTool; onOpen: () => void }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const status = card.notReady ? t("zdx.label.home.notReady") : card.off ? t("zdx.label.home.off") : card.update ? t("zdx.label.home.update") : "";
  return (
    <Tooltip title={card.description} mouseEnterDelay={0.65}>
      <button type="button" className="pixo-launch-item box-border flex min-w-0 w-full flex-col items-center gap-2 rounded-2xl px-2 py-3"
        onClick={onOpen} style={{ color: token.colorText }}>
        <span className="relative inline-flex" style={{ opacity: card.off || card.notReady ? 0.55 : 1 }}>
          <ToolGlyph id={card.id} icon={card.icon} size={52} />
          {card.favorite && <span aria-hidden="true" className="absolute right-[-5px] top-[-5px] inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px]"
            style={{ background: token.colorBgElevated, color: token.colorPrimary }}><PushpinFilled /></span>}
        </span>
        <span className="w-full truncate text-[14px] font-medium">{card.title}</span>
        {status && <span className="text-xs" style={{ color: card.update && !card.off ? token.colorPrimary : token.colorTextSecondary }}>{status}</span>}
      </button>
    </Tooltip>
  );
}
