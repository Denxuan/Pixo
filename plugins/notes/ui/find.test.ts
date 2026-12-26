import { describe, expect, it } from "vitest";

import { replaceNoteText } from "./find";

describe("note replace", () => {
  it("replaces the current match and every match", () => {
    expect(replaceNoteText("会议 会议", "会议", "安排", false, 2)).toEqual({ body: "会议 安排", count: 1 });
    expect(replaceNoteText("会议 会议", "会议", "安排", true, 1)).toEqual({ body: "安排 安排", count: 2 });
  });
});
