import { expect, it } from "vitest";
import { paneLayout } from "../plugins/ssh/ui/lib/paneLayout";

it("wraps terminals without horizontal overflow at the minimum window width", () => {
  expect(paneLayout(4, 880, 490, "splitX", 50, 50)).toMatchObject({wrap:true, columns:2});
  expect(paneLayout(4, 580, 490, "mixed", 50, 50).columns).toBe(1);
});
it("reserves space for remaining panes after a resize", () => {
  expect(paneLayout(3, 1100, 600, "splitX", 80, 50).first).toBe(460);
  expect(paneLayout(3, 900, 420, "mixed", 20, 80)).toMatchObject({wrap:false,first:320,second:230});
  expect(paneLayout(2, 900, 420, "splitY", 80, 50).first).toBe(230);
});
