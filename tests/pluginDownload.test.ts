import { describe, expect, test } from "vitest";

import { downloadPercent } from "@/utils/pluginDownload";

describe("downloadPercent", () => {
  test("returns null until the total size is known", () => {
    expect(downloadPercent(1200, null)).toBeNull();
    expect(downloadPercent(1200, 0)).toBeNull();
  });

  test("floors the finished share and stops at 100", () => {
    expect(downloadPercent(1, 3)).toBe(33);
    expect(downloadPercent(3, 3)).toBe(100);
    expect(downloadPercent(8, 3)).toBe(100);
  });
});
