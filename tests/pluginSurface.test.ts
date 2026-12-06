import { expect, test } from "vitest";

import { readSurface } from "@/plugins/surface";

test("a plugin surface keeps the settings pieces it returns", () => {
  function Page() {
    return null;
  }
  function place() {
    return null;
  }
  function activity() {
    return "open";
  }
  const surface = readSurface({ id: "ssh", order: 10 }, { Page, place, activity, export: "nope" });
  expect(surface.id).toBe("ssh");
  expect(surface.order).toBe(10);
  expect(surface.Page).toBe(Page);
  expect(surface.place).toBe(place);
  expect(surface.activity).toBe(activity);
  expect(surface.export).toBeUndefined();
  expect(surface.session).toBeUndefined();
});
