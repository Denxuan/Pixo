export default function Kbd({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <kbd aria-label={label} className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-md border border-border bg-muted px-1.5 font-sans text-[11px] font-medium leading-none text-muted-foreground">
      {children}
    </kbd>
  );
}
