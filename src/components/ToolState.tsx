import { Spinner } from "@/components/ui/spinner";

export function StatusDot({ tone, label }: { tone: "ok" | "warn" | "off" | "busy"; label: string }) {
  const dot = tone === "ok"
    ? "inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-green-500"
    : tone === "warn"
      ? "inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
      : tone === "busy"
        ? "inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-foreground"
        : "inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-300 dark:bg-zinc-600";

  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden="true" className={dot} />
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
      <div className="flex max-w-lg flex-wrap items-center gap-3 text-sm text-foreground">
        {loading && <Spinner />}
        <span>{description}</span>
        {action}
      </div>
    </div>
  );
}
