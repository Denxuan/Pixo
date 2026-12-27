import { expect, test } from "vitest";
import { activeTool } from "@/utils/workspace";

const tools = ["clipboard", "screenshot", "ssh", "docker", "api", "notes", "devtools", "brew"]
  .map(id => ({ id, route: "/" + id }));

test("nested views activate their tool without matching similarly named routes", () => {
  expect(activeTool(tools, "/api/editor")?.id).toBe("api");
  expect(activeTool(tools, "/api-tools")).toBeUndefined();
});
