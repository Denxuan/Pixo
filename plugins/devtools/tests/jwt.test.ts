import { expect, test } from "vitest";

import { decodeJwt } from "@plugins/devtools/ui/jwt";

const sample = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";

test("a pasted token splits into header, payload, and a readable issued-at time", () => {
  const result = decodeJwt(`Bearer ${sample}`, "UTC", Date.UTC(2018, 0, 18));
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.algorithm).toBe("HS256");
  expect(result.header).toBe('{\n  "alg": "HS256",\n  "typ": "JWT"\n}');
  expect(result.payload).toContain('"name": "John Doe"');
  expect(result.signature).toBe("SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c");
  expect(result.times).toEqual([{ claim: "iat", seconds: 1516239022, text: "2018-01-18 01:30:22" }]);
  expect(result.expired).toBeNull();
});

test("exp and nbf follow the selected timezone and the clock", () => {
  const token = jwt(
    { alg: "none", typ: "JWT" },
    { sub: "阿达", iat: 1704067200, nbf: 1704067200, exp: 1704153600 },
    "",
  );
  const before = decodeJwt(token, "Asia/Shanghai", Date.UTC(2024, 0, 1));
  const after = decodeJwt(token, "Asia/Shanghai", Date.parse("2024-01-02T00:00:00Z"));
  expect(before.ok && after.ok).toBe(true);
  if (!before.ok || !after.ok) return;
  expect(before.payload).toContain("阿达");
  expect(before.times.map((item) => [item.claim, item.text])).toEqual([
    ["exp", "2024-01-02 08:00:00"],
    ["iat", "2024-01-01 08:00:00"],
    ["nbf", "2024-01-01 08:00:00"],
  ]);
  expect(before.expired).toBe(false);
  expect(before.pending).toBe(false);
  expect(after.expired).toBe(true);
  const early = decodeJwt(token, "UTC", Date.UTC(2023, 11, 31, 23));
  if (!early.ok) return;
  expect(early.pending).toBe(true);
});

test("a non-numeric exp stays in the payload and does not become a clock time", () => {
  const result = decodeJwt(jwt({ alg: "HS256" }, { exp: "tomorrow" }, "sig"), "UTC");
  expect(result).toMatchObject({ ok: true, expired: null, times: [] });
  if (!result.ok) return;
  expect(result.payload).toContain('"exp": "tomorrow"');
});

test("blank, short, and broken tokens are rejected", () => {
  expect(decodeJwt("  ", "UTC")).toEqual({ ok: false, code: "empty" });
  expect(decodeJwt("not-a-jwt", "UTC")).toEqual({ ok: false, code: "invalid" });
  expect(decodeJwt("aaa.bbb", "UTC")).toEqual({ ok: false, code: "invalid" });
  expect(decodeJwt(`${"a".repeat(100_001)}.b.c`, "UTC")).toEqual({ ok: false, code: "too_long" });
  expect(decodeJwt("@@@.@@@.@@@", "UTC")).toEqual({ ok: false, code: "invalid" });
});

function jwt(header: object, payload: object, signature: string) {
  return `${part(header)}.${part(payload)}.${signature}`;
}

function part(value: object) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
