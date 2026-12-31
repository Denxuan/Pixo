import { clipboardQueue, dismissClipboardPanel, ClipboardRequestError } from "@/api/clipboard";
import type { ClipSummary } from "@/types/clipboard";
import { clipboardErrorText } from "@/utils/clipboardMessage";
import { moveQueueItem } from "@/utils/clipboardQueue";

export default function PasteQueue({
  items,
  panel,
  close,
}: {
  items: ClipSummary[];
  panel?: boolean;
  close: () => void;
}) {
  const { t } = useTranslation();
  const [ids, setIds] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const texts = items.filter((item) => item.kind === "text");
  const byId = new Map(texts.map((item) => [item.id, item]));
  const selected = ids.flatMap((id) => byId.get(id) ?? []);
  const ordered = [...selected, ...texts.filter((item) => !ids.includes(item.id))];
  const disabled = ids.length < 2 || busy || selected.length !== ids.length;
  useEffect(() => {
    if (ids.some((id) => !items.some((item) => item.id === id))) {
      setIds(ids.filter((id) => items.some((item) => item.id === id)));
    }
  }, [items, ids]);

  async function startQueue() {
    if (disabled) return;
    setBusy(true);
    setError("");
    try {
      await clipboardQueue(ids);
      if (panel) await dismissClipboardPanel();
      close();
    } catch (caught) {
      setError(
        caught instanceof ClipboardRequestError ? clipboardErrorText(t, caught) : t("zdx.text.clipboard.error.unknown"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      centered
      title={t("zdx.label.clipboard.pasteQueue")}
      onCancel={() => !busy && close()}
      footer={
        <Flex wrap justify="end" gap={8}>
          <Button disabled={busy} onClick={() => close()}>
            {t("zdx.label.clipboard.cancel")}
          </Button>
          <Button type="primary" disabled={disabled} onClick={() => void startQueue()}>
            {t("zdx.label.clipboard.queue")}
          </Button>
        </Flex>
      }
    >
      <Flex vertical gap={10}>
        <Typography.Text type="secondary">{t("zdx.text.clipboard.queueHint")}</Typography.Text>
        <Typography.Text type="secondary">{t("zdx.text.clipboard.queueCount", { total: ids.length })}</Typography.Text>
        <div className="max-h-[36vh] overflow-auto">
          {ordered.map((item) => {
            const order = ids.indexOf(item.id);
            return (
              <div className="flex items-center gap-2 py-1" key={item.id}>
                <Checkbox
                  disabled={busy || (order < 0 && ids.length >= 100)}
                  checked={order >= 0}
                  className="min-w-0 flex-1"
                  onChange={(event) =>
                    setIds(event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))
                  }
                >
                  <span className="line-clamp-2 break-all">{item.preview}</span>
                </Checkbox>
                {order >= 0 && (
                  <>
                    <span className="tabular-nums">{order + 1}</span>
                    {([-1, 1] as const).map((step) => (
                      <Button
                        key={step}
                        size="small"
                        type="text"
                        icon={<ArrowUpOutlined rotate={step === 1 ? 180 : 0} />}
                        disabled={busy || order + step < 0 || order + step >= ids.length}
                        aria-label={t(step < 0 ? "zdx.label.clipboard.earlier" : "zdx.label.clipboard.later")}
                        onClick={() => setIds(moveQueueItem(ids, order, step))}
                      />
                    ))}
                  </>
                )}
              </div>
            );
          })}
        </div>
        {error && <Alert type="warning" message={error} />}
      </Flex>
    </Modal>
  );
}
