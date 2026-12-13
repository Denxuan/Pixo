import { expect, test } from "vitest";

import { AMBIGUOUS, SYMBOLS, characterPools, generatePassword, generatePasswords, unbiasedIndex } from "@plugins/devtools/ui/password";

const alwaysZero = () => 0;

test("rejection sampling drops the biased tail", () => {
  expect(unbiasedIndex(0, 3)).toBe(0);
  expect(unbiasedIndex(3, 3)).toBe(0);
  const bound = 0x100000000 - (0x100000000 % 3);
  expect(unbiasedIndex(bound - 1, 3)).toBe((bound - 1) % 3);
  expect(unbiasedIndex(bound, 3)).toBeNull();
  expect(unbiasedIndex(0, 0)).toBeNull();
});

test("a password uses only the selected sets and covers each one", () => {
  const options = { length: 12, lower: true, upper: true, digits: true, symbols: true, avoidAmbiguous: false };
  const generated = generatePassword(options, alwaysZero);
  expect(generated).toEqual({ ok: true, password: "A0!aaaaaaaaa" });
  const secure = generatePasswords(options, 8);
  expect(secure.ok).toBe(true);
  if (!secure.ok) return;
  const alphabet = characterPools(options).join("");
  for (const password of secure.passwords) {
    expect(password).toHaveLength(12);
    expect([...password].every((char) => alphabet.includes(char))).toBe(true);
    expect(password.split("").some((char) => /[a-z]/.test(char))).toBe(true);
    expect(password.split("").some((char) => /[A-Z]/.test(char))).toBe(true);
    expect(password.split("").some((char) => /\d/.test(char))).toBe(true);
    expect(password.split("").some((char) => SYMBOLS.includes(char))).toBe(true);
  }
});

test("lookalike characters can be removed", () => {
  const options = { length: 32, lower: true, upper: true, digits: true, symbols: false, avoidAmbiguous: true };
  const generated = generatePasswords(options, 6);
  expect(generated.ok).toBe(true);
  if (!generated.ok) return;
  for (const password of generated.passwords) {
    expect([...password].some((char) => AMBIGUOUS.includes(char))).toBe(false);
  }
});

test("an empty set or a bad length is rejected", () => {
  const blank = { length: 8, lower: false, upper: false, digits: false, symbols: false, avoidAmbiguous: false };
  const empty = generatePassword(blank);
  const length = generatePassword({ ...blank, lower: true, length: 0 });
  const count = generatePasswords({ ...blank, lower: true }, 0);
  expect(empty.ok || length.ok || count.ok).toBe(false);
  if (!empty.ok) expect(empty.code).toBe("empty");
  if (!length.ok) expect(length.code).toBe("length");
  if (!count.ok) expect(count.code).toBe("count");
});
