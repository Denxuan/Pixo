import { expect, test } from "vitest";

import { hmacDigest } from "@plugins/devtools/ui/hmac";

const message = "The quick brown fox jumps over the lazy dog";

test("HMAC matches known SHA vectors", async () => {
  await expect(hmacDigest("SHA-1", "key", message)).resolves.toEqual({
    hex: "de7c9b85b8b78aa6bc8a7a36f70a90701c9db4d9",
    base64: "3nybhbi3iqa8ino29wqQcBydtNk=",
  });
  await expect(hmacDigest("SHA-256", "key", message)).resolves.toEqual({
    hex: "f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8",
    base64: "97yD9DBThCSxMpjmqm+xQ+9NWaFJRhdZl0edvC0aPNg=",
  });
  await expect(hmacDigest("SHA-384", "key", message)).resolves.toMatchObject({
    hex: "d7f4727e2c0b39ae0f1e40cc96f60242d5b7801841cea6fc592c5d3e1ae50700582a96cf35e1e554995fe4e03381c237",
  });
  await expect(hmacDigest("SHA-512", "key", message)).resolves.toMatchObject({
    hex: "b42af09057bac1e2d41708e48a902e09b5ff7f12ab428a4fe86653c73dd248fb82f948a549f7b791a5b41915ee4d1ec3935357e4e2317250d0372afa2ebeeb3a",
  });
});

test("an empty message still produces a digest", async () => {
  await expect(hmacDigest("SHA-256", "key", "")).resolves.toEqual({
    hex: "5d5d139563c95b5967b9bd9a8c9b233a9dedb45072794cd232dc1b74832607d0",
    base64: "XV0TlWPJW1lnub2ajJsjOp3ttFByeUzSMtwbdIMmB9A=",
  });
});
