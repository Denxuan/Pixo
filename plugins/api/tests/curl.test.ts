import { expect, test } from "vitest";

import { parseCurl, toCurl } from "@plugins/api/ui/curl";
import { blankHttp, normalizeDocument } from "@plugins/api/ui/model";

const settings = { timeoutSeconds: 30, followRedirects: true };

test("parseCurl reads method, query, json body, and headers", () => {
  const parsed = parseCurl(`curl -X POST 'https://api.example.com/users?verbose=1' -H 'Content-Type: application/json' -H 'Accept: application/json' --data '{"name":"ada"}'`);
  expect(parsed?.method).toBe("POST");
  expect(parsed?.url).toBe("https://api.example.com/users");
  expect(parsed?.query).toEqual([expect.objectContaining({ name: "verbose", value: "1" })]);
  expect(parsed?.headers.map((header) => header.name)).toEqual(["Content-Type", "Accept"]);
  expect(parsed?.body).toEqual({ kind: "json", text: '{"name":"ada"}' });
});

test("parseCurl turns user info into basic auth and defaults to POST when data is present", () => {
  const parsed = parseCurl("curl https://example.com/login -u ada:secret -d name=ada");
  expect(parsed?.method).toBe("POST");
  expect(parsed?.auth).toEqual({ kind: "basic", username: "ada" });
  expect(parsed?.authSecret).toBe("secret");
  expect(parsed?.body).toEqual({ kind: "text", contentType: "text/plain", text: "name=ada" });
});

test("toCurl keeps method, query, json, and bearer auth", () => {
  const request = blankHttp(settings);
  request.method = "POST";
  request.url = "https://api.example.com/users/:id";
  request.path = [{ ...request.query[0], enabled: true, name: "id", value: "ada" }];
  request.query = [{ ...request.path[0], name: "verbose", value: "1" }];
  request.headers = [{ ...request.query[0], name: "Accept", value: "application/json" }];
  request.body = { kind: "json", text: '{"name":"ada"}' };
  request.auth = { kind: "bearer" };
  request.followRedirects = false;
  const curl = toCurl(request, "token");
  expect(curl).toBe([
    "curl -X POST 'https://api.example.com/users/ada?verbose=1'",
    "-H 'Accept: application/json'",
    "-H 'Authorization: Bearer token'",
    "-H 'Content-Type: application/json'",
    "--data '{\"name\":\"ada\"}'",
  ].join(" \\\n  "));
});

test("toCurl joins a base url, quotes secrets, and marks an event stream", () => {
  const request = blankHttp(settings);
  request.url = "/events";
  request.auth = { kind: "basic", username: "ada" };
  request.insecureTls = true;
  const curl = toCurl(request, "sec'ret", "https://api.example.com/v1", true);
  expect(curl).toContain("curl -X GET 'https://api.example.com/v1/events'");
  expect(curl).toContain("-L");
  expect(curl).toContain("-k");
  expect(curl).toContain("-H 'Accept: text/event-stream'");
  expect(curl).toContain("-u 'ada:sec'\\''ret'");
  expect(toCurl(blankHttp(settings), "")).toBeNull();
});

test("normalizeDocument keeps api status, description, and parameter notes", () => {
  const document = normalizeDocument({
    protocol: "http",
    http: {
      method: "GET",
      url: "/users",
      status: "done",
      description: "List users",
      query: [{ name: "q", value: "ada", description: "keyword", required: true, type: "string" }],
      example: { status: 200, contentType: "application/json", body: "{}" },
    },
  }, settings);
  expect(document?.http?.status).toBe("done");
  expect(document?.http?.description).toBe("List users");
  expect(document?.http?.query[0]).toMatchObject({ description: "keyword", required: true, type: "string" });
  expect(document?.http?.example).toEqual({ status: 200, contentType: "application/json", body: "{}" });
});
