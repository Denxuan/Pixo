import { expect, test } from "vitest";

import { createUuid, formatUuid, generateUuids, isUuid } from "@plugins/devtools/ui/uuid";

test("version 4 and 7 set the version and variant bits", () => {
  const bytes = new Uint8Array(16).fill(0xff);
  const v4 = createUuid("v4", bytes);
  const v7 = createUuid("v7", bytes, 0x017f22e279b0);
  expect(v4[6] >> 4).toBe(4);
  expect(v4[8] >> 6).toBe(2);
  expect([...v7.slice(0, 6)]).toEqual([0x01, 0x7f, 0x22, 0xe2, 0x79, 0xb0]);
  expect(v7[6] >> 4).toBe(7);
  expect(v7[8] >> 6).toBe(2);
  expect(formatUuid(v4, { upper: false, hyphen: true })).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  expect(formatUuid(v7, { upper: true, hyphen: false })).toMatch(/^[0-9A-F]{32}$/);
});

test("generated ids match the requested shape", () => {
  const values = generateUuids("v4", 3, { upper: false, hyphen: true });
  expect(values).toHaveLength(3);
  expect(new Set(values).size).toBe(3);
  for (const value of values) expect(isUuid(value)).toBe(true);
  expect(generateUuids("v7", 0, { upper: false, hyphen: true })).toEqual([]);
  expect(generateUuids("v4", 101, { upper: false, hyphen: true })).toEqual([]);
});
