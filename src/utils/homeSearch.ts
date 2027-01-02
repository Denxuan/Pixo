import type { ClipSummary } from "@/types/clipboard";
import type { ShotFile } from "@/types/screenshot";

export type HomeHitGroup = "clipboard" | "screenshot" | "plugin" | "tool";

export type HomeHit = {
  id: string;
  group: HomeHitGroup;
  title: string;
  subtitle: string;
  usedAt: number;
  pluginId?: string;
  hostId?: number;
  focus?: string;
  mode?: "capture" | "scroll" | "record" | "ocr";
  route?: string;
  clipId?: number;
  shotId?: number;
};

const GROUP_ORDER: Record<HomeHitGroup, number> = {
  clipboard: 0,
  screenshot: 1,
  plugin: 2,
  tool: 3,
};

export function parseHomeQuery(raw: string, plugins: string[]) {
  const input = raw.trim();
  if (input.startsWith(">")) return { commands: true, term: input.slice(1).trim() };
  const match = /^(\S+)\s+(.+)$/.exec(input);
  const prefix = match?.[1].toLowerCase();
  const plugin = prefix && (plugins.find(id => id.toLowerCase() === prefix)
    ?? plugins.find(id => id.toLowerCase() === prefix + "s"));
  if (match && plugin) return { commands: false, plugin, term: match[2] };
  return { commands: false, term: input };
}

function relevance(hit: HomeHit, term: string) {
  if (!term) return 0;
  const title = hit.title.toLowerCase();
  if (hit.group === "tool" && (hit.id === "tool:" + term || title === term)) return 5;
  if (title === term) return 4;
  if (title.startsWith(term)) return 3;
  if (title.includes(term)) return 2;
  return 1;
}

export function rankHomeHits(hits: HomeHit[], query = ""): HomeHit[] {
  const term = query.trim().toLowerCase();
  return [...hits].sort((left, right) => (
    relevance(right, term) - relevance(left, term)
    || right.usedAt - left.usedAt
    || GROUP_ORDER[left.group] - GROUP_ORDER[right.group]
    || left.title.localeCompare(right.title)
  ));
}

export function clipHit(item: ClipSummary): HomeHit {
  const title = item.label?.trim() || item.preview.trim() || item.fileNames.join(", ") || item.kind;
  return {
    id: `clipboard:${item.id}`,
    group: "clipboard",
    title,
    subtitle: item.kind,
    usedAt: item.lastCopiedAt,
    clipId: item.id,
  };
}

export function shotHit(item: ShotFile): HomeHit {
  return {
    id: `screenshot:${item.id}`,
    group: "screenshot",
    title: item.text?.trim() || item.name,
    subtitle: item.kind,
    usedAt: item.createdAt,
    shotId: item.id,
  };
}

export function readPluginHits(pluginId: string, value: unknown, limit = 6): HomeHit[] {
  if (!pluginId || !value || typeof value !== "object") return [];
  const items = (value as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const hits: HomeHit[] = [];
  for (const item of items) {
    if (hits.length >= limit) break;
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const localId = typeof record.id === "string" ? record.id.trim() : "";
    const title = typeof record.title === "string" ? record.title.trim() : "";
    if (!localId || !title || localId.length > 80 || title.length > 120) continue;
    const subtitle = typeof record.subtitle === "string" ? record.subtitle.trim().slice(0, 160) : "";
    const usedAt = typeof record.usedAt === "number" && Number.isFinite(record.usedAt) ? record.usedAt : 0;
    const hostId = typeof record.hostId === "number" && Number.isInteger(record.hostId) && record.hostId >= 0
      ? record.hostId
      : undefined;
    const focus = typeof record.focus === "string" && record.focus.trim() && record.focus.length <= 120
      ? record.focus.trim()
      : undefined;
    hits.push({
      id: `${pluginId}:${localId}`,
      group: "plugin",
      title,
      subtitle,
      usedAt,
      pluginId,
      hostId,
      focus,
    });
  }
  return hits;
}

export function toolHit(id: string, route: string, title: string, subtitle: string): HomeHit {
  return {
    id: `tool:${id}`,
    group: "tool",
    title,
    subtitle,
    usedAt: 0,
    route,
  };
}

export type SearchBatch = { query: string; hits: HomeHit[]; complete: boolean };

export async function collectSearchHits(
  query: string,
  sources: Array<() => Promise<HomeHit[]>>,
  publish: (batch: SearchBatch) => void,
) {
  const batches: HomeHit[][] = [];
  await Promise.allSettled(sources.map(async (source, index) => {
    batches[index] = await source();
    if (batches[index].length) publish({ query, hits: batches.flat(), complete: false });
  }));
  publish({ query, hits: batches.flat(), complete: true });
}

export function visibleSearchHits(query: string, batch: SearchBatch | null) {
  return batch?.query === query.trim() ? batch.hits : [];
}
