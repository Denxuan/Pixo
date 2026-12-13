import CryptoJS from "crypto-js";

export const HMAC_ALGORITHMS = ["SHA-1", "SHA-256", "SHA-384", "SHA-512"] as const;

export type HmacAlgorithm = (typeof HMAC_ALGORITHMS)[number];

const HMAC = {
  "SHA-1": CryptoJS.HmacSHA1,
  "SHA-256": CryptoJS.HmacSHA256,
  "SHA-384": CryptoJS.HmacSHA384,
  "SHA-512": CryptoJS.HmacSHA512,
} as const;

export function isHmacAlgorithm(value: string): value is HmacAlgorithm {
  return (HMAC_ALGORITHMS as readonly string[]).includes(value);
}

export function hmacDigest(algorithm: HmacAlgorithm, key: string, message: string) {
  const digest = HMAC[algorithm](message, key);
  return {
    hex: digest.toString(CryptoJS.enc.Hex),
    base64: CryptoJS.enc.Base64.stringify(digest),
  };
}
