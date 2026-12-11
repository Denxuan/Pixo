export function StatusDot({ tone, label }: { tone: "ok" | "warn" | "off" | "busy"; label: string }) {
  const { token } = antdTheme.useToken();
  const color = tone === "ok"
    ? token.colorSuccess
    : tone === "warn"
      ? token.colorWarning
      : tone === "busy"
        ? token.colorPrimary
        : token.colorTextQuaternary;

  return (
    <span className="inline-flex items-center gap-1.5" style={{ color: token.colorTextSecondary, fontSize: token.fontSizeSM }}>
      <span aria-hidden="true" className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color }} />
      <span>{label}</span>
    </span>
  );
}

export default function ToolState({
  description,
  action,
  loading = false,
}: {
  description: string;
  action?: ReactNode;
  loading?: boolean;
}) {
  return (
    <div className="flex min-h-40 flex-1 items-center justify-center px-6 py-16" role={loading ? "status" : undefined}>
      <div className="flex max-w-lg flex-wrap items-center gap-3">
        {loading && <Spin />}
        <Typography.Text>{description}</Typography.Text>
        {action}
      </div>
    </div>
  );
}
