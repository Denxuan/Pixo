import { test, expect } from "vitest";
import { parseSpec } from "@plugins/api/ui/spec";

const defaults = {timeoutSeconds:20,followRedirects:true};

test("OpenAPI YAML resolves local references, recursive schemas, servers and examples",()=>{
  const result = parseSpec(`openapi: 3.1.0
info: {title: Shop}
servers: [{url: /api}]
paths:
  /users/{id}:
    parameters:
      - {name: id, in: path, required: true, schema: {type: integer}}
    post:
      tags: [Users]
      summary: Edit
      requestBody:
        content:
          application/json:
            schema: {$ref: '#/components/schemas/User'}
      responses:
        '200':
          content:
            application/json:
              example: {ok: true}
components:
  schemas:
    User:
      properties:
        name: {type: string, example: Ada}
        next: {$ref: '#/components/schemas/User'}
`,"https://api.example.org/docs",defaults);
  expect(result.name).toBe("Shop");
  const item = result.items[0];
  expect(item.folder).toBe("Users");
  const http = item.document.http!;
  expect(http.url).toBe("https://api.example.org/api/users/{id}");
  expect(http.path[0].required).toBe(true);
  expect(http.body).toEqual({kind:"json",text:JSON.stringify({name:"Ada",next:null},null,2)});
  expect(http.example?.status).toBe(200);
});

test("Swagger JSON accepts header and query parameters, rejects external references",()=>{
  const spec={swagger:"2.0",host:"localhost:8080",basePath:"/api",schemes:["http"],paths:{"/users":{get:{parameters:[
    {name:"page",in:"query",default:1},{name:"X-Test",in:"header",type:"string"},
  ]}}}};
  const http=parseSpec(JSON.stringify(spec),"",defaults).items[0].document.http!;
  expect(http.url).toBe("http://localhost:8080/api/users");
  expect(http.query[0].value).toBe("1");
  expect(http.headers[0].name).toBe("X-Test");
  expect(()=>parseSpec('{"openapi":"3.0.0","paths":{"/x":{"$ref":"https://example.org"}}}',"",defaults)).toThrow();
  expect(()=>parseSpec("paths: {}","",defaults)).toThrow();
});
