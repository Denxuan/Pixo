import type { Draft } from "@plugins/api/ui/types";

export function methodColor(method: string, textColor = ""): string {
  const red = textColor.startsWith("#")
    ? Number.parseInt(textColor.length === 4 ? textColor[1].repeat(2) : textColor.slice(1, 3), 16)
    : Number(/^rgba?\(\s*(\d+)/.exec(textColor)?.[1]);
  if (red < 128) {
    if (method === "GET" || method === "IO") return "#06734e";
    if (method === "POST" || method === "WS") return "#945400";
    if (method === "DELETE") return "#c12c39";
    if (method === "PATCH") return "#00746f";
    return "#195db2";
  }
  if (method === "GET") return "#49cc90";
  if (method === "POST") return "#fca130";
  if (method === "PUT") return "#61affe";
  if (method === "PATCH") return "#50e3c2";
  if (method === "DELETE") return "#f93e3e";
  if (method === "HEAD") return "#ba91ff";
  if (method === "SSE") return "#69aaff";
  if (method === "WS") return "#faad14";
  if (method === "IO") return "#52c41a";
  return "#83baff";
}

export function draftMethod(draft: Draft): string {
  if (draft.document.protocol === "grpc") return draft.document.grpc?.method.trim() ?? "";
  if (draft.document.protocol === "sse") return "SSE";
  if (draft.document.protocol === "websocket") return "WS";
  if (draft.document.protocol === "socketio") return "IO";
  const method = draft.document.http?.method.trim() ?? "";
  return method ? method.toUpperCase() : "GET";
}

export function requestMark(protocol: string, method: string | undefined, live: string | undefined): { text: string; colored: boolean } {
  if (protocol === "grpc") {
    const name = (live ?? method ?? "").trim();
    return { text: name, colored: false };
  }
  if (protocol === "sse") return { text: "SSE", colored: true };
  if (protocol === "websocket") return { text: "WS", colored: true };
  if (protocol === "socketio") return { text: "IO", colored: true };
  const value = (live ?? method ?? "").trim().toUpperCase();
  return { text: value || "GET", colored: true };
}
