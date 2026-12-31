import { useAppIcon } from "@/hooks/useAppIcon";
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
  const appIcon = useAppIcon();
  const { token } = antdTheme.useToken();

  return (
    <div className="flex h-full items-center justify-center" style={{ background: token.colorBgLayout }}>
      <style>{motion}</style>
      <img className="boot-mark h-8 w-8 rounded-lg" src={appIcon} alt="" />
    </div>
  );
}
