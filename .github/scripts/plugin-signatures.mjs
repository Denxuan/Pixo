import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

export function signDownloads(catalog, selected, pem, pinned) {
  if (!pem && !pinned) return;
  if (!pem || !/^[a-f0-9]{64}$/.test(pinned)) throw new Error("Missing plugin signing configuration");
  const privateKey = createPrivateKey(pem);
  const publicKey = createPublicKey(privateKey);
  if (publicKey.asymmetricKeyType !== "ed25519" ||
      Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("hex") !== pinned) {
    throw new Error("Plugin signing key does not match the pinned Ed25519 public key");
  }
  for (const plugin of catalog.plugins) {
    for (const [target, file] of Object.entries(plugin.downloads)) {
      const message = Buffer.from(JSON.stringify(["pixo/plugin/v1", plugin.name, plugin.version, target, file.sha256]));
      // Never sign digests copied from a previous release without a local build.
      if (selected === "all" || selected === plugin.name) {
        file.signature = sign(null, message, privateKey).toString("hex");
      } else if (!/^[a-f0-9]{128}$/.test(file.signature ?? "") ||
          !verify(null, message, publicKey, Buffer.from(file.signature, "hex"))) {
        throw new Error("Unverified retained plugin. Rebuild all plugins for the first signed release.");
      }
    }
  }
}
