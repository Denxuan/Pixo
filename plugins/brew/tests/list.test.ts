import { expect, test } from "vitest";

import type { BrewPackage } from "@plugins/brew/ui/types";
import { allowsKind, installedMatches, launcherPackages } from "@plugins/brew/ui/list";

const wget: BrewPackage = {
  id: "formula:wget",
  kind: "formula",
  name: "wget",
  displayName: "wget",
  installedVersion: "1.25.0",
  currentVersion: "1.25.1",
  pinned: false,
  updatable: true,
  selfUpdating: false,
  appName: null,
  dependencies: [],
  requested: true,
};

const firefox: BrewPackage = {
  id: "cask:firefox",
  kind: "cask",
  name: "firefox",
  displayName: "Firefox",
  installedVersion: "133",
  currentVersion: null,
  pinned: false,
  updatable: false,
  selfUpdating: false,
  appName: "Firefox",
  dependencies: [],
  requested: true,
};

test("kind filters keep the selected group", () => {
  expect(allowsKind("all", "formula")).toBe(true);
  expect(allowsKind("cask", "formula")).toBe(false);
  expect(allowsKind("formula", "formula")).toBe(true);
});

test("installed search matches the token and the display name", () => {
  expect(installedMatches(firefox, "fire")).toBe(true);
  expect(installedMatches(firefox, "fox")).toBe(true);
  expect(installedMatches(wget, "fox")).toBe(false);
  expect(installedMatches(wget, "")).toBe(true);
});

test("launcher lists at most six installed names and only while searching", () => {
  const items = [wget, firefox, { ...wget, id: "formula:git", name: "git", displayName: "git" }];
  expect(launcherPackages(items, "")).toEqual([]);
  expect(launcherPackages(items, "g")).toEqual([wget, items[2]]);
});
