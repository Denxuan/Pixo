import { externals } from "./externals";

export function openUrl(url: string) {
  return externals().openUrl(url);
}

export function revealItemInDir(path: string) {
  return externals().revealItemInDir(path);
}
