import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import { mono } from "@plugins/devtools/ui/mono";

export default function ValueRow({ label, value }: { label: string; value: string }) {
  const { token } = antdTheme.useToken();
  return (
    <div className="flex min-w-0 items-center justify-between gap-3" style={{ color: token.colorText }}>
      <div className="min-w-0">
        <div style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{label}</div>
        <div className="truncate" style={mono}>{value}</div>
      </div>
      <CopyButton text={value} />
    </div>
  );
}
