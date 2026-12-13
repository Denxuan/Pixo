export type UuidVersion = "v4" | "v7";

export type UuidFormat = {
  upper: boolean;
  hyphen: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

export function randomBytes(length: number) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function createUuid(version: UuidVersion, bytes: Uint8Array, timestamp = Date.now()) {
  if (bytes.length < 16) throw new Error("bytes");
  const out = bytes.slice(0, 16);
  if (version === "v7") {
    const ts = BigInt(timestamp);
    out[0] = Number((ts >> 40n) & 255n);
    out[1] = Number((ts >> 32n) & 255n);
    out[2] = Number((ts >> 24n) & 255n);
    out[3] = Number((ts >> 16n) & 255n);
    out[4] = Number((ts >> 8n) & 255n);
    out[5] = Number(ts & 255n);
    out[6] = (out[6] & 0x0f) | 0x70;
  } else {
    out[6] = (out[6] & 0x0f) | 0x40;
  }
  out[8] = (out[8] & 0x3f) | 0x80;
  return out;
}

export function formatUuid(bytes: Uint8Array, format: UuidFormat) {
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const body = format.hyphen
    ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    : hex;
  return format.upper ? body.toUpperCase() : body;
}

export function generateUuids(version: UuidVersion, count: number, format: UuidFormat) {
  if (!Number.isInteger(count) || count < 1 || count > 100) return [];
  const values: string[] = [];
  for (let index = 0; index < count; index += 1) {
    values.push(formatUuid(createUuid(version, randomBytes(16)), format));
  }
  return values;
}

export function isUuid(value: string) {
  return UUID_RE.test(value);
}
