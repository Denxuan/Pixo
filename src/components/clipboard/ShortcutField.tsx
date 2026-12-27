import { formatShortcut, shortcutFromEvent } from "@/utils/shortcut";

export default function ShortcutField({
  value,
  macos,
  label,
  recordingText,
  modifierText,
  onChange,
}: {
  value: string;
  macos: boolean;
  label?: string;
  recordingText?: string;
  modifierText?: string;
  onChange: (shortcut: string) => void;
}) {
  const { t } = useTranslation();
  const [recording, setRecording] = useState(false);
  const [needsModifier, setNeedsModifier] = useState(false);

  function onKeyDown(event: { key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; preventDefault: () => void; stopPropagation: () => void }) {
    if (event.key === "Tab") return;
    if (!recording) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        setRecording(true);
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const bareEscape = event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
    if (bareEscape) {
      setRecording(false);
      setNeedsModifier(false);
      return;
    }
    const shortcut = shortcutFromEvent(event);
    if (!shortcut) {
      if (event.key !== "Meta" && event.key !== "Control" && event.key !== "Alt" && event.key !== "Shift") {
        setNeedsModifier(true);
      }
      return;
    }
    onChange(shortcut);
    setNeedsModifier(false);
    setRecording(false);
  }

  return (
    <Flex vertical gap={4} className="w-[200px] max-w-full">
      <Input
        readOnly
        className="text-center"
        value={recording ? (recordingText ?? t("zdx.text.clipboard.shortcutRecording")) : formatShortcut(value, macos)}
        aria-label={label ?? t("zdx.label.clipboard.shortcut")}
        onClick={() => {
          setRecording(true);
          setNeedsModifier(false);
        }}
        onBlur={() => { setRecording(false); setNeedsModifier(false); }}
        onKeyDown={onKeyDown}
      />
      {needsModifier ? <Typography.Text type="secondary">{modifierText ?? t("zdx.text.clipboard.shortcutNeedModifier")}</Typography.Text> : null}
    </Flex>
  );
}
