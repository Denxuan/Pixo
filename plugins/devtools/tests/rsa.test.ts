import { expect, test } from "vitest";

import { generateRsaKeyPair, isRsaSize } from "@plugins/devtools/ui/rsa";

test("a 2048-bit pair is PEM and the two keys match", async () => {
  const pair = await generateRsaKeyPair(2048);
  expect(pair.size).toBe(2048);
  expect(pair.publicKey.startsWith("-----BEGIN PUBLIC KEY-----\n")).toBe(true);
  expect(pair.publicKey.endsWith("-----END PUBLIC KEY-----\n")).toBe(true);
  expect(pair.privateKey.startsWith("-----BEGIN PRIVATE KEY-----\n")).toBe(true);
  expect(pair.privateKey.endsWith("-----END PRIVATE KEY-----\n")).toBe(true);
  for (const line of body(pair.publicKey).concat(body(pair.privateKey))) expect(line.length).toBeLessThanOrEqual(64);

  const algorithm = { name: "RSA-OAEP", hash: "SHA-256" } as const;
  const publicKey = await crypto.subtle.importKey("spki", der(pair.publicKey), algorithm, true, ["encrypt"]);
  const privateKey = await crypto.subtle.importKey("pkcs8", der(pair.privateKey), algorithm, true, ["decrypt"]);
  expect(publicKey.algorithm).toMatchObject({ modulusLength: 2048 });
  const message = new TextEncoder().encode("pixo");
  const encrypted = await crypto.subtle.encrypt(algorithm, publicKey, message);
  const decrypted = new Uint8Array(await crypto.subtle.decrypt(algorithm, privateKey, encrypted));
  expect(new TextDecoder().decode(decrypted)).toBe("pixo");
});

test("two generations are not the same key", async () => {
  const first = await generateRsaKeyPair(2048);
  const second = await generateRsaKeyPair(2048);
  expect(first.privateKey).not.toBe(second.privateKey);
});

test("only the offered sizes are accepted", async () => {
  expect(isRsaSize(2048)).toBe(true);
  expect(isRsaSize(3072)).toBe(true);
  expect(isRsaSize(4096)).toBe(true);
  expect(isRsaSize(1024)).toBe(false);
  await expect(generateRsaKeyPair(1024)).rejects.toThrow("invalid size");
});

function body(pem: string) {
  return pem.split("\n").slice(1, -2);
}

function der(pem: string) {
  const binary = atob(body(pem).join(""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
