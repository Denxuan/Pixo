import { expect, test } from "vitest";

import { blankHttp, moveId, normalizeDocument, siblingFolderIds, siblingRequestIds } from "@plugins/api/ui/model";
import type { FolderNode, RequestNode } from "@plugins/api/ui/types";

const settings = { timeoutSeconds: 30, followRedirects: true };

test("moveId swaps a sibling and refuses the ends", () => {
  expect(moveId([1, 2, 3], 2, -1)).toEqual([2, 1, 3]);
  expect(moveId([1, 2, 3], 1, -1)).toBeNull();
  expect(moveId([1, 2, 3], 9, 1)).toBeNull();
});

test("sibling ids stay inside one parent and follow sort", () => {
  const folders: FolderNode[] = [
    { id: 2, parentId: null, name: "b", sort: 1 },
    { id: 1, parentId: null, name: "a", sort: 0 },
    { id: 3, parentId: 1, name: "c", sort: 0 },
  ];
  const requests: RequestNode[] = [
    { id: 8, folderId: 1, name: "later", protocol: "http", method: "POST", sort: 2 },
    { id: 7, folderId: 1, name: "first", protocol: "http", method: "GET", sort: 0 },
    { id: 9, folderId: null, name: "root", protocol: "grpc", method: "Once", sort: 0 },
  ];
  expect(siblingFolderIds(folders, null)).toEqual([1, 2]);
  expect(siblingRequestIds(requests, 1)).toEqual([7, 8]);
});

test("normalizeDocument fills defaults and keeps a saved http request", () => {
  const document = normalizeDocument({
    protocol: "http",
    http: { method: "POST", url: "{{base}}/users", body: { kind: "json", text: "{}" }, auth: { kind: "bearer" } },
  }, settings);
  expect(document?.protocol).toBe("http");
  expect(document?.http?.method).toBe("POST");
  expect(document?.http?.timeoutSeconds).toBe(30);
  expect(document?.http?.auth).toEqual({ kind: "bearer" });
  expect(document?.http?.body).toEqual({ kind: "json", text: "{}" });
  expect(blankHttp(settings).method).toBe("GET");
  expect(normalizeDocument({ protocol: "mqtt" }, settings)).toBeNull();
  expect(normalizeDocument({ protocol: "sse", http: { url: "https://example.com/events" } }, settings)?.protocol).toBe("sse");
  expect(normalizeDocument({ protocol: "websocket", http: { url: "wss://example.com/ws" } }, settings)?.http?.url).toBe("wss://example.com/ws");
  expect(normalizeDocument({ protocol: "socketio", http: { url: "http://localhost:3000" } }, settings)?.protocol).toBe("socketio");
});
