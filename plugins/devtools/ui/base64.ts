export const BASE64_ALPHABETS = ["standard", "url"] as const;

export type Base64Alphabet = (typeof BASE64_ALPHABETS)[number];
export type Base64Mode = "encode" | "decode";

const MAX_LENGTH = 1_000_000;
const CHUNK = 0x8000;

export type Base64Failure = "empty" | "invalid" | "binary" | "too_long";

export type Base64Result =
  | { ok: true; text: string }
  | { ok: false; code: Base64Failure };

export function convertBase64(input: string, mode: Base64Mode, alphabet: Base64Alphabet): Base64Result {
  if (input.length > MAX_LENGTH) return { ok: false, code: "too_long" };
  if (mode === "encode") {
    if (input.length === 0) return { ok: false, code: "empty" };
    return { ok: true, text: encodeText(input, alphabet) };
  }
  const compact = input.replace(/\s+/g, "");
  if (compact.length === 0) return { ok: false, code: "empty" };
  const bytes = decodeBytes(compact, alphabet);
  if (!bytes) return { ok: false, code: "invalid" };
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { ok: false, code: "binary" };
  }
}

function encodeText(input: string, alphabet: Base64Alphabet) {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let index = 0; index < bytes.length; index += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(index, index + CHUNK));
  }
  const encoded = btoa(binary);
  if (alphabet === "standard") return encoded;
  return encoded.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeBytes(compact: string, alphabet: Base64Alphabet) {
  const pattern = alphabet === "url" ? /^[A-Za-z0-9_-]*={0,2}$/ : /^[A-Za-z0-9+/]*={0,2}$/;
  if (!pattern.test(compact)) return null;
  const padding = compact.endsWith("==") ? 2 : compact.endsWith("=") ? 1 : 0;
  if (padding > 0 && compact.length % 4 !== 0) return null;
  if (padding === 0 && compact.length % 4 === 1) return null;
  const remainder = compact.length % 4;
  const padded = padding > 0 || remainder === 0 ? compact : `${compact}${"=".repeat(4 - remainder)}`;
  const standard = alphabet === "url" ? padded.replace(/-/g, "+").replace(/_/g, "/") : padded;
  try {
    const binary = atob(standard);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}
