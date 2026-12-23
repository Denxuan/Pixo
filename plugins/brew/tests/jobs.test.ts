import { expect, test } from "vitest";

import { packageBusy, packageKey, upgradingAll } from "@plugins/brew/ui/jobs";

test("one package stays busy without locking the others", () => {
  const jobs = [{ kind: "formula", name: "git", phase: "upgrading" }];
  expect(packageBusy(jobs, [], "formula", "git")).toBe(true);
  expect(packageBusy(jobs, [], "formula", "mole")).toBe(false);
  expect(packageBusy([], [packageKey("cask", "firefox")], "cask", "firefox")).toBe(true);
  expect(upgradingAll(jobs)).toBe(false);
  expect(upgradingAll([{ kind: "", name: "", phase: "upgrading" }])).toBe(true);
});
