import { expect, test } from "vitest";

import { acceptImage, keepSeenImages } from "@plugins/docker/ui/images";
import type { ImageRow } from "@plugins/docker/ui/types";

function image(id: string, size: number): ImageRow {
  return { id, tags: [`${id}:latest`], size, created: 1 };
}

test("an image appears on its own and a later copy replaces that row", () => {
  const first = acceptImage([], image("a", 1));
  const second = acceptImage(first, image("b", 2));
  const replaced = acceptImage(second, image("a", 9));
  expect(replaced.map((row) => row.id)).toEqual(["a", "b"]);
  expect(replaced[0]?.size).toBe(9);
});

test("a finished pass drops images that were not seen", () => {
  const rows = [image("a", 1), image("b", 2), image("c", 3)];
  expect(keepSeenImages(rows, new Set(["b", "c"])).map((row) => row.id)).toEqual(["b", "c"]);
});
