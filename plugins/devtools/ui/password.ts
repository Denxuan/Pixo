export const SYMBOLS = "!@#$%^&*-_=+?";
export const AMBIGUOUS = "0Oo1lIi";

export type PasswordOptions = {
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
  avoidAmbiguous: boolean;
};

export type PasswordFailure = "empty" | "length" | "count";

export type RandomIndex = (limit: number) => number;

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";

export function unbiasedIndex(value: number, limit: number) {
  if (!Number.isInteger(limit) || limit <= 0 || limit > 0x100000000) return null;
  const bound = 0x100000000 - (0x100000000 % limit);
  if (!Number.isInteger(value) || value < 0 || value >= bound) return null;
  return value % limit;
}

export function secureRandomIndex(limit: number) {
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    const index = unbiasedIndex(buffer[0], limit);
    if (index != null) return index;
  }
}

export function generatePassword(options: PasswordOptions, randomIndex: RandomIndex = secureRandomIndex) {
  if (!Number.isInteger(options.length) || options.length < 1 || options.length > 128) {
    return { ok: false as const, code: "length" as const };
  }
  const pools = characterPools(options);
  if (pools.length === 0) return { ok: false as const, code: "empty" as const };
  const alphabet = pools.join("");
  const chars: string[] = [];
  if (options.length >= pools.length) {
    for (const pool of pools) chars.push(pool[randomIndex(pool.length)] ?? "");
  }
  while (chars.length < options.length) chars.push(alphabet[randomIndex(alphabet.length)] ?? "");
  for (let index = chars.length - 1; index > 0; index -= 1) {
    const swap = randomIndex(index + 1);
    const current = chars[index];
    chars[index] = chars[swap] ?? "";
    chars[swap] = current ?? "";
  }
  return { ok: true as const, password: chars.join("") };
}

export function generatePasswords(options: PasswordOptions, count: number, randomIndex: RandomIndex = secureRandomIndex) {
  if (!Number.isInteger(count) || count < 1 || count > 20) return { ok: false as const, code: "count" as const };
  const passwords: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const next = generatePassword(options, randomIndex);
    if (!next.ok) return next;
    passwords.push(next.password);
  }
  return { ok: true as const, passwords };
}

export function characterPools(options: PasswordOptions) {
  const drop = options.avoidAmbiguous ? new Set(AMBIGUOUS) : null;
  const pools: string[] = [];
  if (options.lower) pools.push(filterChars(LOWER, drop));
  if (options.upper) pools.push(filterChars(UPPER, drop));
  if (options.digits) pools.push(filterChars(DIGITS, drop));
  if (options.symbols) pools.push(SYMBOLS);
  return pools.filter((pool) => pool.length > 0);
}

function filterChars(source: string, drop: Set<string> | null) {
  if (!drop) return source;
  return [...source].filter((char) => !drop.has(char)).join("");
}
