export type BrewKind = "formula" | "cask";

export type BrewJob = {
  kind: string;
  name: string;
  phase: string;
};

export type BrewStatus = {
  enabled: boolean;
  present: boolean;
  missing: boolean;
  busy: boolean;
  phase: string;
  jobs: BrewJob[];
  checkedAt: number | null;
};

export type BrewPackage = {
  id: string;
  kind: BrewKind;
  name: string;
  displayName: string;
  installedVersion: string;
  currentVersion: string | null;
  pinned: boolean;
  updatable: boolean;
  selfUpdating: boolean;
  appName: string | null;
  dependencies: string[];
  requested: boolean;
};

export type BrewView = {
  status: BrewStatus;
  packages: BrewPackage[];
};

export type BrewSearchHit = {
  kind: BrewKind;
  name: string;
};

export type BrewFilter = "all" | BrewKind;
