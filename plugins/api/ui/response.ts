import type { Body, Field } from "@plugins/api/ui/types";

export type ResponseFormat = "json" | "html" | "xml" | "text" | "binary";

export type ResponseCookie = {
  name: string;
  value: string;
  path: string;
  domain: string;
  expires: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: string;
};

export function responseKind(contentType: string, bodyKind: string | undefined, text: string): ResponseFormat {
  if (bodyKind === "binary") return "binary";
  const type = contentType.toLowerCase();
  if (bodyKind === "json" || type.includes("json") || looksJson(text)) return "json";
  if (type.includes("html") || startsWith(text, "<!doctype html") || startsWith(text, "<html")) return "html";
  if (type.includes("xml") || startsWith(text, "<?xml")) return "xml";
  return "text";
}

export function prettyBody(text: string, kind: ResponseFormat): string {
  if (kind !== "json" || !text.trim()) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

export const CHARSETS = ["UTF-8", "GBK", "GB2312", "GB18030", "Big5", "Shift_JIS", "EUC-JP", "EUC-KR", "ISO-8859-1", "Windows-1252"] as const;

const CHARSET_ALIAS: Record<string, string> = {
  "utf-8": "UTF-8",
  utf8: "UTF-8",
  gbk: "GBK",
  gb2312: "GB2312",
  gb18030: "GB18030",
  big5: "Big5",
  "cn-big5": "Big5",
  "shift-jis": "Shift_JIS",
  sjis: "Shift_JIS",
  "euc-jp": "EUC-JP",
  "euc-kr": "EUC-KR",
  "iso-8859-1": "ISO-8859-1",
  latin1: "ISO-8859-1",
  "windows-1252": "Windows-1252",
  cp1252: "Windows-1252",
};

const DECODER_LABEL: Record<string, string> = {
  "UTF-8": "utf-8",
  GBK: "gbk",
  GB2312: "gbk",
  GB18030: "gb18030",
  Big5: "big5",
  Shift_JIS: "shift_jis",
  "EUC-JP": "euc-jp",
  "EUC-KR": "euc-kr",
  "ISO-8859-1": "windows-1252",
  "Windows-1252": "windows-1252",
};

export function charsetOf(contentType: string): string {
  const match = /charset=([^;]+)/i.exec(contentType);
  const value = match?.[1]?.trim().replace(/"/g, "") ?? "";
  if (!value) return "UTF-8";
  return CHARSET_ALIAS[value.toLowerCase().replace(/[_\s]/g, "-")] ?? value;
}

export function charsetOptions(current: string): string[] {
  const known = CHARSETS.some((item) => item.toLowerCase() === current.toLowerCase());
  return known || !current ? [...CHARSETS] : [current, ...CHARSETS];
}

export function joinBytes(chunks: Uint8Array[]): Uint8Array {
  const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export function decodeBody(bytes: Uint8Array, charset: string): string {
  const label = DECODER_LABEL[charset] ?? charset;
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

export function formatSize(size: number): { value: string; unit: "B" | "KB" | "MB" } {
  const bytes = Number.isFinite(size) ? Math.max(0, size) : 0;
  if (bytes < 1024) return { value: String(Math.round(bytes)), unit: "B" };
  if (bytes < 1024 * 1024) return { value: trimNumber(bytes / 1024), unit: "KB" };
  return { value: trimNumber(bytes / (1024 * 1024)), unit: "MB" };
}

export function headerValue(headers: Field[] | undefined, name: string): string {
  const found = headers?.find((header) => header.name.toLowerCase() === name.toLowerCase());
  return found?.value ?? "";
}

export function responseCookies(headers: Field[] | undefined): ResponseCookie[] {
  return (headers ?? []).flatMap((header) => (header.name.toLowerCase() === "set-cookie" ? [parseSetCookie(header.value)] : []));
}

export function requestBodyText(body: Body): string {
  if (body.kind === "json" || body.kind === "text") return body.text;
  if (body.kind === "form") return body.fields.filter((field) => field.enabled && field.name).map((field) => `${field.name}=${field.value}`).join("&");
  if (body.kind === "file") return body.path;
  if (body.kind === "multipart") {
    return body.fields.map((part) => (part.kind === "file" ? `${part.name}: ${part.path}` : `${part.name}=${part.value}`)).join("\n");
  }
  return "";
}

export function historyFields(value: unknown): Field[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    return [{
      enabled: record.enabled !== false,
      name: typeof record.name === "string" ? record.name : "",
      value: typeof record.value === "string" ? record.value : "",
      description: typeof record.description === "string" ? record.description : "",
      required: record.required === true,
      type: typeof record.type === "string" ? record.type : "string",
    }];
  });
}

export function countMatches(text: string, query: string): number {
  const needle = query.trim().toLowerCase();
  if (!needle) return 0;
  const hay = text.toLowerCase();
  let count = 0;
  let index = 0;
  while (index < hay.length) {
    const at = hay.indexOf(needle, index);
    if (at < 0) break;
    count += 1;
    if (count >= 999) return count;
    index = at + needle.length;
  }
  return count;
}

function parseSetCookie(raw: string): ResponseCookie {
  const parts = raw.split(";").map((part) => part.trim()).filter(Boolean);
  const first = parts[0] ?? "";
  const eq = first.indexOf("=");
  const cookie: ResponseCookie = {
    name: eq >= 0 ? first.slice(0, eq) : first,
    value: eq >= 0 ? first.slice(eq + 1) : "",
    path: "",
    domain: "",
    expires: "",
    httpOnly: false,
    secure: false,
    sameSite: "",
  };
  for (const part of parts.slice(1)) {
    const split = part.indexOf("=");
    const key = (split >= 0 ? part.slice(0, split) : part).trim().toLowerCase();
    const val = split >= 0 ? part.slice(split + 1).trim() : "";
    if (key === "path") cookie.path = val;
    else if (key === "domain") cookie.domain = val;
    else if (key === "expires") cookie.expires = val;
    else if (key === "max-age" && !cookie.expires) cookie.expires = val;
    else if (key === "httponly") cookie.httpOnly = true;
    else if (key === "secure") cookie.secure = true;
    else if (key === "samesite") cookie.sameSite = val;
  }
  return cookie;
}

function looksJson(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

function startsWith(text: string, prefix: string): boolean {
  return text.trimStart().toLowerCase().startsWith(prefix);
}

function trimNumber(value: number): string {
  const fixed = value >= 100 ? value.toFixed(0) : value.toFixed(2);
  return fixed.replace(/\.0+$/, "").replace(/(\.\d)0$/, "$1");
}
