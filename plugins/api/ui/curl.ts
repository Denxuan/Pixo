import { blankField } from "@plugins/api/ui/model";
import type { Auth, Body, Field, HttpRequest } from "@plugins/api/ui/types";

export type CurlImport = {
  method: string;
  url: string;
  query: Field[];
  headers: Field[];
  body: Body;
  auth: Auth;
  authSecret: string;
};

export function parseCurl(source: string): CurlImport | null {
  const tokens = tokenize(source);
  if (tokens.length === 0) return null;
  let index = tokens[0]?.toLowerCase() === "curl" ? 1 : 0;
  let method = "";
  let url = "";
  const headers: Field[] = [];
  const data: string[] = [];
  let user = "";
  let json = false;
  while (index < tokens.length) {
    const token = tokens[index] ?? "";
    const next = tokens[index + 1] ?? "";
    if (token === "-X" || token === "--request") {
      method = next.toUpperCase();
      index += 2;
      continue;
    }
    if (token === "-H" || token === "--header") {
      const header = headerField(next);
      if (header) headers.push(header);
      index += 2;
      continue;
    }
    if (token === "-d" || token === "--data" || token === "--data-raw" || token === "--data-binary" || token === "--data-urlencode") {
      data.push(next);
      index += 2;
      continue;
    }
    if (token === "--json") {
      json = true;
      data.push(next);
      index += 2;
      continue;
    }
    if (token === "-u" || token === "--user") {
      user = next;
      index += 2;
      continue;
    }
    if (token === "--url") {
      url = next;
      index += 2;
      continue;
    }
    if (token.startsWith("-")) {
      index += token === "-A" || token === "--user-agent" || token === "-o" || token === "--output" ? 2 : 1;
      continue;
    }
    if (!url) url = token;
    index += 1;
  }
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const query = [...parsed.searchParams.entries()].map(([name, value]) => ({ ...blankField(), name, value }));
  parsed.search = "";
  const raw = data.join("&");
  const contentType = headerValue(headers, "content-type");
  const body = requestBody(raw, contentType, json);
  const auth = basicAuth(user, headers);
  if (!method) method = raw || json ? "POST" : "GET";
  return {
    method,
    url: parsed.toString(),
    query,
    headers,
    body,
    auth: auth.auth,
    authSecret: auth.secret,
  };
}

export function toCurl(request: HttpRequest, authSecret: string, baseUrl = "", sse = false): string | null {
  const url = requestUrl(request, authSecret, baseUrl);
  if (!url) return null;
  const method = request.method.trim().toUpperCase() || "GET";
  const lines = [`curl -X ${method} ${quote(url)}`];
  if (request.followRedirects) lines.push("-L");
  if (request.insecureTls) lines.push("-k");
  const headers = enabled(request.headers).filter((header) => header.name);
  if (sse && !hasHeader(headers, "accept")) headers.push({ ...blankField(), name: "Accept", value: "text/event-stream" });
  appendAuth(request.auth, authSecret, headers, lines);
  ensureContentType(request.body, headers);
  for (const header of headers) lines.push(`-H ${quote(`${header.name}: ${header.value}`)}`);
  const cookies = enabled(request.cookies).filter((cookie) => cookie.name);
  if (cookies.length > 0) lines.push(`-b ${quote(cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; "))}`);
  lines.push(...bodyLines(request.body));
  return lines.join(" \\\n  ");
}

function requestUrl(request: HttpRequest, authSecret: string, baseUrl: string): string {
  const joined = joinBase(baseUrl, applyPath(request.url.trim(), request.path));
  if (!joined) return "";
  const query = enabled(request.query).filter((field) => field.name);
  if (request.auth.kind === "apikey" && request.auth.in === "query" && request.auth.name) {
    query.push({ ...blankField(), name: request.auth.name, value: authSecret });
  }
  if (query.length === 0) return joined;
  const text = query.map((field) => `${encodeQuery(field.name)}=${encodeQuery(field.value)}`).join("&");
  return `${joined}${joined.includes("?") ? "&" : "?"}${text}`;
}

function applyPath(url: string, fields: Field[]): string {
  const hashAt = url.indexOf("#");
  const hash = hashAt >= 0 ? url.slice(hashAt) : "";
  const withoutHash = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const queryAt = withoutHash.indexOf("?");
  const path = queryAt >= 0 ? withoutHash.slice(0, queryAt) : withoutHash;
  const query = queryAt >= 0 ? withoutHash.slice(queryAt) : "";
  const next = enabled(fields).reduce((current, field) => {
    if (!field.name || !field.value) return current;
    const token = field.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const value = field.value.includes("{{") ? field.value : encodeURIComponent(field.value);
    return current.replace(new RegExp(`\\{${token}\\}`, "g"), value).replace(new RegExp(`:${token}(?=/|$)`, "g"), value);
  }, path);
  return next + query + hash;
}

