import type { Collection, Draft, Extraction, ScopeAuth, Variable } from "@plugins/api/ui/types";

export const validVariable = /^[A-Za-z_]\w{0,63}$/;
export const validPath = /^\$(?:\.[\w-]+|\[\d+\])+$/;

export function inheritedAuth(collection: Collection | null | undefined, folder: number | null): ScopeAuth | undefined {
  const seen = new Set<number>();
  while (collection && folder && !seen.has(folder)) {
    seen.add(folder);
    const config = collection.scopeAuth?.[folder];
    if (config) return config;
    folder = collection.folders.find(item => item.id === folder)?.parentId ?? null;
  }
  return collection?.scopeAuth?.[0];
}

export function resolveDraft(draft: Draft, collections: Collection[]): Draft {
  const key = draft.document.protocol === "grpc" ? "grpc" : "http";
  const request = draft.document[key];
  if (!request || request.auth.kind !== "inherit") return draft;
  const config = inheritedAuth(collections.find(item => item.id === draft.collectionId), draft.folderId);
  return {
    ...draft,
    document: { ...draft.document, [key]: { ...request, auth: config?.auth ?? { kind: "none" } } },
    authSecret: config?.variable ? "{{" + config.variable + "}}" : "",
  };
}

export function extractValues(body: string, rules: Extraction[]) {
  const data: unknown = JSON.parse(body);
  return rules.map(rule => {
    if (!validVariable.test(rule.name) || !validPath.test(rule.path)) throw new Error("invalid_rule");
    let value = data;
    for (const [, key, index] of rule.path.matchAll(/\.([\w-]+)|\[(\d+)\]/g)) {
      const part = key ?? index;
      if (!value || typeof value !== "object" || !Object.prototype.hasOwnProperty.call(value, part)) throw new Error("missing_value");
      value = (value as Record<string, unknown>)[part];
    }
    if ((typeof value !== "string" && typeof value !== "number") || !String(value).trim() || /[\r\n]/.test(String(value)) || new TextEncoder().encode(String(value)).length > 8192) throw new Error("invalid_value");
    return { ...rule, value: String(value) };
  });
}

export function variableNames(...groups: Pick<Variable, "name">[][]) {
  return [...new Set(groups.flat().map(v => v.name))].sort();
}

export function completion(text: string, cursor: number, names: string[]) {
  const match = /\{\{(\w*)$/.exec(text.slice(0, cursor));
  if (!match) return null;
  const options = names.filter(name => name.toLowerCase().startsWith(match[1].toLowerCase()));
  const end = cursor + (/^\w*\}\}/.exec(text.slice(cursor))?.[0].length ?? 0);
  return { start: match.index, end, options };
}
