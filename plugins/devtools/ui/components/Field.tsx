export default function Field({ label, children }: { label: string; children: ReactNode }) {
  const { token } = antdTheme.useToken();
  return (
    <label className="flex min-w-0 flex-col gap-1.5">
      <span style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{label}</span>
      {children}
    </label>
  );
}
