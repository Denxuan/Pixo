import { expect, test } from "vitest";
import { convert, jsonPath } from "./formats";
import { model, targets } from "./codegen";
import { edit, formatSql, lineDiff } from "./textTools";
import { cidr, radix, size, dateCalc, lookup } from "./utilities";
import { certificate } from "./certificate";
import zh from "./lang/zh-CN.json";
import en from "./lang/en.json";

test("YAML round trip retains strings and rejects duplicate keys",()=>{
  const value={port:8080, flags:[false,"true","001"]};
  const yaml=convert(JSON.stringify(value),"JSON","YAML");
  expect(JSON.parse(convert(yaml,"YAML","JSON"))).toEqual(value);
  expect(()=>convert("a: 1\na: 2","YAML","JSON")).toThrow();
});
test("properties and dotenv preserve equals, reject collisions and inherited keys",()=>{
  const text="spring.port=8080\nspring.url=http://localhost?a=b";
  expect(convert(convert(text,"Properties","YAML"),"YAML","Properties")).toBe(text);
  expect(convert('TOKEN="a=b"',".env","YAML")).toContain("a=b");
  expect(()=>convert("a=2\na.b=3","Properties","JSON")).toThrow();
  convert("__proto__.test=foo","Properties","JSON");
  expect({}).not.toHaveProperty("test");
});
test("CSV quoting and embedded newlines",()=>{
  const items=[{a:'a,"b"',b:"x\ny"}];
  expect(JSON.parse(convert(convert(JSON.stringify(items),"JSON","CSV"),"CSV","JSON"))).toEqual(items);
  expect(()=>convert("a,a\n1,2","CSV","JSON")).toThrow();
});
test("XML attributes, repeated children, escaping and invalid roots",()=>{
  expect(convert('{"x":{"@id":1,"item":["a","b&c"]}}',"JSON","XML")).toBe('<x id="1"><item>a</item><item>b&amp;c</item></x>');
  expect(()=>convert('{"a":1,"b":2}',"JSON","XML")).toThrow();
});
test("path does not evaluate expressions",()=>{
  const input='{"x":[{"a.b":1},{"a.b":2}]}';
  expect(JSON.parse(jsonPath(input,"$.x[*]['a.b']"))).toEqual([1,2]);
  expect(()=>jsonPath(input,"$.x[eval()]")).toThrow();
});
test("nested model declarations in four languages",()=>{
  const sample='{"user_id":123,"roles":[{"active":true}]}';
  for(const [i,expected] of ["java.util.List<RolesItem>", "RolesItem[]","[]RolesItem","Vec<RolesItem>"].entries()){
    expect(model(sample,targets[i],"Root")).toContain(expected);
  }
  expect(model(sample,"Java","Root")).toContain('JsonProperty("user_id")');
});
test("SQL respects literals, comments, subexpressions",()=>{
  const sql=formatSql("SELECT 'from,where', count(a,b) FROM t -- WHERE x\nWHERE a=1");
  expect(sql).toContain("'from,where',\n  count(a,b)\nFROM");
  expect(sql).toContain("-- WHERE x\nWHERE");
});
test("line edits, emoji and differences",()=>{
  expect(edit("HTTPServerID","snake","","")).toBe("http_server_id");
  expect(edit(edit("🦀","unicode","",""),"unUnicode","","")).toBe("🦀");
  expect(lineDiff("x\ny","x\nz")).toBe("  x\n- y\n+ z");
});
test("CIDR, large integers, size and zone conversions",()=>{
  expect(cidr("255.255.255.255/0").total).toBe(4294967296);
  expect(cidr("10.0.0.90/24").last).toBe("10.0.0.255");
  expect(()=>cidr("300.1.1.1/24")).toThrow();
  expect(radix("ffffffffffffffff","16")).toContain("18446744073709551615");
  expect(size("1","MiB")).toContain("1048576 B");
  expect(dateCalc("2026-01-01T00:00:00Z","hours","-1","en")).toContain("2025-12-31T23");
  expect(lookup("HTTP","404")).toContain("Not Found");
});
test("malformed certificate and label parity",async()=>{
  await expect(certificate("-----BEGIN CERTIFICATE-----MIIB-----END CERTIFICATE-----")).rejects.toThrow();
  for(const key of ["tool","groups","extra"] as const){
    expect(Object.keys(zh.zdx.label.devtools[key])).toEqual(Object.keys(en.zdx.label.devtools[key]));
  }
});
