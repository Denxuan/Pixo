import CryptoJS from "crypto-js";

const MAX_LENGTH = 1_000_000;

export const CIPHERS = ["AES", "DES", "TripleDES", "Rabbit", "RC4"] as const;
export const BLOCK_MODES = ["CBC", "ECB", "CFB", "OFB", "CTR"] as const;
export const CIPHER_ENCODINGS = ["Base64", "Hex"] as const;

export type CipherName = (typeof CIPHERS)[number];
export type BlockMode = (typeof BLOCK_MODES)[number];
export type CipherEncoding = (typeof CIPHER_ENCODINGS)[number];

export type CipherFailure = "empty" | "need_key" | "bad_key" | "bad_iv" | "failed" | "too_long";

export type CipherResult =
  | { ok: true; text: string }
  | { ok: false; code: CipherFailure };

export type CipherInput = {
  name: CipherName;
  mode: BlockMode;
  encoding: CipherEncoding;
  key: string;
  iv: string;
  text: string;
};

export function isCipherName(value: string): value is CipherName {
  return (CIPHERS as readonly string[]).includes(value);
}

export function isBlockMode(value: string): value is BlockMode {
  return (BLOCK_MODES as readonly string[]).includes(value);
}

export function isCipherEncoding(value: string): value is CipherEncoding {
  return (CIPHER_ENCODINGS as readonly string[]).includes(value);
}

export function cipherUsesMode(name: CipherName) {
  return name === "AES" || name === "DES" || name === "TripleDES";
}

export function cipherUsesIv(name: CipherName, mode: BlockMode) {
  if (name === "RC4") return false;
  if (name === "Rabbit") return true;
  return mode !== "ECB";
}

export function encryptCipher(input: CipherInput): CipherResult {
  const checked = check(input, input.text);
  if (!checked.ok) return checked;
  try {
    const encrypted = CryptoJS[input.name].encrypt(input.text, CryptoJS.enc.Utf8.parse(input.key), options(input));
    const text = input.encoding === "Hex"
      ? encrypted.ciphertext.toString(CryptoJS.enc.Hex)
      : encrypted.ciphertext.toString(CryptoJS.enc.Base64);
    return text ? { ok: true, text } : { ok: false, code: "failed" };
  } catch {
    return { ok: false, code: "failed" };
  }
}

export function decryptCipher(input: CipherInput): CipherResult {
  const compact = input.text.replace(/\s+/g, "");
  const checked = check(input, compact);
  if (!checked.ok) return checked;
  try {
    const ciphertext = input.encoding === "Hex" ? CryptoJS.enc.Hex.parse(compact) : CryptoJS.enc.Base64.parse(compact);
    const plain = CryptoJS[input.name].decrypt(
      CryptoJS.lib.CipherParams.create({ ciphertext }),
      CryptoJS.enc.Utf8.parse(input.key),
      options(input),
    );
    const text = plain.toString(CryptoJS.enc.Utf8);
    return text ? { ok: true, text } : { ok: false, code: "failed" };
  } catch {
    return { ok: false, code: "failed" };
  }
}

function check(input: CipherInput, text: string): CipherResult | { ok: true } {
  if (input.key.length > MAX_LENGTH || input.iv.length > MAX_LENGTH || input.text.length > MAX_LENGTH) return { ok: false, code: "too_long" };
  if (input.key.length === 0) return { ok: false, code: "need_key" };
  if (text.length === 0) return { ok: false, code: "empty" };
  if (!keySizeOk(input.name, CryptoJS.enc.Utf8.parse(input.key).sigBytes)) return { ok: false, code: "bad_key" };
  const ivSize = cipherUsesIv(input.name, input.mode) ? CryptoJS.enc.Utf8.parse(input.iv).sigBytes : 0;
  if (!ivSizeOk(input.name, input.mode, ivSize)) return { ok: false, code: "bad_iv" };
  return { ok: true };
}

function options(input: CipherInput) {
  const config: { mode?: (typeof CryptoJS.mode)[BlockMode]; padding?: typeof CryptoJS.pad.Pkcs7; iv?: CryptoJS.lib.WordArray } = {};
  if (cipherUsesMode(input.name)) {
    config.mode = CryptoJS.mode[input.mode];
    config.padding = CryptoJS.pad.Pkcs7;
  }
  if (cipherUsesIv(input.name, input.mode)) config.iv = CryptoJS.enc.Utf8.parse(input.iv);
  return config;
}

function keySizeOk(name: CipherName, size: number) {
  if (name === "AES") return size === 16 || size === 24 || size === 32;
  if (name === "DES") return size === 8;
  if (name === "TripleDES") return size === 24;
  if (name === "Rabbit") return size === 16;
  return size >= 1 && size <= 256;
}

function ivSizeOk(name: CipherName, mode: BlockMode, size: number) {
  if (!cipherUsesIv(name, mode)) return true;
  if (name === "AES") return size === 16;
  return size === 8;
}
