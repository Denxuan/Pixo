import { describe, expect, it } from "vitest";

import { clipboardUse, imageCanPin, launcherDetailKey } from "../src/utils/launcherAction";

describe("launcher actions", () => {
  it("pastes a clipboard item when automatic paste is on", () => {
    expect(clipboardUse(true)).toBe("paste");
    expect(launcherDetailKey("paste", false)).toBe("zdx.text.launcher.paste");
  });

  it("copies a clipboard item when automatic paste is off", () => {
    expect(clipboardUse(false)).toBe("copy");
    expect(launcherDetailKey("copy", false)).toBe("zdx.text.launcher.copy");
  });

  it("keeps copy as the image action and offers pin beside it", () => {
    expect(imageCanPin("image")).toBe(true);
    expect(imageCanPin("text")).toBe(false);
    expect(imageCanPin("files")).toBe(false);
    expect(imageCanPin("video")).toBe(false);
    expect(launcherDetailKey("copy", true)).toBe("zdx.text.launcher.copyPin");
    expect(launcherDetailKey("paste", true)).toBe("zdx.text.launcher.pastePin");
    expect(launcherDetailKey("open", false)).toBe("zdx.text.launcher.open");
  });
});
