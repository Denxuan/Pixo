import { createForm, fieldError, valueFromEvent } from "@/lib/form";
import { expect, test } from "vitest";

test("field rules reject blank text and out-of-range numbers", () => {
  expect(fieldError("", [{ required: true, message: "name" }])).toBe("name");
  expect(fieldError("  ", [{ required: true, whitespace: true, message: "name" }])).toBe("name");
  expect(fieldError("  ", [{ required: true, message: "name" }])).toBe("");
  expect(fieldError(0, [{ required: true, message: "port" }])).toBe("");
  expect(fieldError(0, [{ type: "number", min: 1, max: 65535, message: "port" }])).toBe("port");
  expect(fieldError(22, [{ required: true, type: "number", min: 1, max: 65535, message: "port" }])).toBe("");
  expect(fieldError(null, [{ type: "number", message: "port" }])).toBe("port");
});

test("form values come from inputs, choices, and checkboxes", () => {
  expect(valueFromEvent({ target: { type: "checkbox", checked: true, value: "on" } })).toBe(true);
  expect(valueFromEvent({ target: { type: "text", value: "host" } })).toBe("host");
  expect(valueFromEvent("ssh")).toBe("ssh");
  expect(valueFromEvent([1, 2])).toEqual([1, 2]);
});

test("hidden fields drop out of validation when they unmount", async () => {
  const form = createForm<{ name: string; port: number; keyPath?: string }>();
  form.register("name", () => [{ required: true, whitespace: true, message: "name" }]);
  form.register("port", () => [{ required: true, type: "number", min: 1, max: 65535, message: "port" }]);
  const stop = form.register("keyPath", () => [{ required: true, whitespace: true, message: "key" }]);
  form.setFieldsValue({ name: "box", port: 22, keyPath: "" });
  await expect(form.validateFields()).rejects.toThrow("key");
  stop();
  await expect(form.validateFields()).resolves.toMatchObject({ name: "box", port: 22 });
});
