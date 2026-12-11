export default function Page({
  title,
  description,
  extra,
  fill = false,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  extra?: ReactNode;
  fill?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-border px-6 py-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold tracking-tight text-foreground">{title}</h1>
          {description ? <p className="mt-1 text-sm text-muted-foreground">{description}</p> : null}
        </div>
        {extra ? <div className="flex shrink-0 flex-wrap items-center gap-2">{extra}</div> : null}
      </header>
      <div className={fill ? "flex min-h-0 flex-1 flex-col overflow-hidden px-6 py-4" : "min-h-0 flex-1 overflow-auto px-6 py-6"}>
        <div className={fill ? "flex min-h-0 w-full flex-1 flex-col gap-4" : "mx-auto flex w-full max-w-3xl flex-col gap-6"}>
          {children}
        </div>
      </div>
    </div>
  );
}
