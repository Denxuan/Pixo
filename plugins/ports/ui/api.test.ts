import { expect, test } from "vitest";
import { browserUrl, mapped, failure, type Row } from "./api";
import en from "./lang/en.json";
import zh from "./lang/zh-CN.json";

const row: Row = { address: "*", v6: false, port: 8080, protocol: "TCP", pid: 42, name: "app" };

test("wildcard listeners open on loopback, UDP never creates a browser link", () => {
  expect(browserUrl(row, false)).toBe("http://127.0.0.1:8080");
  expect(browserUrl({ ...row, v6: true, address: "::" }, true)).toBe("https://[::1]:8080");
  expect(browserUrl({ ...row, protocol: "UDP" }, false)).toBeNull();
  expect(browserUrl({ ...row, address: "example.org/path" }, false)).toBeNull();
});

test("published port ranges must match the binding and protocol", () => {
  const maps = [{ address: "0.0.0.0", from: 8079, to: 8081, protocol: "TCP", name: "web", destination: "80/tcp" }];
  expect(mapped(row, maps)).toEqual(maps);
  expect(mapped({ ...row, v6: true }, maps)).toEqual([]);
  expect(mapped({ ...row, protocol: "UDP" }, maps)).toEqual([]);
  expect(mapped({ ...row, port: 8082 }, maps)).toEqual([]);
});

test("plugin errors use localized identifiers with matching language resources", () => {
  expect(failure('{"code":"stale"}')).toBe("stale");
  expect(failure({ code: "private error" })).toBe("failed");
  for (const group of ["label", "text", "placeholder"] as const) {
    expect(Object.keys(en.zdx[group].ports)).toEqual(Object.keys(zh.zdx[group].ports));
  }
});
