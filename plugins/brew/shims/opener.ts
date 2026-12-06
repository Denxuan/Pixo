import { externals } from "./externals";

export function openUrl(url: string) {
  return externals().openUrl(url);
}
