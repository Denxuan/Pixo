import { parse } from "yaml";
import { blankField, blankHttp } from "@plugins/api/ui/model";
import { syncPathFields } from "@plugins/api/ui/params";
import type { ApiSettings, Document, Field } from "@plugins/api/ui/types";

type Obj = Record<string, unknown>;
type Item = { name: string; folder: string; document: Document };
const obj = (v: unknown): Obj => v && typeof v === "object" && !Array.isArray(v) ? v as Obj : {};
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const str = (v: unknown) => typeof v === "string" ? v : "";
const title = (s: string) => Array.from(s.replace(/[\x00-\x1f\x7f]/g," ").trim()).slice(0,200).join("");
const stringify = (v: unknown) => typeof v === "string" ? v : JSON.stringify(v, null, 2);
const verbs = ["get","post","put","patch","delete","head","options","trace"];

export function parseSpec(text: string, source: string, defaults: Pick<ApiSettings,"timeoutSeconds"|"followRedirects">) {
  if (text.length > 4194304) throw new Error("size");
  const root = obj(parse(text, {maxAliasCount: 0, schema:"core", logLevel:"error"}));
  const v2 = root.swagger === "2.0";
  if (!v2 && !/^3\.[01]\./.test(str(root.openapi))) throw new Error("version");
  function resolve(value: unknown): Obj {
    let schema = obj(value);
    for (let depth = 0; schema.$ref; depth++) {
      const ref = str(schema.$ref);
      if (depth > 12 || !ref.startsWith("#/")) throw new Error("ref");
      schema = root;
      for (const key of ref.slice(2).split("/")) {
        const part = decodeURIComponent(key).replace(/~1/g,"/").replace(/~0/g,"~");
        if (!Object.prototype.hasOwnProperty.call(schema, part)) throw new Error("ref");
        schema = obj(schema[part]);
      }
    }
    return schema;
  }
  let budget = 50000;
  function sample(value: unknown, depth = 0, seen = new Set<Obj>()): unknown {
    if (--budget < 0) throw new Error("size");
    const schema = resolve(value);
    if (depth > 8 || seen.has(schema)) return null;
    const next = new Set(seen).add(schema);
    const example = schema.example ?? schema.default ?? list(schema.enum)[0];
    if (example != null) return example;
    const variant = list(schema.oneOf)[0] ?? list(schema.anyOf)[0];
    if (variant) return sample(variant,depth+1,next);
    if (schema.type === "array" || schema.items) return [sample(schema.items,depth+1,next)];
    if (schema.properties || schema.type === "object" || schema.allOf) {
      const result: Obj = Object.create(null);
      for (const sub of list(schema.allOf)) Object.assign(result,obj(sample(sub,depth+1,next)));
      for (const [name, field] of Object.entries(obj(schema.properties))) {
        if (!resolve(field).readOnly) result[name] = sample(field,depth+1,next);
      }
      return result;
    }
    if (schema.type === "integer" || schema.type === "number") return 0;
    return schema.type === "boolean" ? false : "";
  }
  function content(input: unknown) {
    const media = obj(resolve(input).content);
    const kind = Object.keys(media).find(key => key.includes("json")) ?? Object.keys(media)[0];
    const data = obj(media[kind]);
    const example = data.example ?? resolve(Object.values(obj(data.examples))[0]).value;
    return {kind, schema:data.schema, example};
  }
  function server(op: Obj, path: Obj) {
    const entry = obj(list(op.servers)[0] ?? list(path.servers)[0] ?? list(root.servers)[0]);
    const base = v2 ? (str(root.host) ? (str(list(root.schemes)[0]) || (source ? new URL(source).protocol.slice(0,-1) : "https")) + "://" + str(root.host) : "") + str(root.basePath)
      : str(entry.url).replace(/\{([^}]+)\}/g, (_,key) => str(obj(obj(entry.variables)[key]).default));
    if (!source && !base.startsWith("http")) return base.replace(/\/$/,"");
    const url = new URL(base || "/",source || undefined);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error("server");
    return url.href.replace(/\/$/,"");
  }
  const items: Item[] = [];
  let bytes = 0;
  for (const [route, raw] of Object.entries(obj(root.paths))) {
    if (!route.startsWith("/")) continue;
    const path = resolve(raw);
    for (const verb of verbs) {
      if (!path[verb]) continue;
      const op = resolve(path[verb]);
      const http = blankHttp(defaults);
      http.auth = {kind:"disabled"};
      http.url = server(op,path) + route;
      http.method = verb.toUpperCase();
      http.description = str(op.description) || str(op.summary);
      if (op.deprecated) http.status = "deprecated";
      const form: Field[] = [];
      for (const rawParam of [...list(path.parameters), ...list(op.parameters)]) {
        const param = resolve(rawParam);
        const schema = param.schema ? resolve(param.schema) : param;
        if (param.in === "body") {
          http.body = {kind:"json",text:JSON.stringify(sample(schema),null,2)};
          continue;
        }
        const rows = param.in === "header" ? http.headers : param.in === "cookie" ? http.cookies :
          param.in === "query" ? http.query : param.in === "path" ? http.path : param.in === "formData" ? form : null;
        const name = str(param.name);
        if (!rows || !name) continue;
        const field = {...blankField(),name,required:param.required === true,description:str(param.description),
          type:str(schema.type) || "string",value:stringify(param.example ?? schema.example ?? schema.default ?? "")};
        field.enabled = field.required || !!field.value;
        const prior = rows.find(row => row.name === name);
        if (prior) Object.assign(prior,field); else rows.push(field);
      }
      http.path = syncPathFields(http.url, http.path);
      if (form.length) http.body = {kind:"form",fields:form};
      if (op.requestBody) {
        const {kind,schema,example} = content(op.requestBody);
        const value = example ?? sample(schema);
        if (kind?.includes("json")) http.body = {kind:"json",text:JSON.stringify(value,null,2)};
        else if (kind?.includes("form")) http.body = {kind:"form", fields:Object.entries(obj(value)).map(([name,v]) => ({...blankField(),name,value:stringify(v)}))};
        else if (kind) http.body = {kind:"text",contentType:kind,text:stringify(value)};
      }
      const success = Object.entries(obj(op.responses)).find(([code]) => /^2\d\d$/.test(code));
      if (success) {
        const response = resolve(success[1]);
        const media = content(response);
        const schema = media.schema ?? response.schema;
        const example = media.example ?? Object.values(obj(response.examples))[0] ?? (schema ? sample(schema) : undefined);
        if (example !== undefined) http.example = {status:Number(success[0]),contentType:media.kind || "application/json",body:stringify(example)};
      }
      const name = title(str(op.summary) || str(op.operationId)) || title(http.method + " " + route);
      bytes += JSON.stringify(http).length;
      if (bytes > 4194304 || items.length >= 2000) throw new Error("size");
      items.push({ name, folder:title(str(list(op.tags)[0])), document:{protocol:"http",http} });
    }
  }
  if (!items.length) throw new Error("empty");
  return {name:title(str(obj(root.info).title)) || (v2 ? "Swagger" : "OpenAPI"), items};
}
