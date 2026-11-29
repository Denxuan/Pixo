export type LauncherUse = "copy" | "paste" | "open";

export function clipboardUse(pasteAutomatically: boolean): "copy" | "paste" {
  return pasteAutomatically ? "paste" : "copy";
}

export function imageCanPin(kind: string): boolean {
  return kind === "image";
}

export function launcherDetailKey(use: LauncherUse, pin: boolean): string {
  if (pin && use === "paste") return "zdx.text.launcher.pastePin";
  if (pin && use === "copy") return "zdx.text.launcher.copyPin";
  if (use === "paste") return "zdx.text.launcher.paste";
  if (use === "open") return "zdx.text.launcher.open";
  return "zdx.text.launcher.copy";
}
