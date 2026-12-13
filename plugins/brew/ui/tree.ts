import type { BrewFilter, BrewPackage } from "@plugins/brew/ui/types";
import { allowsKind, installedMatches } from "@plugins/brew/ui/list";

export type BrewTreeNode = {
  item: BrewPackage;
  anchor: boolean;
  children: BrewTreeNode[];
};

export function dependencyTree(items: BrewPackage[], filter: BrewFilter, query: string): BrewTreeNode[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const incoming = new Set<string>();
  for (const item of items) {
    for (const id of item.dependencies) {
      if (byId.has(id) && id !== item.id) incoming.add(id);
    }
  }

  const reached = new Set<string>();
  const roots = items.filter((item) => !incoming.has(item.id));
  const tree = roots.map((item) => expand(item, byId, new Set(), reached));
  for (const item of items) {
    if (!reached.has(item.id)) tree.push(expand(item, byId, new Set(), reached));
  }
  tree.sort(byName);

  return tree.flatMap((node) => {
    const pruned = prune(node, filter, query);
    return pruned ? [pruned] : [];
  });
}

function expand(
  item: BrewPackage,
  byId: Map<string, BrewPackage>,
  trail: Set<string>,
  reached: Set<string>,
): BrewTreeNode {
  const anchor = !reached.has(item.id);
  reached.add(item.id);
  const next = new Set(trail);
  next.add(item.id);
  const children = item.dependencies.flatMap((id) => {
    const child = byId.get(id);
    if (!child || next.has(child.id)) return [];
    return [expand(child, byId, next, reached)];
  });
  children.sort(byName);
  return { item, anchor, children };
}

function prune(node: BrewTreeNode, filter: BrewFilter, query: string): BrewTreeNode | null {
  const matched = allowsKind(filter, node.item.kind) && installedMatches(node.item, query);
  const children = node.children.flatMap((child) => {
    const next = prune(child, filter, matched ? "" : query);
    return next ? [next] : [];
  });
  if (!matched && children.length === 0) return null;
  return { ...node, children };
}

function byName(left: BrewTreeNode, right: BrewTreeNode) {
  return left.item.displayName.localeCompare(right.item.displayName, undefined, { sensitivity: "base" })
    || left.item.name.localeCompare(right.item.name);
}

export type BrewTableRow = {
  key: string;
  item: BrewPackage;
  anchor: boolean;
  children?: BrewTableRow[];
};

export function toTableRows(nodes: BrewTreeNode[], path = ""): BrewTableRow[] {
  return nodes.map((node) => {
    const key = path ? `${path}/${node.item.id}` : node.item.id;
    const children = toTableRows(node.children, key);
    return {
      key,
      item: node.item,
      anchor: node.anchor,
      ...(children.length > 0 ? { children } : {}),
    };
  });
}

export function branchKeys(rows: BrewTableRow[]): string[] {
  const keys: string[] = [];
  for (const row of rows) {
    if (!row.children?.length) continue;
    keys.push(row.key, ...branchKeys(row.children));
  }
  return keys;
}

export function ancestorKeys(rows: BrewTableRow[], id: string): string[] {
  const keys: string[] = [];
  const walk = (list: BrewTableRow[]): boolean => {
    let found = false;
    for (const row of list) {
      const nested = row.children ? walk(row.children) : false;
      if (nested) keys.push(row.key);
      if (row.item.id === id || nested) found = true;
    }
    return found;
  };
  walk(rows);
  return keys;
}
