import type { Lang } from "./i18n";

export const CATALOG_URL = "https://github.com/Denxuan/Pixo/releases/download/plugins/plugins.json";

export type LocalizedText = {
  "zh-CN"?: string;
  en?: string;
};

export type CatalogPlugin = {
  name: string;
  displayName: LocalizedText;
  description: LocalizedText;
  version: string;
  platforms: string[];
  order: number;
  permissions: string[];
  process: string[];
  category?: LocalizedText & { id?: string };
};

export function localized(text: LocalizedText | undefined, lang: Lang): string {
  if (!text) return "";
  return text[lang] || text["zh-CN"] || text.en || "";
}

export function parseCatalog(data: unknown): CatalogPlugin[] {
  if (!data || typeof data !== "object" || !("plugins" in data) || !Array.isArray(data.plugins)) {
    throw new Error("invalid_catalog");
  }
  const plugins = data.plugins.map((item) => parsePlugin(item));
  return plugins.sort((left, right) => left.order - right.order || left.name.localeCompare(right.name));
}

function parsePlugin(item: unknown): CatalogPlugin {
  if (!item || typeof item !== "object") throw new Error("invalid_catalog");
  const plugin = item as Record<string, unknown>;
  const name = readString(plugin.name);
  const version = readString(plugin.version);
  if (!name || !version) throw new Error("invalid_catalog");
  return {
    name,
    displayName: readLocalized(plugin.displayName),
    description: readLocalized(plugin.description),
    version,
    platforms: readStringList(plugin.platforms),
    order: typeof plugin.order === "number" ? plugin.order : 0,
    permissions: readStringList(plugin.permissions),
    process: readStringList(plugin.process),
    category: plugin.category && typeof plugin.category === "object" ? readLocalized(plugin.category) : undefined,
  };
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function readLocalized(value: unknown): LocalizedText {
  if (!value || typeof value !== "object") return {};
  const text = value as Record<string, unknown>;
  return {
    "zh-CN": typeof text["zh-CN"] === "string" ? text["zh-CN"] : undefined,
    en: typeof text.en === "string" ? text.en : undefined,
  };
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
