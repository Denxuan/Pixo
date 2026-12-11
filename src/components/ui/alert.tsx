import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

const toneClass = {
  info: "border-border bg-card text-foreground",
  success: "border-border bg-card text-foreground",
  warning: "border-border bg-card text-foreground",
  error: "border-destructive bg-card text-foreground",
} as const;

export function Alert({
  tone = "info",
  children,
  action,
  className,
}: {
  tone?: keyof typeof toneClass;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div role="alert" className={cn("flex items-start justify-between gap-3 rounded-md border px-3 py-2 text-sm", toneClass[tone], className)}>
      <div className="min-w-0">{children}</div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
