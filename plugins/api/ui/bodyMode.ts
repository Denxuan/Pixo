import { blankField } from "@plugins/api/ui/model";
import type { Body } from "@plugins/api/ui/types";

export const RAW_LANGUAGES = ["json", "xml", "javascript", "text", "html"] as const;
export type RawLanguage = (typeof RAW_LANGUAGES)[number];
export type BodyMode = "none" | "form-data" | "urlencoded" | "binary" | "msgpack" | "raw";

const RAW_TYPE: Record<RawLanguage, string> = {
  json: "application/json",
  xml: "application/xml",
  javascript: "application/javascript",
  text: "text/plain",
  html: "text/html",
};

export function bodySelection(body: Body): { mode: BodyMode; language: RawLanguage } {
  if (body.kind === "none") return { mode: "none", language: "json" };
  if (body.kind === "multipart") return { mode: "form-data", language: "json" };
  if (body.kind === "form") return { mode: "urlencoded", language: "json" };
  if (body.kind === "file") return { mode: "binary", language: "json" };
  if (body.kind === "json") return { mode: "raw", language: "json" };
  const mode = textMode(body.contentType);
  return { mode, language: mode === "msgpack" ? "json" : textLanguage(body.contentType) };
}

export function selectBodyMode(body: Body, mode: BodyMode): Body {
  if (mode === "none") return { kind: "none" };
  if (mode === "form-data") {
    return body.kind === "multipart" ? body : { kind: "multipart", fields: [{ kind: "text", enabled: true, name: "", value: "" }] };
  }
  if (mode === "urlencoded") return body.kind === "form" ? body : { kind: "form", fields: [blankField()] };
  if (mode === "binary") return body.kind === "file" ? body : { kind: "file", path: "", contentType: "" };
  const text = bodyText(body);
  if (mode === "msgpack") return { kind: "text", contentType: "application/msgpack", text };
  return rawBody(text, body.kind === "json" || body.kind === "text" ? bodySelection(body).language : "json");
}

export function selectRawLanguage(body: Body, language: RawLanguage): Body {
  return rawBody(bodyText(body), language);
}

export function formatJsonText(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return "{\n}\n";
  try {
    return `${JSON.stringify(JSON.parse(trimmed), null, 2)}\n`;
  } catch {
    return null;
  }
}

function rawBody(text: string, language: RawLanguage): Body {
  if (language === "json") return { kind: "json", text };
  return { kind: "text", contentType: RAW_TYPE[language], text };
}

function bodyText(body: Body): string {
  if (body.kind === "json" || body.kind === "text") return body.text;
  return "";
}

function textMode(contentType: string): BodyMode {
  return contentType.toLowerCase().includes("msgpack") ? "msgpack" : "raw";
}

function textLanguage(contentType: string): RawLanguage {
  const type = contentType.toLowerCase();
  if (type.includes("xml")) return "xml";
  if (type.includes("javascript")) return "javascript";
  if (type.includes("html")) return "html";
  if (type.includes("json")) return "json";
  return "text";
}
