import { arrangeLauncherHits, matchCommands, rankLauncherObjects } from "@/commands/registry";
import { expect, test } from "vitest";

const ready = { query: "", clipboardOn: true, clipboardPaused: false, screenshotOn: true, brewOn: false };

test("an empty search offers actions for tools that are on", () => {
  expect(matchCommands(ready).map((command) => command.id)).toEqual([
    "screenshot.capture",
    "screenshot.record",
    "screenshot.scroll",
    "screenshot.ocr",
    "clipboard.panel",
    "clipboard.pause",
  ]);
});

test("a paused clipboard offers resume instead of pause", () => {
  const ids = matchCommands({ ...ready, clipboardPaused: true }).map((command) => command.id);
  expect(ids).toContain("clipboard.resume");
  expect(ids).not.toContain("clipboard.pause");
});

test("a turned-off tool stays out of search", () => {
  const ids = matchCommands({ ...ready, screenshotOn: false, clipboardOn: false }).map((command) => command.id);
  expect(ids).toEqual([]);
});

test("scroll capture and text extraction are searchable", () => {
  const ids = matchCommands({ ...ready, query: "ocr" }).map((command) => command.id);
  expect(ids).toEqual(["screenshot.ocr"]);
  expect(matchCommands({ ...ready, query: "滚动" }).map((command) => command.id)).toEqual(["screenshot.scroll"]);
});

test("settings appear when the query names them", () => {
  expect(matchCommands({ ...ready, query: "设置" }).map((command) => command.id)).toEqual(["settings.open"]);
  expect(matchCommands({ ...ready, query: "privacy" }).map((command) => command.id)).toEqual(["settings.data"]);
  expect(matchCommands({ ...ready, query: "sett" }).map((command) => command.id)).toEqual(["settings.open"]);
});

test("homebrew appears in search only while the tool is on", () => {
  expect(matchCommands({ ...ready, brewOn: true }).map((command) => command.id)).toContain("brew.open");
  expect(matchCommands({ ...ready, brewOn: true, query: "brew" }).map((command) => command.id)).toEqual(["brew.open"]);
  expect(matchCommands({ ...ready, brewOn: true, query: "软件" }).map((command) => command.id)).toEqual(["brew.open"]);
  expect(matchCommands({ ...ready, query: "brew" })).toEqual([]);
});

test("a longer search does not turn into a command", () => {
  expect(matchCommands({ ...ready, query: "shot notes" })).toEqual([]);
  expect(matchCommands({ ...ready, query: "database" })).toEqual([]);
  expect(matchCommands({ ...ready, query: "history item" })).toEqual([]);
});

test("typed searches put records ahead of commands", () => {
  const commands = ["capture"];
  const objects = ["host"];
  expect(arrangeLauncherHits("", commands, objects)).toEqual(["capture", "host"]);
  expect(arrangeLauncherHits("s", commands, objects)).toEqual(["host", "capture"]);
});

test("search ranks records by recent use and keeps a clipboard tie first", () => {
  const ranked = rankLauncherObjects([
    { id: "host", usedAt: 20, mark: "ssh" },
    { id: "clip", usedAt: 20, mark: "clipboard" },
    { id: "shot", usedAt: 30, mark: "screenshot" },
    { id: "brew", usedAt: 0, mark: "brew" },
  ]);
  expect(ranked.map((item) => item.id)).toEqual(["shot", "clip", "host", "brew"]);
});
