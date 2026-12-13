import { describe, expect, it } from "vitest";

import { charsetOf, charsetOptions, countMatches, decodeBody, formatSize, historyFields, prettyBody, requestBodyText, responseCookies, responseKind } from "@plugins/api/ui/response";
import type { Field } from "@plugins/api/ui/types";

const header = (name: string, value: string): Field => ({ enabled: true, name, value, description: "", required: false, type: "string" });

describe("response view", () => {
  it("pretty-prints json and leaves other text alone", () => {
    expect(prettyBody('{"b":1,"a":[true]}', "json")).toBe('{\n  "b": 1,\n  "a": [\n    true\n  ]\n}');
    expect(prettyBody("not json", "json")).toBe("not json");
    expect(prettyBody('{"a":1}', "text")).toBe('{"a":1}');
  });

  it("detects the body format and charset", () => {
    expect(responseKind("application/json", "text", "ok")).toBe("json");
    expect(responseKind("text/html; charset=utf-8", "text", "<html></html>")).toBe("html");
    expect(responseKind("", "binary", "")).toBe("binary");
    expect(responseKind("text/plain", "text", "hello")).toBe("text");
    expect(charsetOf("text/html; charset=utf-8")).toBe("UTF-8");
    expect(charsetOf("application/json")).toBe("UTF-8");
    expect(charsetOf("text/html; charset=gb2312")).toBe("GB2312");
    expect(charsetOptions("UTF-8")).toEqual(["UTF-8", "GBK", "GB2312", "GB18030", "Big5", "Shift_JIS", "EUC-JP", "EUC-KR", "ISO-8859-1", "Windows-1252"]);
    expect(charsetOptions("koi8-r")[0]).toBe("koi8-r");
    expect(decodeBody(new Uint8Array([0xd6, 0xd0]), "GBK")).toBe("中");
  });

  it("formats sizes the way the status line shows them", () => {
    expect(formatSize(227)).toEqual({ value: "227", unit: "B" });
    expect(formatSize(10209)).toEqual({ value: "9.97", unit: "KB" });
    expect(formatSize(1024 * 1024)).toEqual({ value: "1", unit: "MB" });
  });

  it("reads set-cookie headers", () => {
    const cookies = responseCookies([
      header("Content-Type", "application/json"),
      header("Set-Cookie", "sid=abc; Path=/; Domain=example.com; HttpOnly; Secure; SameSite=Lax"),
    ]);
    expect(cookies).toEqual([{
      name: "sid",
      value: "abc",
      path: "/",
      domain: "example.com",
      expires: "",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
    }]);
  });

  it("counts search matches and reads a saved request body", () => {
    expect(countMatches("abc abc", "abc")).toBe(2);
    expect(countMatches("abc", "  ")).toBe(0);
    expect(requestBodyText({ kind: "json", text: "{\"ok\":true}" })).toBe("{\"ok\":true}");
    expect(requestBodyText({ kind: "none" })).toBe("");
  });

  it("reads history headers", () => {
    expect(historyFields([{ name: "Server", value: "pixo" }])).toEqual([
      { enabled: true, name: "Server", value: "pixo", description: "", required: false, type: "string" },
    ]);
    expect(historyFields(null)).toEqual([]);
  });
});
