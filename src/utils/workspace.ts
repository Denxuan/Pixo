export type WorkspaceItem = { id: string; route: string };

export function activeTool<T extends WorkspaceItem>(tools: T[], pathname: string) {
  return tools.find(tool => pathname === tool.route || pathname.startsWith(tool.route + "/"));
}
