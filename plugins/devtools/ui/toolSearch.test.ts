import { expect, test } from "vitest";
import { matchingTools } from "./toolSearch";

test("Enter opens the exact tool before matches in descriptions", () => {
  const tools = [
    { id: "jwt", labelKey: "JWT", textKey: "JSON Web Token" },
    { id: "json", labelKey: "JSON 对比", textKey: "Compare" },
  ];
  expect(matchingTools(tools, " Json ", String).map(tool => tool.id)).toEqual(["json", "jwt"]);
  expect(matchingTools(tools, "对比", String)).toEqual([tools[1]]);
  expect(matchingTools(tools, " ", String)).toEqual(tools);
});
