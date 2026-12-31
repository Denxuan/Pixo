import { ClipboardRequestError, clipboardReveal, clipboardSetLabel } from "@/api/clipboard";
import { ScreenshotRequestError, screenshotEditClipboard, screenshotPinClipboard } from "@/api/screenshot";
import { clipboardErrorText } from "@/utils/clipboardMessage";
import { screenshotErrorText } from "@/utils/screenshotMessage";

type NoticeTone = "success" | "warning";

export function useClipItemActions(
  report: (tone: NoticeTone, text: string) => void,
  reload: () => Promise<void>,
) {
  const { t } = useTranslation();
  const [stickingId, setStickingId] = useState<number | null>(null);
  const [revealingId, setRevealingId] = useState<number | null>(null);

  async function stick(id: number) {
    if (stickingId !== null) return;
    setStickingId(id);
    try {
      await screenshotPinClipboard(id);
      report("success", t("zdx.text.clipboard.stuck"));
    } catch (error) {
      report("warning", error instanceof ScreenshotRequestError ? screenshotErrorText(t, error) : t("zdx.text.screenshot.error.unknown"));
    } finally {
      setStickingId(null);
    }
  }

  async function reveal(id: number) {
    if (revealingId !== null) return;
    setRevealingId(id);
    try {
      const result = await clipboardReveal(id);
      if (result.missing.length > 0) {
        report("warning", t("zdx.text.clipboard.revealMissing", { count: result.missing.length }));
      }
    } catch (error) {
      report("warning", error instanceof ClipboardRequestError ? clipboardErrorText(t, error) : t("zdx.text.clipboard.error.unknown"));
    } finally {
      setRevealingId(null);
    }
  }

  async function saveLabel(id: number, pinned: boolean, current: string | null | undefined, draft: string) {
    if (!pinned) return;
    const next = draft.trim();
    if (next === (current ?? "")) return;
    try {
      await clipboardSetLabel(id, next);
      await reload();
    } catch (error) {
      if (error instanceof ClipboardRequestError) report("warning", clipboardErrorText(t, error));
    }
  }

  async function editImage(id: number) {
    try {
      await screenshotEditClipboard(id);
      return true;
    } catch (error) {
      report("warning", error instanceof ScreenshotRequestError ? screenshotErrorText(t, error) : t("zdx.text.screenshot.error.unknown"));
      return false;
    }
  }

  return { editImage, stickingId, revealingId, stick, reveal, saveLabel };
}
