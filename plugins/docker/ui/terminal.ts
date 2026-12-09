export function terminalBytes(message: unknown): Uint8Array | null {
  if (message instanceof ArrayBuffer) return new Uint8Array(message);
  if (ArrayBuffer.isView(message)) {
    return new Uint8Array(message.buffer, message.byteOffset, message.byteLength);
  }
  if (Array.isArray(message) && message.every((item) => typeof item === "number")) {
    return Uint8Array.from(message);
  }
  return null;
}

export const TERMINAL_FONT = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

export function terminalTheme(dark: boolean) {
  if (dark) {
    return {
      background: "#1c1c1c",
      foreground: "#e8e8e8",
      cursor: "#e8e8e8",
      selectionBackground: "#3a3a3a",
    };
  }
  return {
    background: "#ffffff",
    foreground: "#1f1f1f",
    cursor: "#1f1f1f",
    selectionBackground: "#d6e4ff",
  };
}
