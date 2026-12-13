export default function Panel({ children }: { children: ReactNode }) {
  const { token } = antdTheme.useToken();
  return (
    <section className="rounded-2xl border border-solid p-4" style={{ background: token.colorBgElevated, borderColor: token.colorBorderSecondary }}>
      {children}
    </section>
  );
}
