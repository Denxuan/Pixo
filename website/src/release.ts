export const REPO = "Denxuan/Pixo";
export const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;
export const LATEST_API = `https://api.github.com/repos/${REPO}/releases/latest`;

export type AssetKind =
  | "macos-arm64"
  | "macos-x64"
  | "windows-x64"
  | "windows-arm64"
  | "linux-amd64-appimage"
  | "linux-amd64-deb"
  | "linux-arm64-appimage"
  | "linux-arm64-deb";

export type ReleaseAsset = {
  name: string;
  browser_download_url: string;
};

const PATTERNS: Record<AssetKind, RegExp> = {
  "macos-arm64": /^pixo-macos-arm64-.+\.dmg$/,
  "macos-x64": /^pixo-macos-x64-.+\.dmg$/,
  "windows-x64": /^pixo-windows-x64-.+\.exe$/,
  "windows-arm64": /^pixo-windows-arm64-.+\.exe$/,
  "linux-amd64-appimage": /^pixo-linux-amd64-.+\.AppImage$/,
  "linux-amd64-deb": /^pixo-linux-amd64-.+\.deb$/,
  "linux-arm64-appimage": /^pixo-linux-arm64-.+\.AppImage$/,
  "linux-arm64-deb": /^pixo-linux-arm64-.+\.deb$/,
};

export function findAsset(assets: ReleaseAsset[], kind: AssetKind): ReleaseAsset | undefined {
  return assets.find((asset) => PATTERNS[kind].test(asset.name));
}

export function detectKind(userAgent: string, platform: string, architecture = ""): AssetKind {
  const arm = /arm|aarch64/i.test(`${architecture} ${userAgent}`);
  const mac = /Mac/i.test(platform) || /Mac OS X|Macintosh/i.test(userAgent);
  const windows = /Win/i.test(platform) || /Windows/i.test(userAgent);
  if (mac) return /x86|x64|amd64/i.test(architecture) ? "macos-x64" : "macos-arm64";
  if (windows) return arm ? "windows-arm64" : "windows-x64";
  return arm ? "linux-arm64-appimage" : "linux-amd64-appimage";
}

export function versionFromTag(tag: string): string {
  return tag.replace(/^v/, "");
}
