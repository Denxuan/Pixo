export function matchingTools<T extends { id: string; labelKey: string; textKey: string }>(
  tools: readonly T[], query: string, translate: (key: string) => string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...tools];
  const rank = (tool: T) => {
    const title = translate(tool.labelKey).toLowerCase();
    if (tool.id === needle || title === needle) return 0;
    if (title.includes(needle) || tool.id.includes(needle)) return 1;
    return translate(tool.textKey).toLowerCase().includes(needle) ? 2 : 3;
  };
  return tools.map(tool => ({ tool, score: rank(tool) }))
    .filter(item => item.score < 3)
    .sort((a, b) => a.score - b.score)
    .map(item => item.tool);
}
