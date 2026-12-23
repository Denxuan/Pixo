import type { BrewJob } from "@plugins/brew/ui/types";

export function packageKey(kind: string, name: string) {
  return `${kind}:${name}`;
}

export function packageBusy(jobs: BrewJob[] | undefined, pending: readonly string[], kind: string, name: string) {
  const key = packageKey(kind, name);
  if (pending.includes(key)) return true;
  return (jobs ?? []).some((job) => job.kind === kind && job.name === name);
}

export function upgradingAll(jobs: BrewJob[] | undefined) {
  return (jobs ?? []).some((job) => job.phase === "upgrading" && !job.name);
}
