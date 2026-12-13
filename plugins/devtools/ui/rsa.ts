export const RSA_SIZES = [2048, 3072, 4096] as const;

export type RsaSize = (typeof RSA_SIZES)[number];

const EXPONENT = new Uint8Array([1, 0, 1]);

export function isRsaSize(value: number): value is RsaSize {
  return value === 2048 || value === 3072 || value === 4096;
}

export async function generateRsaKeyPair(size: number) {
  if (!isRsaSize(size)) throw new Error("invalid size");
  const pair = await crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: size, publicExponent: EXPONENT, hash: "SHA-256" },
    true,
    ["encrypt", "decrypt"],
  );
  return {
    size,
    publicKey: pem("PUBLIC KEY", new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey))),
    privateKey: pem("PRIVATE KEY", new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey))),
  };
}

function pem(label: "PUBLIC KEY" | "PRIVATE KEY", bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoded = btoa(binary);
  const lines = [];
  for (let index = 0; index < encoded.length; index += 64) lines.push(encoded.slice(index, index + 64));
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}
