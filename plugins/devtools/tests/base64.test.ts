import { expect, test } from "vitest";

import { convertBase64 } from "@plugins/devtools/ui/base64";

test("standard Base64 encodes and decodes UTF-8 text", () => {
  expect(convertBase64("foo", "encode", "standard")).toEqual({ ok: true, text: "Zm9v" });
  expect(convertBase64("fo", "encode", "standard")).toEqual({ ok: true, text: "Zm8=" });
  expect(convertBase64("a b", "encode", "standard")).toEqual({ ok: true, text: "YSBi" });
  expect(convertBase64("你好", "encode", "standard")).toEqual({ ok: true, text: "5L2g5aW9" });
  expect(convertBase64("😊", "encode", "standard")).toEqual({ ok: true, text: "8J+Yig==" });
  expect(convertBase64("Zm9v", "decode", "standard")).toEqual({ ok: true, text: "foo" });
  expect(convertBase64("Zm8=", "decode", "standard")).toEqual({ ok: true, text: "fo" });
  expect(convertBase64("Zm8", "decode", "standard")).toEqual({ ok: true, text: "fo" });
  expect(convertBase64("5L2g\n5aW9", "decode", "standard")).toEqual({ ok: true, text: "你好" });
});

test("URL-safe Base64 uses a different alphabet and drops padding", () => {
  expect(convertBase64("阿达", "encode", "url")).toEqual({ ok: true, text: "6Zi_6L6-" });
  expect(convertBase64("😊", "encode", "url")).toEqual({ ok: true, text: "8J-Yig" });
  expect(convertBase64("6Zi_6L6-", "decode", "url")).toEqual({ ok: true, text: "阿达" });
  expect(convertBase64("8J-Yig", "decode", "url")).toEqual({ ok: true, text: "😊" });
  expect(convertBase64("6Zi/6L6+", "decode", "url").ok).toBe(false);
  expect(convertBase64("6Zi_6L6-", "decode", "standard").ok).toBe(false);
});

test("blank, invalid, binary, and oversized input stay distinct", () => {
  expect(convertBase64("", "encode", "standard")).toEqual({ ok: false, code: "empty" });
  expect(convertBase64(" \n\t", "decode", "standard")).toEqual({ ok: false, code: "empty" });
  expect(convertBase64(" ", "encode", "standard")).toEqual({ ok: true, text: "IA==" });
  expect(convertBase64("not base64", "decode", "standard")).toEqual({ ok: false, code: "invalid" });
  expect(convertBase64("T", "decode", "standard")).toEqual({ ok: false, code: "invalid" });
  expect(convertBase64("Zm8==", "decode", "standard")).toEqual({ ok: false, code: "invalid" });
  expect(convertBase64("/w==", "decode", "standard")).toEqual({ ok: false, code: "binary" });
  expect(convertBase64(`${"a".repeat(1_000_001)}`, "encode", "standard")).toEqual({ ok: false, code: "too_long" });
});
