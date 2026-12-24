import { TOOLS, type ToolId } from "@plugins/devtools/ui/tools";

export default function ToolCards({ onOpen }: { onOpen: (id: ToolId) => void }) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-1 gap-2.5 pb-2 sm:grid-cols-2">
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
        <span className="mt-0.5 line-clamp-2 block text-[12px] leading-4" style={{ color: token.colorTextSecondary }}>{description}</span>
      </span>
    </button>
  );
}
