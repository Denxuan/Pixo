import { ClipboardRequestError, clipboardGetSettings, clipboardStatus, clipboardUpdateSettings, toClipboardError } from "@/api/clipboard";
import ExcludedAppsField from "@/components/clipboard/ExcludedAppsField";
import ShortcutField from "@/components/clipboard/ShortcutField";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useAutosave } from "@/hooks/useAutosave";
import type { ClipboardSettings, ClipboardStatus } from "@/types/clipboard";
import { toSettingsUpdate } from "@/types/clipboard";
import { clipboardErrorText } from "@/utils/clipboardMessage";
import { isDesktop } from "@/utils/desktop";
import { DEFAULT_DELETE_SHORTCUT, DEFAULT_PIN_SHORTCUT } from "@/utils/shortcut";
import { bytesToMegabytes, megabytesToBytes } from "@/utils/time";

export default function ClipboardSettingsPage() {
  const { t } = useTranslation();
  const desktop = isDesktop();
  const [draft, setDraft] = useState<ClipboardSettings | null>(null);
  const [status, setStatus] = useState<ClipboardStatus | null>(null);
  const [textMb, setTextMb] = useState<number | null>(1);
  const [imageMb, setImageMb] = useState<number | null>(20);
  const [excluded, setExcluded] = useState("");
  const [excludedApps, setExcludedApps] = useState<string[]>([]);
  const [ignored, setIgnored] = useState("");
  const [error, setError] = useState("");
  const [confirmCount, setConfirmCount] = useState<number | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [settingsLoaded, setSettingsLoaded] = useState(!desktop);
  const [statusLoaded, setStatusLoaded] = useState(!desktop);
  const loading = desktop && (!settingsLoaded || !statusLoaded);
  const translate = useRef(t);
  translate.current = t;

  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void clipboardStatus().then((current) => {
      if (alive) setStatus(current);
    }).catch(() => undefined).finally(() => {
      if (alive) setStatusLoaded(true);
    });
    void clipboardGetSettings()
      .then((current) => {
        if (!alive) return;
        setDraft({
          ...current,
          copyOnSelect: current.copyOnSelect !== false,
          pasteAutomatically: current.pasteAutomatically !== false,
          pinShortcut: current.pinShortcut || DEFAULT_PIN_SHORTCUT,
          deleteShortcut: current.deleteShortcut || DEFAULT_DELETE_SHORTCUT,
        });
        setTextMb(Number(bytesToMegabytes(current.maxTextBytes)));
        setImageMb(Number(bytesToMegabytes(current.maxImageBytes)));
        setExcluded(current.excludedApps.join("\n"));
        setExcludedApps(current.excludedApps);
        setIgnored((current.ignoredTypes ?? []).join("\n"));
      })
      .catch((caught) => {
        if (!alive) return;
        setError(clipboardErrorText(translate.current, toClipboardError(caught)));
      })
      .finally(() => {
        if (alive) setSettingsLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [desktop]);

  const payload = useMemo(() => {
    if (!draft || !statusLoaded || textMb == null || imageMb == null) return null;
    const maxItems = Number(draft.maxItems);
    const retentionDays = Number(draft.retentionDays);
    const maxTextBytes = megabytesToBytes(String(textMb));
    const maxImageBytes = megabytesToBytes(String(imageMb));
    if (!Number.isFinite(maxItems) || !Number.isFinite(retentionDays) || !Number.isFinite(maxTextBytes) || !Number.isFinite(maxImageBytes)) return null;
    const next: ClipboardSettings = {
      ...draft,
      maxItems,
      retentionDays,
      maxTextBytes,
      maxImageBytes,
      excludedApps: status?.canReadSourceApp ? excludedApps : excluded.split("\n"),
      ignoredTypes: ignored.split("\n"),
    };
    return next;
  }, [draft, excluded, excludedApps, ignored, imageMb, status, statusLoaded, textMb]);
  const payloadRef = useRef(payload);
  payloadRef.current = payload;
  const confirmedKey = useRef("");

  useAutosave(payload, async (next, isCurrent) => {
    try {
      await clipboardUpdateSettings(toSettingsUpdate(next));
      if (!isCurrent()) return false;
      setConfirmCount(null);
      setError("");
      return true;
    } catch (caught) {
      if (!isCurrent()) return false;
      if (caught instanceof ClipboardRequestError && caught.code === "needs_confirm") {
        if (confirmedKey.current === JSON.stringify(next)) {
          setConfirmCount(null);
          setError("");
          return true;
        }
        setConfirmCount(Number(caught.params.count ?? 0));
        setError("");
        return true;
      }
      if (caught instanceof ClipboardRequestError) setError(clipboardErrorText(translate.current, caught));
      else setError(translate.current("zdx.text.clipboard.error.unknown"));
      return false;
    }
  });

  async function confirmPrune() {
    const next = payloadRef.current;
    if (!next) return;
    setConfirming(true);
    try {
      await clipboardUpdateSettings(toSettingsUpdate(next, true));
      confirmedKey.current = JSON.stringify(next);
      setConfirmCount(null);
      setError("");
    } catch (caught) {
      if (caught instanceof ClipboardRequestError && caught.code === "needs_confirm") {
        setConfirmCount(Number(caught.params.count ?? 0));
        setError("");
      } else if (caught instanceof ClipboardRequestError) {
        setError(clipboardErrorText(translate.current, caught));
      } else {
        setError(translate.current("zdx.text.clipboard.error.unknown"));
      }
    } finally {
      setConfirming(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {status && <p className="break-all text-sm text-muted-foreground">{t("zdx.text.clipboard.storagePath", { path: status.storagePath })}</p>}

      {confirmCount !== null && (
        <Alert
          tone="warning"
          action={<Button size="sm" loading={confirming} onClick={() => void confirmPrune()}>{t("zdx.label.clipboard.confirm")}</Button>}
        >
          {t("zdx.text.clipboard.confirmPrune", { count: confirmCount })}
        </Alert>
      )}
      {status?.platform.includes("macos") && <Alert>{t("zdx.text.clipboard.macosAccess")}</Alert>}
      {error && <Alert tone="error">{error}</Alert>}
      {!desktop && <Alert>{t("zdx.text.clipboard.error.desktop_only")}</Alert>}
      {desktop && loading && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner />
          {t("zdx.text.clipboard.loading")}
        </div>
      )}

      {desktop && draft && statusLoaded && (
        <div className="flex flex-col gap-6">
            <SettingGroup title={t("zdx.label.clipboard.groupRecord")}>
              <SettingRow label={t("zdx.label.clipboard.recordText")}>
                <Switch label={t("zdx.label.clipboard.recordText")} checked={draft.recordText} onCheckedChange={(checked) => setDraft({ ...draft, recordText: checked })} />
              </SettingRow>
              <SettingRow label={t("zdx.label.clipboard.recordImage")}>
                <Switch label={t("zdx.label.clipboard.recordImage")} checked={draft.recordImage} onCheckedChange={(checked) => setDraft({ ...draft, recordImage: checked })} />
              </SettingRow>
              <SettingRow label={t("zdx.label.clipboard.recordFiles")}>
                <Switch label={t("zdx.label.clipboard.recordFiles")} checked={draft.recordFiles} onCheckedChange={(checked) => setDraft({ ...draft, recordFiles: checked })} />
              </SettingRow>
              <SettingRow label={t("zdx.label.clipboard.skipSensitive")}>
                <Switch label={t("zdx.label.clipboard.skipSensitive")} checked={draft.skipSensitive} onCheckedChange={(checked) => setDraft({ ...draft, skipSensitive: checked })} />
              </SettingRow>
              <SettingRow stacked label={t("zdx.label.clipboard.ignoredTypes")} description={t("zdx.text.clipboard.ignoredTypes")}>
                <Textarea aria-label={t("zdx.label.clipboard.ignoredTypes")} value={ignored} onChange={(event) => setIgnored(event.target.value)} placeholder={t("zdx.placeholder.clipboard.ignoredTypes")} rows={3} />
              </SettingRow>
            </SettingGroup>

            <SettingGroup title={t("zdx.label.clipboard.groupBehavior")}>
              <SettingRow label={t("zdx.label.clipboard.copyOnSelect")} description={t("zdx.text.clipboard.copyOnSelect")}>
                <Switch label={t("zdx.label.clipboard.copyOnSelect")} checked={draft.copyOnSelect} onCheckedChange={(checked) => setDraft({ ...draft, copyOnSelect: checked })} />
              </SettingRow>
              <SettingRow label={t("zdx.label.clipboard.pasteAutomatically")} description={t("zdx.text.clipboard.pasteAutomatically", { option: status?.platform.includes("macos") ? "Option" : "Alt" })}>
                <Switch label={t("zdx.label.clipboard.pasteAutomatically")} checked={draft.pasteAutomatically} onCheckedChange={(checked) => setDraft({ ...draft, pasteAutomatically: checked })} />
              </SettingRow>
            </SettingGroup>

            <SettingGroup title={t("zdx.label.clipboard.groupStorage")}>
              <SettingRow label={t("zdx.label.clipboard.maxItems")} description={t("zdx.text.clipboard.maxItems")}>
                <Input aria-label={t("zdx.label.clipboard.maxItems")} type="number" min={1} max={5000} className="w-[140px]" value={draft.maxItems} onChange={(event) => setDraft({ ...draft, maxItems: Number(event.target.value) })} />
              </SettingRow>
              <SettingRow label={t("zdx.label.clipboard.retentionDays")} description={t("zdx.text.clipboard.retentionZero")}>
                <Input aria-label={t("zdx.label.clipboard.retentionDays")} type="number" min={0} max={3650} className="w-[140px]" value={draft.retentionDays} onChange={(event) => setDraft({ ...draft, retentionDays: Number(event.target.value) })} />
              </SettingRow>
              <SettingRow label={t("zdx.label.clipboard.maxText")}>
                <Input aria-label={t("zdx.label.clipboard.maxText")} type="number" min={0} className="w-[140px]" value={textMb ?? ""} onChange={(event) => setTextMb(Number(event.target.value))} />
              </SettingRow>
              <SettingRow label={t("zdx.label.clipboard.maxImage")}>
                <Input aria-label={t("zdx.label.clipboard.maxImage")} type="number" min={0} className="w-[140px]" value={imageMb ?? ""} onChange={(event) => setImageMb(Number(event.target.value))} />
              </SettingRow>
            </SettingGroup>

            <SettingGroup title={t("zdx.label.clipboard.groupShortcuts")}>
              <SettingRow label={t("zdx.label.clipboard.shortcut")} description={t("zdx.text.clipboard.shortcutHelp")}>
                <ShortcutField value={draft.shortcut} macos={status?.platform.includes("macos") ?? false} onChange={(shortcut) => setDraft({ ...draft, shortcut })} />
              </SettingRow>
              <SettingRow label={t("zdx.label.clipboard.pinShortcut")} description={t("zdx.text.clipboard.pinShortcut")}>
                <ShortcutField label={t("zdx.label.clipboard.pinShortcut")} value={draft.pinShortcut} macos={status?.platform.includes("macos") ?? false} onChange={(pinShortcut) => setDraft({ ...draft, pinShortcut })} />
              </SettingRow>
              <SettingRow label={t("zdx.label.clipboard.deleteShortcut")} description={t("zdx.text.clipboard.deleteShortcut")}>
                <ShortcutField label={t("zdx.label.clipboard.deleteShortcut")} value={draft.deleteShortcut} macos={status?.platform.includes("macos") ?? false} onChange={(deleteShortcut) => setDraft({ ...draft, deleteShortcut })} />
              </SettingRow>
            </SettingGroup>

            <SettingGroup title={t("zdx.label.clipboard.groupExclude")}>
              <SettingRow
                stacked
                label={t("zdx.label.clipboard.excludedApps")}
                description={
                  <>
                    {status?.canReadSourceApp ? <div>{t("zdx.text.clipboard.excludedPicker")}</div> : status ? <div>{t("zdx.text.clipboard.excludedHelp")}</div> : null}
                    {status?.platform.includes("wayland") && <div>{t("zdx.text.clipboard.excludedWayland")}</div>}
                  </>
                }
              >
                {status == null ? (
                  <Spinner />
                ) : status.canReadSourceApp ? (
                  <ExcludedAppsField value={excludedApps} onChange={setExcludedApps} />
                ) : (
                  <Textarea aria-label={t("zdx.label.clipboard.excludedApps")} value={excluded} onChange={(event) => setExcluded(event.target.value)} placeholder={t("zdx.placeholder.clipboard.excludedApps")} rows={3} />
                )}
              </SettingRow>
            </SettingGroup>
          </div>
      )}
    </div>
  );
}
