import type { useToolPresence } from "@/hooks/useToolPresence";

export type WorkspaceTool = {
  id: string;
  route: string;
  title: string;
  description: string;
  icon: string;
  off?: boolean;
  update?: boolean;
  favorite?: boolean;
  notReady?: boolean;
};

export function useWorkspaceTools(presence: ReturnType<typeof useToolPresence>): WorkspaceTool[] {
  const { t } = useTranslation();
  return [
    { id: "clipboard", route: "/clipboard", title: t("zdx.label.nav.clipboard"), icon: "CopyOutlined",
      description: t("zdx.text.clipboard.description"), off: presence.clipboardOn === false },
    { id: "screenshot", route: "/screenshot", title: t("zdx.label.nav.screenshot"), icon: "ScissorOutlined",
      description: t("zdx.text.intro.tool.screenshot"), off: presence.screenshotOn === false },
    ...presence.plugins.filter(p => p.route.length > 1).map(plugin => ({
      id: plugin.id, route: plugin.route, title: plugin.name, icon: plugin.icon, description: plugin.description,
      off: presence.pluginOn[plugin.id] === false, favorite: presence.favorites.includes(plugin.id),
      update: presence.pluginUpdateIds.includes(plugin.id),
    })),
  ];
}
