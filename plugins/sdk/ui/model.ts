export const tools = {
  java: "Java",
  nodejs: "Node.js",
  go: "Go",
  rust: "Rust",
  maven: "Maven",
  mvnd: "Maven Daemon",
  gradle: "Gradle",
};
export type Tool = keyof typeof tools;
export const ids = Object.keys(tools) as Tool[];
export interface Connection {
  connected: boolean;
  custom: boolean;
  version?: string;
  path?: string;
  tools?: string[];
}
export interface Release {
  tool: Tool;
  version: string;
  current: boolean;
  installed?: boolean;
  lts?: boolean;
  path?: string;
  managed?: boolean;
}
export interface Update {
  tool: Tool;
  latest: string;
  current: string;
  available: boolean;
}
export interface Project {
  found: boolean;
  file?: string;
  versions: Partial<Record<Tool, string>>;
}
export interface Check {
  name: string;
  status: string;
  path?: string;
}
export type Action = "install" | "update" | "uninstall" | "set_default";
export type Change = { action: Action; tool: Tool; version: string; setDefault: boolean };
export interface Plan {
  tool: Tool;
  version: string;
  path?: string;
  action: Action;
}
export type Caller = <T>(cmd: string, payload?: unknown) => Promise<T>;
export function projectRows(project: Project, installed: Release[]) {
  return ids.flatMap((tool) => {
    const version = project.versions[tool];
    if (!version) return [];
    const matches = installed.filter((row) => row.tool === tool && row.version === version);
    return [
      { tool, version, state: matches.some((m) => m.current) ? "default" : matches.length ? "installed" : "notExact" },
    ];
  });
}
export function codes(e: unknown): string {
  if (typeof e === "string") {
    try {
      return codes(JSON.parse(e));
    } catch {
      return "failed";
    }
  }
  if (e && typeof e === "object" && "code" in e && typeof e.code === "string" && /^[a-z_]+$/.test(e.code))
    return e.code;
  return "failed";
}
