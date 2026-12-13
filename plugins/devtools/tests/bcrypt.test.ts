import { expect, test } from "vitest";

import { hashPassword, isBcryptRounds, verifyPassword } from "@plugins/devtools/ui/bcrypt";

const chinese = "$2b$04$......................RNWjLJ3g19OvjSJrVyRhhgiZGQrKD0y";
const ascii = "$2a$04$CCCCCCCCCCCCCCCCCCCCC.biuHREOi6.fL92y0KJRtYsK7C8peUle";

test("a known bcryptjs hash verifies and a different password does not", async () => {
  await expect(verifyPassword("你好", chinese)).resolves.toEqual({ ok: true, match: true, truncated: false });
  await expect(verifyPassword("你好", ` \n${chinese}\n`)).resolves.toEqual({ ok: true, match: true, truncated: false });
  await expect(verifyPassword("hello", chinese)).resolves.toEqual({ ok: true, match: false, truncated: false });
  await expect(verifyPassword("pixo", ascii)).resolves.toEqual({ ok: true, match: true, truncated: false });
});

test("hashing uses a fresh salt and the result verifies", async () => {
  const first = await hashPassword("你好", 4);
  const second = await hashPassword("你好", 4);
  expect(first.ok && second.ok).toBe(true);
  if (!first.ok || !second.ok) return;
  expect(first.hash.startsWith("$2b$04$")).toBe(true);
  expect(first.hash).not.toBe(second.hash);
  expect(first.truncated).toBe(false);
  await expect(verifyPassword("你好", first.hash)).resolves.toEqual({ ok: true, match: true, truncated: false });
});

test("bytes past 72 are marked as truncated", async () => {
  const password = "a".repeat(73);
  const hashed = await hashPassword(password, 4);
  expect(hashed.ok).toBe(true);
  if (!hashed.ok) return;
  expect(hashed.truncated).toBe(true);
  await expect(verifyPassword(password, hashed.hash)).resolves.toMatchObject({ ok: true, match: true, truncated: true });
  await expect(verifyPassword("a".repeat(72), hashed.hash)).resolves.toMatchObject({ ok: true, match: true, truncated: false });
});

test("empty, malformed, costly, and oversized input is rejected", async () => {
  await expect(hashPassword("", 10)).resolves.toEqual({ ok: false, code: "empty" });
  await expect(verifyPassword("", chinese)).resolves.toEqual({ ok: false, code: "empty" });
  await expect(verifyPassword("你好", "  ")).resolves.toEqual({ ok: false, code: "need_hash" });
  await expect(verifyPassword("你好", "not-a-hash")).resolves.toEqual({ ok: false, code: "invalid" });
  await expect(verifyPassword("你好", `$2b$15$${".".repeat(53)}`)).resolves.toEqual({ ok: false, code: "cost" });
  await expect(hashPassword("a".repeat(10_001), 4)).resolves.toEqual({ ok: false, code: "too_long" });
  expect(isBcryptRounds(10)).toBe(true);
  expect(isBcryptRounds(14)).toBe(false);
});
