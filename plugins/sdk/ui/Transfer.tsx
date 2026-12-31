import type { Caller } from "@plugins/sdk/ui/model";
import { amount } from "@plugins/sdk/ui/workflows";
type Stats = { percent: number | null; bytes: number; speed: number; cancelled: boolean };
export default function Transfer({ call }: { call: Caller }) {
  const { t, i18n } = useTranslation();
  const [stats, set] = useState<Stats | null>(null);
  const [error, fail] = useState(false);
  useEffect(() => {
    let live = true;
    let timer: number;
    const poll = async () => {
      try {
        const data = await call<Stats | null>("sdk.progress");
        if (live) set(data);
      } catch {
        if (live) fail(true);
      }
      if (live) timer = window.setTimeout(poll, 500);
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [call]);
  if (error) return <Alert type="warning" title={t("zdx.text.sdk.monitorError")} />;
  if (!stats) return null;
  return (
    <Flex vertical gap={6}>
      <Flex wrap align="center" gap={12}>
        <strong>{amount(stats.bytes, i18n.language)}</strong>
        <Typography.Text type="secondary">
          {t("zdx.text.sdk.speed", { rate: amount(stats.speed, i18n.language) })}
        </Typography.Text>
        {stats.percent !== null && (
          <span>{new Intl.NumberFormat(i18n.language, { style: "percent" }).format(stats.percent / 100)}</span>
        )}
        {stats.percent !== 100 && (
          <Button
            className="ml-auto"
            size="small"
            danger
            disabled={stats.cancelled}
            onClick={() =>
              void call<Stats | null>("sdk.cancel")
                .then(set)
                .catch(() => fail(true))
            }
          >
            {t(stats.cancelled ? "zdx.label.sdk.cancelling" : "zdx.label.sdk.cancelDownload")}
          </Button>
        )}
      </Flex>
      <progress
        className="w-full"
        value={stats.percent ?? undefined}
        max={100}
        aria-label={t("zdx.label.sdk.download")}
      />
    </Flex>
  );
}
