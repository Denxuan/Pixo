import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { signDownloads } from "./plugin-signatures.mjs";

test("signed releases authenticate the artifact and never bless unverified retained entries", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ format: "pem", type: "pkcs8" });
  const pin = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("hex");
  const file = { sha256: "a".repeat(64) };
  const catalog = { plugins: [{ name: "demo", version: "1.0.0", downloads: { "macos-arm64": file } }] };
  assert.throws(() => signDownloads(catalog, "other", pem, pin));
  assert.throws(() => signDownloads(catalog, "all", pem, "0".repeat(64)));
  assert.throws(() => signDownloads(catalog, "all", undefined, pin));
  signDownloads(catalog, "all", pem, pin);
  assert.ok(verify(null, Buffer.from(JSON.stringify(["pixo/plugin/v1","demo","1.0.0","macos-arm64",file.sha256])),publicKey,Buffer.from(file.signature,"hex")));
  signDownloads(catalog, "other", pem, pin);
  file.sha256 = "b".repeat(64);
  assert.throws(() => signDownloads(catalog, "other", pem, pin));
});
