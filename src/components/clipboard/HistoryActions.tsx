import type { TFunction } from "i18next";
import { Modal } from "antd";

import Kbd from "@/components/Kbd";
import { formatShortcut, isApplePlatform } from "@/utils/shortcut";

type Translate = TFunction;

export function confirmClipboardClear(t: Translate, all: boolean, onClear: () => Promise<unknown> | unknown, onDone?: () => void) {
  let settled = false;
  const done = () => {
    if (settled) return;
    settled = true;
    onDone?.();
  };
  Modal.confirm({
    title: t(all ? "zdx.label.clipboard.clearPinned" : "zdx.label.clipboard.clear"),
    content: t(all ? "zdx.text.clipboard.clearAllConfirm" : "zdx.text.clipboard.clearConfirm"),
    okText: t("zdx.label.clipboard.confirm"),
    cancelText: t("zdx.label.clipboard.cancel"),
    okButtonProps: { danger: true },
    onOk: () => {
      done();
      return onClear();
    },
    onCancel: done,
  });
}

export function ClearHistoryButton({ compact = false, onClear }: { compact?: boolean; onClear: (all: boolean) => Promise<unknown> | unknown }) {
  const { t } = useTranslation();
  return (
    <Dropdown
      trigger={["click"]}
      menu={{
        items: [
          { key: "keep", label: t("zdx.label.clipboard.clearUnpinned") },
          { key: "all", danger: true, label: t("zdx.label.clipboard.clearPinned") },
        ],
        onClick: ({ key }) => confirmClipboardClear(t, key === "all", () => onClear(key === "all")),
      }}
    >
      <Button
        danger
        type={compact ? "text" : "default"}
        size={compact ? "small" : "middle"}
        icon={<ClearOutlined />}
        aria-label={t("zdx.label.clipboard.clear")}
      >
        {compact ? null : t("zdx.label.clipboard.clear")}
      </Button>
    </Dropdown>
  );
}

export function ClipboardUseHints({ pasteAutomatically, paste = true }: { pasteAutomatically: boolean; paste?: boolean }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const macos = isApplePlatform();
  const hints = !paste
    ? [
        { keys: "↑ ↓", label: t("zdx.label.clipboard.browseHistory") },
        { keys: formatShortcut("Enter", macos), label: t("zdx.label.clipboard.copy") },
        { keys: formatShortcut("Alt+Shift+Enter", macos), label: t("zdx.label.clipboard.copyPlain") },
      ]
    : pasteAutomatically
    ? [
        { keys: formatShortcut("Enter", macos), label: t("zdx.label.clipboard.paste") },
        { keys: formatShortcut("Alt+Enter", macos), label: t("zdx.label.clipboard.copy") },
        { keys: formatShortcut("Alt+Shift+Enter", macos), label: t("zdx.label.clipboard.pastePlain") },
      ]
    : [
        { keys: formatShortcut("Enter", macos), label: t("zdx.label.clipboard.copy") },
        { keys: formatShortcut("Alt+Enter", macos), label: t("zdx.label.clipboard.paste") },
        { keys: formatShortcut("Alt+Shift+Enter", macos), label: t("zdx.label.clipboard.pastePlain") },
      ];
  return (
    <div aria-label={t("zdx.label.clipboard.shortcutHints")} className="flex min-w-0 items-center gap-3 overflow-hidden">
      {hints.map((hint) => (
        <span key={hint.label} className="flex shrink-0 items-center gap-1.5 whitespace-nowrap" style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>
          <Kbd>{hint.keys}</Kbd>
          {hint.label}
        </span>
      ))}
    </div>
  );
}
