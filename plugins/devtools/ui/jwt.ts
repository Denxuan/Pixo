import { formatInstant, validTimeZone } from "@plugins/devtools/ui/timestamp";

const MAX_LENGTH = 100_000;
const TIME_CLAIMS = ["exp", "iat", "nbf"] as const;

export type JwtClaim = (typeof TIME_CLAIMS)[number];

export type JwtTime = {
  claim: JwtClaim;
  seconds: number;
  text: string;
};

export type JwtResult =
  | { ok: false; code: "empty" | "invalid" | "too_long" }
  | {
    ok: true;
    header: string;
    payload: string;
    algorithm: string;
    signature: string;
    times: JwtTime[];
    expired: boolean | null;
    pending: boolean | null;
  };

export function decodeJwt(input: string, timeZone: string, now = Date.now()): JwtResult {
  const token = normalize(input);
  if (!token) return { ok: false, code: "empty" };
  if (token.length > MAX_LENGTH) return { ok: false, code: "too_long" };
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, code: "invalid" };
  const [headerPart, payloadPart, signature] = parts;
  if (!headerPart || !payloadPart || signature == null) return { ok: false, code: "invalid" };
  if (!/^[A-Za-z0-9_-]*$/.test(signature)) return { ok: false, code: "invalid" };
  const headerText = decodePart(headerPart);
  const payloadText = decodePart(payloadPart);
  if (headerText == null || payloadText == null) return { ok: false, code: "invalid" };
  let header: unknown;
  let payload: unknown;
  try {
    header = JSON.parse(headerText);
    payload = JSON.parse(payloadText);
  } catch {
    return { ok: false, code: "invalid" };
  }
  if (!validTimeZone(timeZone)) return { ok: false, code: "invalid" };
  const algorithm = textClaim(header, "alg");
  const record = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : null;
  const times: JwtTime[] = [];
  for (const claim of TIME_CLAIMS) {
    if (!record || !Object.prototype.hasOwnProperty.call(record, claim)) continue;
    const seconds = numericDate(record[claim]);
    if (seconds == null) continue;
    const text = formatInstant(seconds * 1000, timeZone);
    if (!text) continue;
    times.push({ claim, seconds, text });
  }
  const exp = times.find((item) => item.claim === "exp");
  const nbf = times.find((item) => item.claim === "nbf");
  return {
    ok: true,
    header: JSON.stringify(header, null, 2),
    payload: JSON.stringify(payload, null, 2),
    algorithm,
    signature,
    times,
    expired: exp ? now >= exp.seconds * 1000 : null,
    pending: nbf ? now < nbf.seconds * 1000 : null,
  };
}

function normalize(input: string) {
  let text = input.trim();
  text = text.replace(/^bearer\s+/i, "");
  text = text.replace(/\s+/g, "");
  if (text.length >= 2 && ((text.startsWith("\"") && text.endsWith("\"")) || (text.startsWith("'") && text.endsWith("'")))) {
    text = text.slice(1, -1);
  }
  return text;
}

function decodePart(value: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function textClaim(value: unknown, key: string) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const claim = (value as Record<string, unknown>)[key];
  return typeof claim === "string" ? claim : "";
}

function numericDate(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const ms = value * 1000;
  if (!Number.isSafeInteger(Math.trunc(ms)) || Math.abs(ms) > 8.64e15) return null;
  return value;
}
