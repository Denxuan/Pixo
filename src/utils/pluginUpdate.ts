export function membersChanged(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return true;
  const seen = new Set(right);
  return left.some((item) => !seen.has(item));
}
