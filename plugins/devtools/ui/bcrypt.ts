import bcrypt from "bcryptjs";

export const BCRYPT_ROUNDS = [4, 6, 8, 10, 12] as const;

export type BcryptRounds = (typeof BCRYPT_ROUNDS)[number];

const MAX_PASSWORD = 10_000;
const MAX_HASH = 200;
const MAX_VERIFY_ROUNDS = 14;
const HASH_PATTERN = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

export type BcryptFailure = "empty" | "need_hash" | "invalid" | "cost" | "too_long" | "failed";

export type BcryptHashResult =
  | { ok: true; hash: string; truncated: boolean }
  | { ok: false; code: BcryptFailure };

export type BcryptVerifyResult =
  | { ok: true; match: boolean; truncated: boolean }
  | { ok: false; code: BcryptFailure };

export function isBcryptRounds(value: number): value is BcryptRounds {
  return (BCRYPT_ROUNDS as readonly number[]).includes(value);
}

export async function hashPassword(password: string, rounds: BcryptRounds): Promise<BcryptHashResult> {
  if (password.length > MAX_PASSWORD) return { ok: false, code: "too_long" };
  if (password.length === 0) return { ok: false, code: "empty" };
  if (!isBcryptRounds(rounds)) return { ok: false, code: "failed" };
  try {
    const hash = await bcrypt.hash(password, rounds);
    return { ok: true, hash, truncated: bcrypt.truncates(password) };
  } catch {
    return { ok: false, code: "failed" };
  }
}

export async function verifyPassword(password: string, hash: string): Promise<BcryptVerifyResult> {
  const compact = hash.replace(/\s+/g, "");
  if (password.length > MAX_PASSWORD || hash.length > MAX_HASH) return { ok: false, code: "too_long" };
  if (password.length === 0) return { ok: false, code: "empty" };
  if (compact.length === 0) return { ok: false, code: "need_hash" };
  if (!HASH_PATTERN.test(compact)) return { ok: false, code: "invalid" };
  const rounds = Number(compact.slice(4, 6));
  if (rounds > MAX_VERIFY_ROUNDS) return { ok: false, code: "cost" };
  try {
    const match = await bcrypt.compare(password, compact);
    return { ok: true, match, truncated: bcrypt.truncates(password) };
  } catch {
    return { ok: false, code: "invalid" };
  }
}
