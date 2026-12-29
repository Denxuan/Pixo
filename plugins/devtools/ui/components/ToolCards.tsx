import { matchingTools } from "@plugins/devtools/ui/toolSearch";
import { toolGroups, TOOLS, type ToolId } from "@plugins/devtools/ui/tools";

export default function ToolCards({ category, onOpen }: { category:string; onOpen: (id: ToolId) => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem("pixo-tool-stars") ?? "[]");
      return Array.isArray(ids) ? TOOLS.filter(tool => ids.includes(tool.id)).map(tool => tool.id) : [];
    } catch { return []; }
  });
  function toggle(id: ToolId) {
    const next = favorites.includes(id) ? favorites.filter(key => key !== id) : [...favorites, id];
    setFavorites(next);
    try { localStorage.setItem("pixo-tool-stars", JSON.stringify(next)); } catch { /* Session only */ }
  }
  const group = toolGroups.find(entry => entry.id === category);
  const available = TOOLS.filter(tool => !group || group.tools.includes(tool.id));
  const matches = matchingTools(available, query, key => t(key));
  if (!query.trim()) matches.sort((a,b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)));
  return (
    <div className="flex flex-col gap-3">
      <Input size="large" allowClear value={query} aria-label={t("zdx.label.devtools.searchTools")}
        placeholder={t("zdx.placeholder.devtools.toolQuery")} onChange={event => setQuery(event.target.value)}
        onPressEnter={event => { if (!event.nativeEvent.isComposing && matches[0]) onOpen(matches[0].id); }} />
      {!matches.length && <Typography.Text type="secondary">{t("zdx.text.devtools.noTools")}</Typography.Text>}
      <div className="grid gap-3 pb-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 260px), 1fr))" }}>
      {matches.map((tool) => (
        <div key={tool.id} className="relative flex min-w-0">
        <ToolCard
          accent={toolGroups.find(entry => entry.tools.includes(tool.id))?.accent || "#2983d2"}
          icon={tool.icon}
          title={t(tool.labelKey)}
          description={t(tool.textKey)}
          onOpen={() => onOpen(tool.id)}
        />
        <button type="button" className="absolute right-1 top-1 cursor-pointer border-0 bg-transparent p-1 text-base"
          style={{color:favorites.includes(tool.id) ? "var(--pixo-primary)" : "var(--pixo-muted)"}}
          aria-label={t("zdx.label.devtools.favoriteTool", {name:t(tool.labelKey)})}
          aria-pressed={favorites.includes(tool.id)} onClick={() => toggle(tool.id)}>
          {favorites.includes(tool.id) ? "★" : "☆"}
        </button>
        </div>
      ))}
      </div>
    </div>
  );
}

function ToolCard({ accent, icon: Icon, title, description, onOpen }: { accent:string; icon: (typeof TOOLS)[number]["icon"]; title: string; description: string; onOpen: () => void }) {
  const { token } = antdTheme.useToken();
  return (
    <button
      type="button"
      className="pixo-home-card flex min-h-[94px] w-full cursor-pointer items-center gap-3 pl-3.5 pr-8 py-3 text-left"
      style={{
        background: token.colorBgContainer,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        color: token.colorText,
        font: "inherit",
      }}
      onClick={onOpen}
    >
      <span
        className="flex h-9 w-9 shrink-0 items-center justify-center text-[16px]"
        style={{ borderRadius: token.borderRadius, background: accent+"1a", color: accent }}
      >
        <Icon />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-semibold leading-5">{title}</span>
        <span className="mt-0.5 line-clamp-2 text-[12px] leading-4" style={{ color: token.colorTextSecondary }}>{description}</span>
      </span>
    </button>
  );
}
