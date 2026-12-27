import { matchingTools } from "@plugins/devtools/ui/toolSearch";
import { TOOLS, type ToolId } from "@plugins/devtools/ui/tools";

export default function ToolCards({ onOpen }: { onOpen: (id: ToolId) => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const matches = matchingTools(TOOLS, query, key => t(key));
  return (
    <div className="flex flex-col gap-3">
      <Input allowClear value={query} aria-label={t("zdx.label.devtools.searchTools")}
        placeholder={t("zdx.placeholder.devtools.toolQuery")} onChange={event => setQuery(event.target.value)}
        onPressEnter={event => { if (!event.nativeEvent.isComposing && matches[0]) onOpen(matches[0].id); }} />
      {!matches.length && <Typography.Text type="secondary">{t("zdx.text.devtools.noTools")}</Typography.Text>}
      <div className="grid gap-2.5 pb-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))" }}>
      {matches.map((tool) => (
        <ToolCard
          key={tool.id}
          icon={tool.icon}
          title={t(tool.labelKey)}
          description={t(tool.textKey)}
          onOpen={() => onOpen(tool.id)}
        />
      ))}
      </div>
    </div>
  );
}

function ToolCard({ icon: Icon, title, description, onOpen }: { icon: (typeof TOOLS)[number]["icon"]; title: string; description: string; onOpen: () => void }) {
  const { token } = antdTheme.useToken();
  return (
    <button
      type="button"
      className="pixo-home-card flex min-h-[76px] w-full cursor-pointer items-center gap-3 px-3.5 py-3 text-left"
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
        style={{ borderRadius: token.borderRadius, background: token.colorFillQuaternary, color: token.colorTextSecondary }}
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
