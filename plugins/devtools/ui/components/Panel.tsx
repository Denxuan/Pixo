export default function Panel({ children }: { children: ReactNode }) {
  const { token } = antdTheme.useToken();
  return (
    <section className="min-w-0 border border-solid p-4" style={{ background: token.colorBgContainer, borderColor: token.colorBorderSecondary, borderRadius: token.borderRadiusLG }}>
      {children}
    </section>
  );
}
