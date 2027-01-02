import { blankField } from "@plugins/api/ui/model";
import type { Body, Field } from "@plugins/api/ui/types";

type UrlParts = { prefix: string; path: string; suffix: string };

export function pathNames(url: string): string[] {
  const names: string[] = [];
  const path = splitUrl(url).path;
  const pattern = /\{([A-Za-z_][\w-]*)\}|:([A-Za-z_][\w-]*)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(path))) {
    if (match[1] && path.charAt(match.index - 1) === "{") continue;
    const name = match[1] || match[2];
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

export function syncPathFields(url: string, fields: Field[]): Field[] {
  return pathNames(url).map((name) => fields.find((field) => field.name === name) ?? { ...blankField(), name });
}

export function appendPathToken(url: string): string {
  const parts = splitUrl(url);
  const taken = new Set(pathNames(url));
  let name = "id";
  let index = 2;
  while (taken.has(name)) {
    name = `id${index}`;
    index += 1;
  }
  const path = parts.path.endsWith("/") && parts.path.length > 1 ? parts.path.slice(0, -1) : parts.path;
  return `${parts.prefix}${path}/:${name}${parts.suffix}`;
}

export function removePathToken(url: string, name: string): string {
  const parts = splitUrl(url);
  const token = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const path = parts.path
    .replace(new RegExp(`/:${token}(?=/|$)`), "")
    .replace(new RegExp(`/\\{${token}\\}(?=/|$)`), "");
  return `${parts.prefix}${path}${parts.suffix}`;
}

export function enabledFieldCount(fields: Field[]): number {
  return fields.filter(field => field.enabled && field.name.trim()).length;
}

export function bodyCount(body: Body): number {
  if (body.kind === "json" || body.kind === "text") return body.text.trim() ? 1 : 0;
  if (body.kind === "form") return body.fields.filter((field) => field.name || field.value).length;
  if (body.kind === "multipart") return body.fields.filter((part) => part.name || (part.kind === "text" ? part.value : part.path)).length;
  if (body.kind === "file") return body.path ? 1 : 0;
  return 0;
}

function splitUrl(url: string): UrlParts {
  const hashAt = url.indexOf("#");
  const withoutHash = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const hash = hashAt >= 0 ? url.slice(hashAt) : "";
  const queryAt = withoutHash.indexOf("?");
  const beforeQuery = queryAt >= 0 ? withoutHash.slice(0, queryAt) : withoutHash;
  const query = queryAt >= 0 ? withoutHash.slice(queryAt) : "";
  const scheme = beforeQuery.indexOf("://");
  let pathAt = 0;
  if (scheme >= 0) {
    const slash = beforeQuery.indexOf("/", scheme + 3);
    pathAt = slash >= 0 ? slash : beforeQuery.length;
  }
  return { prefix: beforeQuery.slice(0, pathAt), path: beforeQuery.slice(pathAt), suffix: query + hash };
}
