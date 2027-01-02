import { expect, test } from "vitest";
import { compareBodies, historyRequest } from "@plugins/api/ui/history";
import { blankHttp, normalizeDocument } from "@plugins/api/ui/model";
import { completion, extractValues, inheritedAuth, resolveDraft, variableNames } from "@plugins/api/ui/workflow";
import type { Collection, Draft, Extraction } from "@plugins/api/ui/types";

const defaults = {timeoutSeconds:30,followRedirects:true};
const collection: Collection = {
  id:1, name:"local", sort:0, variables:[], requests:[],
  folders:[{id:3,name:"users",sort:0,parentId:2},{id:2,name:"api",sort:0,parentId:null}],
  scopeAuth:{0:{auth:{kind:"bearer"},variable:"token"},2:{auth:{kind:"disabled"},variable:""}},
};

test("closest folder can opt out, explicit requests win and resolution leaves drafts unchanged",()=>{
  const draft: Draft = {id:null,collectionId:1,folderId:null,name:"",authSecret:"",document:{
    protocol:"http",http:{...blankHttp(defaults),auth:{kind:"inherit"}},
  }};
  expect(inheritedAuth(collection,3)?.auth.kind).toBe("disabled");
  expect(resolveDraft(draft,[collection]).authSecret).toBe("{{token}}");
  expect(draft.document.http?.auth.kind).toBe("inherit");
  expect(resolveDraft({...draft,folderId:3},[collection]).document.http?.auth.kind).toBe("disabled");
  expect(resolveDraft({...draft,document:{protocol:"http",http:blankHttp(defaults)}},[collection]).authSecret).toBe("");
});

test("extraction reads only explicit paths and valid scalar values",()=>{
  const rule: Extraction = {path:"$.data[0].access_token",name:"token",scope:"environment"};
  expect(extractValues('{"data":[{"access_token":"abc"}]}',[rule])[0].value).toBe("abc");
  expect(()=>extractValues('{"data":[]}',[rule])).toThrow();
  expect(()=>extractValues('{}',[{...rule,path:"$.__proto__"}])).toThrow();
  expect(()=>extractValues('{"token":"bad\\nvalue"}',[{...rule,path:"$.token"}])).toThrow();
  const doc = normalizeDocument({protocol:"http",http:{extractions:[rule]}},defaults);
  expect(doc?.http?.extractions).toEqual([rule]);
});

test("completion filters the active expression and consumes closing braces",()=>{
  const names = variableNames([{name:"token"}],[{name:"token"},{name:"url"}]);
  expect(completion("Bearer {{to}}",11,names)).toEqual({start:7,end:13,options:["token"]});
  expect(completion("{{",2,names)?.options).toEqual(["token","url"]);
  expect(completion("{id}",3,names)).toBeNull();
});

test("history opens a safe copy without duplicate query parameters and compares JSON by structure",()=>{
  const request = {protocol:"http",http:{url:"https://example.org/?id=1",query:[{name:"id",value:"1"}],auth:{kind:"bearer"}}};
  const restored=historyRequest({id:1,title:"sample",at:1,protocol:"http",request,summary:{},error:null});
  expect(restored?.http?.query).toEqual([]);
  expect(restored?.http?.auth.kind).toBe("disabled");
  expect(compareBodies('{"a":2,"b":1}','{"b":1,"a":2}')).toEqual([]);
  expect(compareBodies('{"a":[1]}','{"a":[2]}')).toEqual([{path:"/a/0",before:"1",after:"2"}]);
});
