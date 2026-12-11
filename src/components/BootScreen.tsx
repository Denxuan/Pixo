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
  return (
    <div className="flex h-full bg-background">
      <style>{motion}</style>
      <div className="box-border flex h-full w-60 shrink-0 items-start gap-2.5 border-r border-sidebar-border bg-sidebar px-4 pt-4">
        <img className="boot-mark h-8 w-8 rounded-lg" src="/pixo-icon.png" alt="" />
      </div>
      <div className="min-w-0 flex-1 bg-background" />
    </div>
  );
}
