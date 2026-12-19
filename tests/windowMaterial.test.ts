import { expect, test } from "vitest";

import { materialIsTranslucent } from "@/hooks/useWindowMaterial";

test("only native materials count as translucent", () => {
  expect(materialIsTranslucent("liquidGlass")).toBe(true);
  expect(materialIsTranslucent("sidebar")).toBe(true);
  expect(materialIsTranslucent("mica")).toBe(true);
  expect(materialIsTranslucent("opaque")).toBe(false);
});