function joinBase(base: string, url: string): string {
  if (!url) return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  const root = base.trim().replace(/\/+$/, "");
  if (!root) return url;
  return `${root}/${url.replace(/^\/+/, "")}`;
}

function appendAuth(auth: Auth, secret: string, headers: Field[], lines: string[]) {
  if (auth.kind === "bearer" && secret && !hasHeader(headers, "authorization")) {
    headers.push({ ...blankField(), name: "Authorization", value: `Bearer ${secret}` });
  }
  if (auth.kind === "basic" && !hasHeader(headers, "authorization")) lines.push(`-u ${quote(`${auth.username}:${secret}`)}`);
  if (auth.kind === "apikey" && auth.in === "header" && auth.name && !hasHeader(headers, auth.name)) {
    headers.push({ ...blankField(), name: auth.name, value: secret });
  }
}

function ensureContentType(body: Body, headers: Field[]) {
  if (hasHeader(headers, "content-type")) return;
  if (body.kind === "json") headers.push({ ...blankField(), name: "Content-Type", value: "application/json" });
  if (body.kind === "text" && body.contentType) headers.push({ ...blankField(), name: "Content-Type", value: body.contentType });
  if (body.kind === "file" && body.contentType) headers.push({ ...blankField(), name: "Content-Type", value: body.contentType });
}

function bodyLines(body: Body): string[] {
  if (body.kind === "json" || body.kind === "text") return body.text ? [`--data ${quote(body.text)}`] : [];
  if (body.kind === "form") {
    const text = enabled(body.fields).filter((field) => field.name).map((field) => `${encodeQuery(field.name)}=${encodeQuery(field.value)}`).join("&");
    return text ? [`--data ${quote(text)}`] : [];
  }
  if (body.kind === "multipart") {
    return body.fields.filter((part) => part.enabled && part.name).map((part) => `-F ${quote(part.kind === "file" ? `${part.name}=@${part.path}` : `${part.name}=${part.value}`)}`);
  }
  if (body.kind === "file" && body.path) return [`--data-binary ${quote(`@${body.path}`)}`];
  return [];
}

function enabled(fields: Field[]): Field[] {
  return fields.filter((field) => field.enabled);
}

function hasHeader(headers: Field[], name: string): boolean {
  return headers.some((header) => header.name.toLowerCase() === name.toLowerCase());
}

function encodeQuery(value: string): string {
  return value.includes("{{") ? value : encodeURIComponent(value);
}

function quote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function requestBody(raw: string, contentType: string, json: boolean): Body {
  if (!raw && !json) return { kind: "none" };
  const type = contentType.toLowerCase();
  if (json || type.includes("json") || looksJson(raw)) return { kind: "json", text: raw || "{\n}\n" };
  if (type.includes("application/x-www-form-urlencoded")) {
    return {
      kind: "form",
      fields: raw.split("&").filter(Boolean).map((part) => {
        const [name, value = ""] = part.split("=");
        return { ...blankField(), name: decode(name ?? ""), value: decode(value) };
      }),
    };
  }
  return { kind: "text", contentType: contentType || "text/plain", text: raw };
}

function basicAuth(user: string, headers: Field[]): { auth: Auth; secret: string } {
  if (headerValue(headers, "authorization") || !user.includes(":")) return { auth: { kind: "none" }, secret: "" };
  const split = user.indexOf(":");
  return { auth: { kind: "basic", username: user.slice(0, split) }, secret: user.slice(split + 1) };
}

function headerField(value: string): Field | null {
  const split = value.indexOf(":");
  if (split <= 0) return null;
  return { ...blankField(), name: value.slice(0, split).trim(), value: value.slice(split + 1).trim() };
}

function headerValue(headers: Field[], name: string): string {
  return headers.find((header) => header.name.toLowerCase() === name)?.value ?? "";
}

function looksJson(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value.split("+").join(" "));
  } catch {
    return value;
  }
}

function tokenize(source: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | "\"" | null = null;
  let escape = false;
  for (const char of source) {
    if (escape) {
      current += char === "n" ? "\n" : char;
      escape = false;
      continue;
    }
    if (char === "\\" && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === "'" || char === "\"") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) tokens.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current) tokens.push(current);
  return tokens;
}
