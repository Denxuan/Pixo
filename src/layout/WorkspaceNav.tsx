import ToolGlyph from "@/components/ToolGlyph";
import type { WorkspaceTool } from "@/hooks/useWorkspaceTools";
import { activeTool } from "@/utils/workspace";

type NavigationProps = {
  tools: WorkspaceTool[];
  shortcut: string;
  updates: number;
};

export function ToolSwitcher({ tools, shortcut, updates, title, search }: NavigationProps & {
  title: ReactNode; search: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const current = activeTool(tools, pathname);
  const selected = current?.route ?? (pathname.startsWith("/settings") ? "/settings" : pathname);
  return (
    <Dropdown trigger={["click"]} placement="bottomLeft" menu={{
      selectedKeys: [selected],
      style: { width: 268, maxHeight: "75vh", overflowY: "auto" },
      onClick: ({ key }) => {
        if (key === "search") search();
        else if (key !== pathname) navigate(key);
      },
      items: [
        { key: "search", icon: <SearchOutlined />, label: t("zdx.label.home.quickSearch"), extra: shortcut + "K" },
        { type: "divider" },
        ...tools.map((tool, i) => ({
          key: tool.route, icon: <span className="mr-2 inline-flex"><ToolGlyph id={tool.id} icon={tool.icon} size={22} /></span>,
          label: <span className="block truncate">{tool.off ? t("zdx.label.nav.toolOff", { name: tool.title }) : tool.title}</span>,
          extra: i < 9 ? shortcut + (i + 1) : undefined,
        })),
        { type: "divider" },
        { key: "/plugins", icon: <Badge dot={updates > 0}><AppstoreOutlined /></Badge>, label: t("zdx.label.nav.plugins") },
        { key: "/settings", icon: <SettingOutlined />, label: t("zdx.label.nav.settings"), extra: shortcut + "," },
      ],
    }}>
      <Button type="text" className="max-w-[260px]" title={t("zdx.label.nav.switchTool")} aria-haspopup="menu">
        {current && <ToolGlyph id={current.id} icon={current.icon} size={22} />}
        <span className="min-w-0 truncate font-semibold">{title}</span>
        <RightOutlined aria-hidden="true" rotate={90} style={{ fontSize: 10 }} />
      </Button>
    </Dropdown>
  );
}
