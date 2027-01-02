import type { HistoryItem } from "@plugins/api/ui/types";
import { normalizeDocument } from "@plugins/api/ui/model";

export function historyRequest(item: HistoryItem) {
  const document = normalizeDocument(item.request, {timeoutSeconds:30,followRedirects:true});
  const http = document?.http;
  if (http) {
    // The stored URL already contains the resolved query and path.
    http.query = [];
    http.path = [];
    http.extractions = [];
    http.auth = {kind:"disabled"};
  }
  if (document?.grpc) document.grpc.auth = {kind:"disabled"};
  return document;
}

export function compareBodies(left: string, right: string) {
  const rows: { path: string; before: string; after: string }[] = [];
  function walk(a: unknown, b: unknown, path: string, depth: number) {
    if (a === b || rows.length >= 101) return;
    if (depth < 20 && a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const read = (value: object) => Object.prototype.hasOwnProperty.call(value,key) ? (value as Record<string,unknown>)[key] : undefined;
        walk(read(a),read(b),path + "/" + key.replace(/~/g,"~0").replace(/\//g,"~1"),depth+1);
        if (rows.length >= 101) break;
      }
    } else {
      rows.push({path:path || "/",before:JSON.stringify(a) ?? "—",after:JSON.stringify(b) ?? "—"});
    }
  }
  try { walk(JSON.parse(left),JSON.parse(right),"",0); }
  catch { if (left !== right) rows.push({path:"/",before:left,after:right}); }
  return rows;
}
