import { parse, stringify } from "yaml";

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("invalid");
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function csvRows(text: string) {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false, closed = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === "," || c === "\n" || c === "\r") {
      row.push(cell); cell = ""; closed = false;
      if (c !== ",") {
        rows.push(row); row = [];
        if (c === "\r" && s[i + 1] === "\n") i++;
      }
    } else {
      check(!closed);
      if (c === '"') { check(!cell); quoted = true; } else cell += c;
    }
  }
  check(!quoted);
  if (row.length || cell || closed) rows.push([...row, cell]);
  const header = rows.shift();
  check(header && header.every(Boolean) && new Set(header).size === header.length);
  return rows.map(values => {
    check(values.length === header.length);
    return Object.fromEntries(header.map((h,i) => [h, values[i]]));
  });
}

function toCsv(data: unknown) {
  check(Array.isArray(data) && data.length && data.every(object));
  const keys = [...new Set(data.flatMap(r => Object.keys(r)))];
  check(keys.length && data.length * keys.length <= 500000);
  const quote = (v: unknown) => {
    const s = typeof v === "object" && v !== null ? JSON.stringify(v) : String(v ?? "");
    return '"' + s.replace(/"/g, '""') + '"';
  };
  return [keys.map(quote).join(","), ...data.map(r => keys.map(k =>
    quote(Object.prototype.hasOwnProperty.call(r,k) ? r[k] : "")).join(","))].join("\r\n");
}

function properties(input: string, env: boolean) {
  const root: Record<string, unknown> = Object.create(null);
  for (const line of input.split(/\r?\n/)) {
    if (!line.trim() || /^\s*[#!]/.test(line)) continue;
    const match = /^\s*([^\s=:]+)\s*([=:])\s*(.*)$/.exec(line);
    check(match && (!env || (match[2] === "=" && /^[A-Za-z_]\w*$/.test(match[1]))));
    const parts = env ? [match[1]] : match[1].split(".");
    let current = root;
    for (const key of parts.slice(0,-1)) {
      const next: unknown = current[key] ??= Object.create(null);
      check(object(next)); current = next;
    }
    const key = parts[parts.length - 1];
    check(key && !(key in current));
    const raw = match[3];
    current[key] = env && raw.startsWith('"') ? JSON.parse(raw)
      : env && /^'.*'$/.test(raw) ? raw.slice(1,-1) : raw;
  }
  return root;
}

function flat(data: unknown, env: boolean, prefix = ""): string[] {
  check(object(data));
  return Object.entries(data).flatMap(([k,v]) => {
    check(k && !/[\s=:]/.test(k));
    const key = prefix + k;
    if (object(v)) return flat(v, env, key + (env ? "_" : "."));
    check(!Array.isArray(v) && (!env || /^[A-Za-z_]\w*$/.test(key)));
    const value = String(v ?? "");
    check(env || !/[\r\n]/.test(value));
    return [key + "=" + (env ? JSON.stringify(value) : value)];
  });
}

function xmlValue(el: Element): unknown {
  const result: Record<string, unknown> = Object.create(null);
  for (const attr of Array.from(el.attributes)) result["@" + attr.name] = attr.value;
  const text = Array.from(el.childNodes).filter(n => n.nodeType === 3 || n.nodeType === 4).map(n => n.nodeValue).join("");
  if (!el.children.length && !el.attributes.length) return text;
  if (text.trim()) result["#text"] = text;
  for (const child of Array.from(el.children)) {
    const key = child.tagName, value = xmlValue(child), old = result[key];
    if (old === undefined) result[key] = value;
    else if (Array.isArray(old)) old.push(value);
    else result[key] = [old, value];
  }
  return result;
}

function xmlNode(name: string, value: unknown): string {
  check(/^[a-zA-Z_][\w.:-]*$/.test(name));
  if (Array.isArray(value)) return value.map(v => xmlNode(name,v)).join("");
  const escape = (v: unknown) => String(v ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
  let attrs = "", body = "";
  if (object(value)) for (const [key,v] of Object.entries(value)) {
    if (key.startsWith("@")) {
      check(/^@[a-zA-Z_][\w.:-]*$/.test(key));
      attrs += " " + key.slice(1) + '="' + escape(v) + '"';
    } else body += key === "#text" ? escape(v) : xmlNode(key,v);
  } else body = escape(value);
  return "<" + name + attrs + ">" + body + "</" + name + ">";
}

export const formats = ["JSON","YAML","XML","CSV","Properties",".env"] as const;
export function convert(input: string, from: string, to: string) {
  let data: unknown;
  switch (from) {
    case "JSON": data = JSON.parse(input); break;
    case "YAML": data = parse(input, { maxAliasCount: 0 }); break;
    case "XML": {
      check(!/<!DOCTYPE|<!ENTITY/i.test(input));
      const doc = new DOMParser().parseFromString(input,"application/xml");
      check(!doc.querySelector("parsererror"));
      data = { [doc.documentElement.tagName]: xmlValue(doc.documentElement) }; break;
    }
    case "CSV": data = csvRows(input); break;
    default: data = properties(input, from === ".env");
  }
  switch (to) {
    case "JSON": return JSON.stringify(data,null,2);
    case "YAML": return stringify(data);
    case "CSV": return toCsv(data);
    case "XML": {
      check(object(data) && Object.keys(data).length === 1);
      const [key,value] = Object.entries(data)[0];
      check(!Array.isArray(value));
      return xmlNode(key,value);
    }
    default: {
      const lines = flat(data,to === ".env");
      check(new Set(lines.map(l => l.split("=")[0])).size === lines.length);
      return lines.join("\n");
    }
  }
}

export function jsonPath(input: string, path: string) {
  check(path.startsWith("$"));
  let nodes: unknown[] = [JSON.parse(input)];
  const pattern = /\.(\*|[\w$-]+)|\[(\d+|\*|"[^"]*"|'[^']*')\]/y;
  for (let i = 1; i < path.length;) {
    pattern.lastIndex = i;
    const m = pattern.exec(path);
    check(m);
    i = pattern.lastIndex;
    const token = m[1] ?? m[2];
    const key = token.replace(/^['"]|['"]$/g,"");
    nodes = nodes.flatMap(v => {
      if (!object(v) && !Array.isArray(v)) return [];
      if (token === "*") return Object.values(v);
      return Object.prototype.hasOwnProperty.call(v,key) ? [(v as Record<string,unknown>)[key]] : [];
    });
  }
  return JSON.stringify(nodes,null,2);
}
