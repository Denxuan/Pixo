import { isPluginIconName } from "@/plugins/navIcon";
import { expect, test } from "vitest";

test("a plugin icon name is an Ant Design glyph", () => {
  expect(isPluginIconName("CloudServerOutlined")).toBe(true);
  expect(isPluginIconName("CoffeeOutlined")).toBe(true);
  expect(isPluginIconName("DockerOutlined")).toBe(true);
  expect(isPluginIconName("AppstoreOutlined")).toBe(true);
  expect(isPluginIconName("")).toBe(false);
  expect(isPluginIconName("cloud")).toBe(false);
  expect(isPluginIconName("CloudServer")).toBe(false);
  expect(isPluginIconName("../CloudServerOutlined")).toBe(false);
});
