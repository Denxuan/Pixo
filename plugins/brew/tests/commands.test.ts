import { brewCommands } from "@plugins/brew/ui/launcher";
import { expect, test } from "vitest";

test("homebrew appears in search only while the tool is on", () => {
  expect(brewCommands("", true).map((command) => command.id)).toEqual(["brew.open"]);
  expect(brewCommands("brew", true).map((command) => command.id)).toEqual(["brew.open"]);
  expect(brewCommands("软件", true).map((command) => command.id)).toEqual(["brew.open"]);
  expect(brewCommands("brew", false)).toEqual([]);
  expect(brewCommands("", false)).toEqual([]);
});
