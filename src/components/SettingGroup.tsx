export function SettingGroup({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      {title ? <h2 className="px-1 text-xs font-medium text-muted-foreground">{title}</h2> : null}
      <div className="overflow-hidden rounded-lg border border-border bg-card">{children}</div>
    </section>
  );
}

export function SettingRow({
  label,
  description,
  stacked = false,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  stacked?: boolean;
  children?: ReactNode;
}) {
  const text = (
    <div className={stacked ? "min-w-0" : "min-w-0 flex-[1_1_220px]"}>
      <div className="text-sm text-foreground">{label}</div>
      {description ? <div className="mt-0.5 text-xs leading-5 text-muted-foreground">{description}</div> : null}
    </div>
  );
  return (
    <div className="border-t border-border px-4 py-3 first:border-t-0">
      {stacked ? (
        <div className="flex flex-col gap-3">
          {text}
          {children}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          {text}
          {children ? <div className="flex max-w-full shrink-0 items-center justify-end">{children}</div> : null}
        </div>
      )}
    </div>
  );
}
