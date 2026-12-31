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
  lts?: boolean;
  alreadyInstalled?: boolean;
  unknown?: boolean;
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
export type Action = "install" | "update" | "uninstall" | "set_default" | "finish_update";
export type Change = {
  action: Action;
  tool: Tool;
  version: string;
  setDefault: boolean;
  previous?: string;
  migrate?: boolean;
  prune?: boolean;
};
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

export type Scope = "shared" | "local";
type VersionFile = { versions: Project["versions"]; locked: Tool[] };
export type Workspace = Project &
  Record<Scope, VersionFile> & {
    revision: number;
    directory: string;
    detected?: Partial<Record<Tool, { version: string; source: string }>>;
  };
export function projectChoices(project: Workspace, scope: Scope, installed: Release[]) {
  const active = projectRows(project, installed);
  return ids
    .map((tool) => {
      const saved = project[scope].versions[tool];
      const options = [...new Set(installed.filter((i) => i.tool === tool).map((i) => i.version))];
      return {
        tool,
        saved,
        options,
        effective: active.find((r) => r.tool === tool),
        override: scope === "shared" ? project.local.versions[tool] : undefined,
        locked: project[scope].locked.includes(tool),
      };
    })
    .sort(
      (a, b) =>
        Number(!!b.effective) - Number(!!a.effective) || Number(!!b.options.length) - Number(!!a.options.length),
    );
}

// Java catalogs often retain only the newest patch of each vendor/major.
function branch(version: string) {
  const match = /^v?(\d+)(?:\.\d+)*(?:\+\d+)?(-[a-z]+)?$/i.exec(version);
  return match ? match[1] + (match[2] ?? "").toLowerCase() : undefined;
}
const versionOrder = new Intl.Collator("en", { numeric: true });
export function branchUpdates(summary: Update, installed: Release[], catalog: Release[]): Update[] {
  const { tool, current } = summary;
  const groups = new Map<string, Release[]>();
  for (const item of installed) {
    if (item.tool !== tool) continue;
    const key = branch(item.version);
    if (!key) continue;
    const rows = groups.get(key) ?? [];
    rows.push(item);
    groups.set(key, rows);
  }
  const updates: Update[] = [];
  let covered = false;
  for (const [key, rows] of groups) {
    const matching = catalog.filter((r) => r.tool === tool && branch(r.version) === key);
    const candidates = matching.filter((r) => r.lts);
    if (matching.length && !candidates.length) continue;

    const newest = rows.reduce((a, b) => (versionOrder.compare(a.version, b.version) > 0 ? a : b)).version;
    const active = rows.some((r) => r.version === current);
    covered ||= active;
    if (!candidates.length) {
      // A vendor feed can fail independently. Never replace it with a different vendor or major.
      const version = active ? current : newest;
      updates.push({ tool, current: version, latest: version, unknown: true, available: false });
      continue;
    }
    const latest = candidates.reduce((a, b) => (versionOrder.compare(a.version, b.version) > 0 ? a : b)).version;
    updates.push({
      tool,
      current: active ? current : newest,
      latest: versionOrder.compare(latest, newest) < 0 ? newest : latest,
      lts: true,
      available: versionOrder.compare(latest, newest) > 0,
      alreadyInstalled:
        active && versionOrder.compare(newest, current) > 0 && versionOrder.compare(latest, newest) <= 0,
    });
  }
  if (!updates.length || (current && !covered)) updates.unshift(summary);
  return updates;
}

export async function checkUpdates(call: Caller) {
  const installed = (await call<{ items: Release[] | null }>("sdk.installed")).items ?? [];
  const summaries = (await call<{ items: Update[] | null }>("sdk.updates")).items ?? [];
  const result: Update[] = [];
  // The plugin serializes SDK operations. Fetch each catalog once for all installed branches.
  for (const summary of summaries) {
    if (summary.tool !== "java" && summary.tool !== "nodejs") {
      result.push(summary);
      continue;
    }
    const catalog = await call<{ items: Release[] | null }>("sdk.available", { tool: summary.tool });
    if (!catalog.items?.length) throw { code: "operation" };
    result.push(...branchUpdates(summary, installed, catalog.items));
  }
  return result;
}

export function filterReleases(items: Release[], query: string, ltsOnly: boolean, hideInstalled: boolean) {
  const keyword = query.trim().toLowerCase();
  return items.filter(
    (r) => (!ltsOnly || r.lts) && (!hideInstalled || !r.installed) && r.version.toLowerCase().includes(keyword),
  );
}
