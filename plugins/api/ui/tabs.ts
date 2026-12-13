export function requestTabKey(id: number) {
  return `request:${id}`;
}

export function historyTabKey(id: number) {
  return `history:${id}`;
}

export function scratchTabKey(seed: number) {
  return `scratch:${seed}`;
}

export function tabCloseTargets(keys: string[], key: string, mode: "one" | "others" | "right" | "all"): string[] {
  if (mode === "all") return keys.slice();
  const index = keys.indexOf(key);
  if (index < 0) return [];
  if (mode === "one") return [key];
  if (mode === "others") return keys.filter((item) => item !== key);
  return keys.slice(index + 1);
}

export function tabsAfterCloseMany<T extends { key: string }>(
  tabs: T[],
  activeKey: string | null,
  keys: string[],
  prefer: string | null,
): { tabs: T[]; activeKey: string | null } {
  const drop = new Set(keys);
  const next = tabs.filter((tab) => !drop.has(tab.key));
  if (activeKey && next.some((tab) => tab.key === activeKey)) return { tabs: next, activeKey };
  if (prefer && next.some((tab) => tab.key === prefer)) return { tabs: next, activeKey: prefer };
  return { tabs: next, activeKey: next[0]?.key ?? null };
}

export function tabsAfterClose<T extends { key: string }>(
  tabs: T[],
  activeKey: string | null,
  key: string,
): { tabs: T[]; activeKey: string | null } {
  const index = tabs.findIndex((tab) => tab.key === key);
  if (index < 0) return { tabs, activeKey };
  const next = tabs.filter((tab) => tab.key !== key);
  if (activeKey !== key) return { tabs: next, activeKey };
  return { tabs: next, activeKey: next[index]?.key ?? next[index - 1]?.key ?? null };
}

export function retargetTab<T extends { key: string }>(
  tabs: T[],
  activeKey: string | null,
  from: string,
  to: string,
  patch: (tab: T) => T,
): { tabs: T[]; activeKey: string | null } {
  if (!tabs.some((tab) => tab.key === from)) return { tabs, activeKey };
  const next = tabs.flatMap((tab) => {
    if (tab.key === to && from !== to) return [];
    if (tab.key !== from) return [tab];
    return [patch({ ...tab, key: to })];
  });
  return { tabs: next, activeKey: activeKey === from ? to : activeKey };
}

export function folderSubtreeIds(folders: { id: number; parentId: number | null }[], folderId: number): number[] {
  const ids = new Set<number>([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders) {
      if (folder.parentId != null && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        grew = true;
      }
    }
  }
  return [...ids];
}
