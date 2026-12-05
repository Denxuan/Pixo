import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { macosCaskFilename } from "./release-assets.mjs";

const [version, repository, armArchive, intelArchive] = process.argv.slice(2);
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version ?? "") || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository ?? "") || !armArchive || !intelArchive) {
  throw new Error("Usage: node generate-cask.mjs <version> <owner/repository> <arm64-dmg> <x64-dmg>");
}
const sha = (archive) => createHash("sha256").update(readFileSync(archive)).digest("hex");
const cask = `cask "pixo" do
  version "${version}"

  on_arm do
    sha256 "${sha(armArchive)}"
    url "https://github.com/${repository}/releases/download/v#{version}/${macosCaskFilename("arm64")}"
  end
  on_intel do
    sha256 "${sha(intelArchive)}"
    url "https://github.com/${repository}/releases/download/v#{version}/${macosCaskFilename("x64")}"
  end

  name "Pixo"
  desc "Desktop clipboard and productivity toolbox"
  homepage "https://github.com/${repository}"

  app "pixo.app"
end
`;
mkdirSync("Casks", { recursive: true });
writeFileSync("Casks/pixo.rb", cask);
