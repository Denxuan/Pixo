import { ids, type Caller, type Plan, type Release, type Tool, type Workspace } from "@plugins/sdk/ui/model";
export interface Step {
  tool: Tool;
  version: string;
  action: "install" | "uninstall" | "set_default";
  cleanup?: boolean;
  path?: string;
}
export type Review = { request: Step; plan: Plan };
export type Run = (key: string, work: () => Promise<void>) => Promise<void>;
export type DiskRow = Release & { bytes: number | null };
export function satisfies(tool: Tool, wanted: string, actual: string) {
  if (wanted === actual) return true;
  const [, number, vendor] = /^(\d+(?:\.\d+)*)(-[a-z]+)?$/.exec(wanted) ?? [];
  if (!number) return false;
  const suffix = tool === "java" ? (vendor ?? "-tem") : "";
  if (vendor && tool !== "java") return false;
  if (suffix && !actual.endsWith(suffix)) return false;
  const version = suffix ? actual.slice(0, -suffix.length) : actual;
  const segments = number.split(".").length;
  return number === version || (segments < 3 && version.startsWith(number + "."));
}
export function missing(project: Workspace, installed: Release[]): Step[] {
  const tasks: Step[] = [];
  for (const tool of ids) {
    const version = project.versions[tool] || project.detected?.[tool]?.version;
    if (version && !installed.some((i) => i.tool === tool && satisfies(tool, version, i.version)))
      tasks.push({ tool, version, action: "install" });
  }
  return tasks;
}
export function restore(rows: Release[], installed: Release[], defaults: boolean) {
  const tasks: Step[] = [];
  for (const r of rows) {
    const version = { tool: r.tool, version: r.version };
    if (
      !installed.some((i) => i.tool === r.tool && i.version === r.version) &&
      !tasks.some((i) => i.tool === r.tool && i.version === r.version)
    )
      tasks.push({ ...version, action: "install" });
  }
  if (defaults)
    for (const r of rows) {
      if (r.current && !installed.some((i) => i.tool === r.tool && i.version === r.version && i.current))
        tasks.push({ tool: r.tool, version: r.version, action: "set_default" });
    }
  return tasks;
}
export function protectedRow(row: DiskRow, project?: Workspace) {
  if (row.current || !row.managed || row.bytes === null || !row.path || row.tool === "rust") return true;
  return projectUses(row, project);
}
function projectUses(row: Release, project?: Workspace) {
  if (!project) return false;
  return [
    project.versions[row.tool],
    project.shared.versions[row.tool],
    project.local.versions[row.tool],
    project.detected?.[row.tool]?.version,
  ].some((v) => v && (v === "lts" || satisfies(row.tool, v, row.version)));
}
export async function reviewSteps(call: Caller, steps: Step[], installed: Release[], exact = false) {
  const result: Review[] = [];
  for (const request of steps) {
    // A restored default can only be planned by the SDK after its install finishes.
    const dependency = result.find(
      (i) => i.request.action === "install" && i.plan.tool === request.tool && i.plan.version === request.version,
    );
    if (dependency && request.action === "set_default") {
      result.push({ request, plan: { ...dependency.plan, action: "set_default" } });
      continue;
    }
    const plan = await call<Plan>("sdk.plan", request);
    if (plan.tool !== request.tool || ((exact || request.action !== "install") && plan.version !== request.version))
      throw { code: "expired" };
    if (request.action === "install" && installed.some((i) => i.tool === plan.tool && i.version === plan.version))
      continue;
    result.push({ request, plan });
  }
  return result;
}
export async function applyStep(call: Caller, item: Review) {
  const { request, plan } = item;
  const next = await call<Plan>("sdk.plan", request);
  if (
    next.version !== plan.version ||
    next.tool !== plan.tool ||
    next.path !== plan.path ||
    next.action !== plan.action
  )
    throw { code: "expired" };
  await call("sdk.apply", { request, plan: next, confirm: true });
}
export function amount(bytes: number, lang: string) {
  const power = Math.min(4, Math.max(0, Math.floor(Math.log2(Math.max(1, bytes)) / 10)));
  return new Intl.NumberFormat(lang, {
    style: "unit",
    unit: ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"][power],
    maximumFractionDigits: 1,
  }).format(bytes / 1024 ** power);
}

export function finishOptions(
  supported: boolean,
  installed: Release[],
  tool: Tool,
  version: string,
  project?: Workspace,
) {
  if (!supported) return;
  const old = installed.find((r) => r.tool === tool && r.current);
  if (
    !old?.managed ||
    old.version === version ||
    tool === "rust" ||
    !installed.some((r) => r.tool === tool && r.version === version && r.managed)
  )
    return;
  return {
    tool,
    version,
    previous: old.version,
    migrate: tool === "nodejs" || tool === "maven",
    prune: false,
    canPrune: !projectUses(old, project) && version.localeCompare(old.version, "en", { numeric: true }) > 0,
  };
}
