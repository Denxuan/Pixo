import { describe, expect, it } from "vitest";

import { noteCharCount, noteOutline } from "./body";

describe("note outline and count", () => {
  it("reads headings and skips fenced code", () => {
    expect(noteOutline("# 会议\n\n```\n# 不是标题\n```\n\n## 下周")).toEqual([
      { level: 1, text: "会议" },
      { level: 2, text: "下周" },
    ]);
  });

  it("counts characters without whitespace", () => {
    expect(noteCharCount("会议 记录\n下周")).toBe(6);
  });
});
