const motion = `
.boot-mark {
  animation: boot-mark 460ms cubic-bezier(0.2, 0.8, 0.2, 1) both;
}
@keyframes boot-mark {
  from { opacity: 0; transform: scale(0.94); }
  to { opacity: 1; transform: scale(1); }
}
@media (prefers-reduced-motion: reduce) {
  .boot-mark {
    animation: none;
  }
}
`;

export default function BootScreen() {
  const { token } = antdTheme.useToken();

  return (
    <div className="flex h-full" style={{ background: token.colorBgLayout }}>
      <style>{motion}</style>
      <div className="box-border flex h-full w-[78px] shrink-0 justify-center px-0 pt-12" style={{ background: "var(--pixo-sider)" }}>
        <img className="boot-mark h-4 w-4 rounded" src="/pixo-icon.png" alt="" />
      </div>
      <div className="min-w-0 flex-1" style={{ background: token.colorBgLayout }} />
    </div>
  );
}
