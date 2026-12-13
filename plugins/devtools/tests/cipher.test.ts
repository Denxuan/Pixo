import { expect, test } from "vitest";

import { decryptCipher, encryptCipher, type CipherInput } from "@plugins/devtools/ui/cipher";

const aes: CipherInput = {
  name: "AES",
  mode: "CBC",
  encoding: "Base64",
  key: "1234567890123456",
  iv: "1234567890123456",
  text: "你好",
};

test("AES-CBC matches a CryptoJS vector and round-trips", () => {
  expect(encryptCipher(aes)).toEqual({ ok: true, text: "IEBLkPFyo9R9L+PAL09bpA==" });
  expect(decryptCipher({ ...aes, text: "IEBLkPFyo9R9L+PAL09bpA==" })).toEqual({ ok: true, text: "你好" });
  expect(decryptCipher({ ...aes, text: "IEBL\nkPFyo9R9L+PAL09bpA==" })).toEqual({ ok: true, text: "你好" });
  const hex = encryptCipher({ ...aes, encoding: "Hex" });
  expect(hex.ok).toBe(true);
  if (!hex.ok) return;
  expect(decryptCipher({ ...aes, encoding: "Hex", text: hex.text })).toEqual({ ok: true, text: "你好" });
});

test("DES, 3DES, Rabbit, RC4, and ECB round-trip", () => {
  expect(encryptCipher({ ...aes, name: "DES", key: "12345678", iv: "12345678" })).toEqual({ ok: true, text: "8nuUCN9O6kQ=" });
  expect(decryptCipher({ ...aes, name: "DES", key: "12345678", iv: "12345678", text: "8nuUCN9O6kQ=" })).toEqual({ ok: true, text: "你好" });
  expect(encryptCipher({ ...aes, name: "TripleDES", key: "123456789012345678901234", iv: "12345678" })).toEqual({ ok: true, text: "DyQa0uIxOYM=" });
  expect(encryptCipher({ ...aes, name: "RC4", key: "secret", iv: "" })).toEqual({ ok: true, text: "CYty+ScZ" });
  expect(decryptCipher({ ...aes, name: "RC4", key: "secret", iv: "", text: "CYty+ScZ" })).toEqual({ ok: true, text: "你好" });
  const rabbit = encryptCipher({ ...aes, name: "Rabbit", key: "1234567890123456", iv: "12345678" });
  expect(rabbit).toEqual({ ok: true, text: "tJJxh+7F" });
  expect(decryptCipher({ ...aes, name: "Rabbit", key: "1234567890123456", iv: "12345678", text: "tJJxh+7F" })).toEqual({ ok: true, text: "你好" });
  const ecb = encryptCipher({ ...aes, mode: "ECB", iv: "" });
  expect(ecb).toEqual({ ok: true, text: "6klzxwWsVb1YFRbO0s6qyA==" });
  const ctr = encryptCipher({ ...aes, mode: "CTR" });
  expect(ctr.ok).toBe(true);
  if (!ctr.ok) return;
  expect(decryptCipher({ ...aes, mode: "CTR", text: ctr.text })).toEqual({ ok: true, text: "你好" });
});

test("a wrong key or the wrong length does not decrypt", () => {
  expect(decryptCipher({ ...aes, key: "0000000000000000", text: "IEBLkPFyo9R9L+PAL09bpA==" })).toEqual({ ok: false, code: "failed" });
  expect(encryptCipher({ ...aes, key: "short" })).toEqual({ ok: false, code: "bad_key" });
  expect(encryptCipher({ ...aes, iv: "short" })).toEqual({ ok: false, code: "bad_iv" });
  expect(encryptCipher({ ...aes, text: "" })).toEqual({ ok: false, code: "empty" });
  expect(encryptCipher({ ...aes, key: "" })).toEqual({ ok: false, code: "need_key" });
  expect(decryptCipher({ ...aes, text: " \n" })).toEqual({ ok: false, code: "empty" });
  expect(encryptCipher({ ...aes, text: "a".repeat(1_000_001) })).toEqual({ ok: false, code: "too_long" });
});
