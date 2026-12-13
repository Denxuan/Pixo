import { TOOLS, type ToolId } from "@plugins/devtools/ui/tools";

export default function ToolCards({ onOpen }: { onOpen: (id: ToolId) => void }) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-1 gap-4 pb-2 md:grid-cols-2 xl:grid-cols-4">
      {TOOLS.map((tool) => (
        <ToolCard
          key={tool.id}
          icon={tool.icon}
          title={t(tool.labelKey)}
          description={t(tool.textKey)}
          onOpen={() => onOpen(tool.id)}
        />
      ))}
    </div>
  );
}

function ToolCard({ icon: Icon, title, description, onOpen }: { icon: (typeof TOOLS)[number]["icon"]; title: string; description: string; onOpen: () => void }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [hover, setHover] = useState(false);
  return (
    <button
      type="button"
      className="m-0 flex h-full cursor-pointer flex-col items-start rounded-2xl border border-solid p-5 text-left transition duration-150"
      style={{
        background: token.colorBgElevated,
        borderColor: hover ? token.colorSuccess : token.colorBorderSecondary,
        boxShadow: hover ? token.boxShadow : token.boxShadowTertiary,
        color: token.colorText,
        font: "inherit",
      }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
      onClick={onOpen}
    >
      <span
        className="flex h-10 w-10 items-center justify-center rounded-xl text-lg"
        style={{ background: token.colorSuccessBg, color: token.colorSuccess }}
      >
        <Icon />
      </span>
      <span className="mt-4 block text-[15px] font-semibold leading-snug">{title}</span>
      <span className="mt-1 block text-xs" style={{ color: token.colorSuccessText }}>{t("zdx.label.devtools.category")}</span>
      <span className="mt-2 line-clamp-2 text-sm leading-relaxed" style={{ color: token.colorTextSecondary }}>{description}</span>
    </button>
  );
}
