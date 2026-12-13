import { expect, test } from "vitest";

import { draftMethod, requestMark } from "@plugins/api/ui/method";
import { blankHttp } from "@plugins/api/ui/model";
import type { Draft } from "@plugins/api/ui/types";

const settings = { timeoutSeconds: 30, followRedirects: true };

test("request marks show the http method and a grpc method name", () => {
  expect(requestMark("http", "post", undefined)).toEqual({ text: "POST", colored: true });
  expect(requestMark("http", "", "delete")).toEqual({ text: "DELETE", colored: true });
  expect(requestMark("http", undefined, undefined)).toEqual({ text: "GET", colored: true });
  expect(requestMark("grpc", "Once", undefined)).toEqual({ text: "Once", colored: false });
  expect(requestMark("grpc", "Once", "Echo")).toEqual({ text: "Echo", colored: false });
  expect(requestMark("grpc", "", undefined)).toEqual({ text: "", colored: false });
  expect(requestMark("sse", "GET", undefined)).toEqual({ text: "SSE", colored: true });
  expect(requestMark("websocket", "GET", "WS")).toEqual({ text: "WS", colored: true });
  expect(requestMark("socketio", "GET", "IO")).toEqual({ text: "IO", colored: true });
});

test("draft method follows the open request", () => {
  const draft: Draft = {
    id: 1,
    name: "users",
    collectionId: 1,
    folderId: null,
    authSecret: "",
    document: { protocol: "http", http: { ...blankHttp(settings), method: "put" } },
  };
  expect(draftMethod(draft)).toBe("PUT");
  expect(draftMethod({ ...draft, document: { protocol: "sse", http: draft.document.http } })).toBe("SSE");
  expect(draftMethod({ ...draft, document: { protocol: "websocket", http: draft.document.http } })).toBe("WS");
  expect(draftMethod({ ...draft, document: { protocol: "socketio", http: draft.document.http } })).toBe("IO");
});
