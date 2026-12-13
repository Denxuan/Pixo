import { expect, test } from "vitest";

import { bodySelection, formatJsonText, selectBodyMode, selectRawLanguage } from "@plugins/api/ui/bodyMode";
import type { Body } from "@plugins/api/ui/types";

test("raw json stays json and other text types keep their language", () => {
  expect(bodySelection({ kind: "json", text: "{}" })).toEqual({ mode: "raw", language: "json" });
  expect(bodySelection({ kind: "text", contentType: "application/xml", text: "<a/>" })).toEqual({ mode: "raw", language: "xml" });
  expect(bodySelection({ kind: "text", contentType: "application/msgpack", text: "{}" })).toEqual({ mode: "msgpack", language: "json" });
  expect(bodySelection({ kind: "form", fields: [] })).toEqual({ mode: "urlencoded", language: "json" });
  expect(bodySelection({ kind: "file", path: "a.bin", contentType: "" })).toEqual({ mode: "binary", language: "json" });
});

test("switching raw language keeps the text and sets the content type", () => {
  const body: Body = { kind: "json", text: "{\"id\":1}" };
  expect(selectRawLanguage(body, "xml")).toEqual({ kind: "text", contentType: "application/xml", text: "{\"id\":1}" });
  expect(selectRawLanguage(body, "html")).toEqual({ kind: "text", contentType: "text/html", text: "{\"id\":1}" });
  expect(selectBodyMode(body, "msgpack")).toEqual({ kind: "text", contentType: "application/msgpack", text: "{\"id\":1}" });
  expect(selectBodyMode({ kind: "form", fields: [] }, "raw")).toEqual({ kind: "json", text: "" });
});

test("format json pretty-prints and leaves invalid text alone", () => {
  expect(formatJsonText("")).toBe("{\n}\n");
  expect(formatJsonText("{\"id\":1}")).toBe("{\n  \"id\": 1\n}\n");
  expect(formatJsonText("{")).toBeNull();
});
