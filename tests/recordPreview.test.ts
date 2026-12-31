import { expect, test, vi } from "vitest";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { screenshotRecordPreview } from "@/api/screenshot";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: vi.fn(() => "pixorecord://localhost/42"),
  invoke: vi.fn(),
}));

test("MP4 preview requests a session URL without copying the file through IPC", async () => {
  expect(await screenshotRecordPreview(42, "mp4")).toBe("pixorecord://localhost/42");
  expect(convertFileSrc).toHaveBeenCalledWith("42", "pixorecord");
  expect(invoke).not.toHaveBeenCalled();
});
