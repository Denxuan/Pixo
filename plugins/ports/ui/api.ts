type Caller = <T>(command: string, payload?: unknown) => Promise<T>;
let caller: Caller;
export function setPortsCaller(next: Caller) { caller = next; }
export function call<T>(command: string, payload?: unknown) {
  return caller<T>("ports." + command, payload);
}
export function failure(error: unknown): string {
  if (typeof error === "string") {
    try { return failure(JSON.parse(error)); } catch { return "failed"; }
  }
  const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
  return ["denied", "unavailable", "stale", "docker", "disabled"].includes(code) ? code : "failed";
}
export type Row = {
  port: number; pid: number; address: string; name: string; protocol: "TCP" | "UDP"; v6: boolean;
};
export type Details = {
  cpu: number | null; rss: number | null; elapsed: string; command: string | null;
  cwd: string | null; stamp: string; canStop: boolean;
};
export type Mapping = {
  from: number; to: number; address: string; name: string; destination: string; protocol: string;
};

function address(r: Row) {
  return r.address === "*" ? (r.v6 ? "::" : "0.0.0.0") : r.address;
}
export function endpoint(r: Row) {
  return (r.v6 ? "[" + address(r) + "]" : address(r)) + ":" + r.port;
}
export function browserUrl(r: Row, tls: boolean) {
  if (r.protocol !== "TCP") return null;
  const host = ["*", "::", "0.0.0.0"].includes(r.address) ? (r.v6 ? "::1" : "127.0.0.1") : r.address;
  if (!/^[\da-f:.]+$/i.test(host)) return null;
  return (tls ? "https://" : "http://") + endpoint({ ...r, address: host });
}
export function mapped(r: Row, mappings: Mapping[]) {
  return mappings.filter(m => m.protocol === r.protocol && r.port >= m.from && r.port <= m.to && m.address === address(r));
}
