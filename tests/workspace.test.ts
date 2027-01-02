import { expect, test } from "vitest";
import { activeTool } from "@/utils/workspace";

const tools = ["example", "example-long"]
  .map(id => ({ id, route: "/" + id }));

test("nested views activate their tool without matching similarly named routes", () => {
  expect(activeTool(tools, "/example/editor")?.id).toBe("example");
  expect(activeTool(tools, "/example-tools")).toBeUndefined();
});
