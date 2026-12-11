export default function NoticeBar({
  message,
  tone = "info",
  action,
  closeLabel,
  onClose,
  sticky = false,
}: {
  message: string;
  tone?: "success" | "warning" | "info";
  action?: ReactNode;
  closeLabel?: string;
  onClose?: () => void;
  sticky?: boolean;
}) {
  const { token } = antdTheme.useToken();
  if (!message) return null;
  const color = tone === "warning" ? token.colorWarning : tone === "success" ? token.colorSuccess : token.colorPrimary;

  return (
    <div className={sticky ? "sticky top-2 z-10 flex justify-center" : "pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-4"}>
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto flex max-w-full items-center gap-3 px-3 py-2"
        style={{
          background: token.colorBgElevated,
          color: token.colorText,
          border: `1px solid ${token.colorBorder}`,
          borderRadius: token.borderRadiusLG,
          boxShadow: "0 8px 24px rgba(20, 16, 12, 0.12)",
        }}
      >
        <span aria-hidden="true" className="inline-block h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color }} />
        <span className="min-w-0 text-sm">{message}</span>
        {action}
        {onClose && closeLabel && (
          <Button type="text" size="small" aria-label={closeLabel} icon={<CloseOutlined />} onClick={onClose} />
        )}
      </div>
    </div>
  );
}
