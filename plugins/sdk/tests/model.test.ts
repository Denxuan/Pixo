import { expect, test } from "vitest";
import { codes, projectRows } from "../ui/model";
import zh from "../ui/lang/zh-CN.json";
import en from "../ui/lang/en.json";

test("project compares exact releases per tool without returning environment variables",()=>{
 const result = projectRows({found:true,versions:{java:"21",go:"1.27",nodejs:"24.1.0"}},[
  {tool:"java",version:"21.0.1",current:true},
  {tool:"go",version:"1.27",current:false},
  {tool:"nodejs",version:"24.1.0",current:true},
 ]);
 expect(result.map(item=>item.state)).toEqual(["notExact","default","installed"]);
});
test("SDK errors never present the underlying exception",()=>{
 expect(codes('{"code":"expired","detail":"private"}')).toBe("expired");
 expect(codes(new Error("private"))).toBe("failed");
 expect(codes({code:"not a localized message"})).toBe("failed");
});
test("SDK language packs provide the same keys and arguments",()=>{
 function fields(value:unknown):unknown{
   if(typeof value==="string")return value.match(/{{[^}]+}}/g)??[];
   return Object.fromEntries(Object.entries(value as Record<string,unknown>).map(([key,entry])=>[key,fields(entry)]));
 }
 expect(fields(zh)).toEqual(fields(en));
});
