import { clipboardSetEnabled } from "@/api/clipboard";
import { permissionsOpen, permissionsPrepare, permissionsStatus, type SystemPermission } from "@/api/permissions";
import { pluginsFor } from "@/plugins/registry";
import { ScreenshotRequestError, openScreenRecordingSettings, screenshotRequestAccess, screenshotSetEnabled, screenshotStatus } from "@/api/screenshot";
import { useSettingsStore } from "@/stores/settings";
import { isDesktop } from "@/utils/desktop";
import { holdPermissionPrompt } from "@/utils/permissionGate";
import { useHostOs } from "@/hooks/useHostOs";
import { screenshotErrorText } from "@/utils/screenshotMessage";
import { arrangeSidebar } from "@/utils/navPlace";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

type Step = "tools" | "access" | "ready";

type ToolCardModel = {
  id: string;
  titleKey: string;
  bodyKey: string;
  enable: () => Promise<unknown>;
};

const DAILY: ToolCardModel[] = [
  { id: "clipboard", titleKey: "zdx.label.intro.tool.clipboard", bodyKey: "zdx.text.intro.tool.clipboard", enable: () => clipboardSetEnabled(true) },
  { id: "screenshot", titleKey: "zdx.label.intro.tool.screenshot", bodyKey: "zdx.text.intro.tool.screenshot", enable: () => screenshotSetEnabled(true) },
];

export default function FirstRun() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const introduced = useSettingsStore((state) => state.introduced);
  const setIntroduced = useSettingsStore((state) => state.setIntroduced);
  const hydrated = useSyncExternalStore(
    (onChange) => useSettingsStore.persist.onFinishHydration(onChange),
    () => useSettingsStore.persist.hasHydrated(),
    () => true,
  );
  const [step, setStep] = useState<Step>("tools");
  const [choice, setChoice] = useState<string | null>(null);
  const [missing, setMissing] = useState<SystemPermission["id"][]>([]);
  const [screenMissing, setScreenMissing] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const desktop = isDesktop();
  const hostOs = useHostOs();
  const introducedPlugins = arrangeSidebar(pluginsFor(hostOs).map((plugin) => ({
    id: plugin.id,
    order: plugin.order,
    group: plugin.firstRun.group,
    titleKey: plugin.firstRun.titleKey,
    bodyKey: plugin.firstRun.bodyKey,
    enable: () => plugin.setEnabled(true),
  })));
  const daily = [...DAILY, ...introducedPlugins.common];
  const more = introducedPlugins.more;
  const open = desktop && hydrated && !introduced;

  function finish(go = false) {
    holdPermissionPrompt();
    setIntroduced(true);
    if (go && choice) navigate(`/${choice}`);
  }

  async function collectAccess() {
    const next: SystemPermission["id"][] = [];
    let screen = false;
    if (choice === "clipboard") {
      await permissionsPrepare().catch(() => undefined);
      const permissions = await permissionsStatus();
      for (const item of permissions) {
        if (!item.granted) next.push(item.id);
      }
    }
    if (choice === "screenshot") {
      const current = await screenshotStatus();
      if (current.platform === "macos" && !current.screenRecording) {
        const again = await screenshotRequestAccess().catch(() => current);
        screen = !again.screenRecording;
      }
    }
    setMissing(next);
    setScreenMissing(screen);
    return next.length > 0 || screen;
  }

  async function applyTools() {
    if (!choice) return;
    setBusy(true);
    setNotice("");
    try {
      const selected = [...daily, ...more].find((tool) => tool.id === choice);
      if (selected) await selected.enable();
      const blocked = await collectAccess();
      setStep(blocked ? "access" : "ready");
    } catch (error) {
      setNotice(error instanceof ScreenshotRequestError ? screenshotErrorText(t, error) : t("zdx.text.intro.actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function recheck() {
    setBusy(true);
    setNotice("");
    try {
      const blocked = await collectAccess();
      if (!blocked) setStep("ready");
    } catch (error) {
      setNotice(error instanceof ScreenshotRequestError ? screenshotErrorText(t, error) : t("zdx.text.intro.actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  const title = step === "tools" ? t("zdx.label.intro.tools") : step === "access" ? t("zdx.label.intro.access") : t("zdx.label.intro.ready");

  return (
    <Dialog open={open} dismissable={step !== "access"} onOpenChange={(next) => { if (!next) finish(); }} title={title}>
      <div className="flex flex-col gap-3">
      {notice && <Alert tone="warning">{notice}</Alert>}
      {step === "tools" && (
        <>
          <p className="text-sm text-muted-foreground">{t("zdx.text.intro.tools")}</p>
          <div role="radiogroup" aria-label={t("zdx.label.intro.tools")} className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            {daily.map((tool) => <ToolCard key={tool.id} tool={tool} selected={choice === tool.id} onSelect={setChoice} />)}
          </div>
          {more.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-xs text-muted-foreground">{t("zdx.label.nav.more")}</p>
              {more.map((tool) => <ToolCard key={tool.id} tool={tool} selected={choice === tool.id} onSelect={setChoice} />)}
            </div>
          )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button loading={busy} disabled={!choice} onClick={() => void applyTools()}>{t("zdx.label.intro.continue")}</Button>
            <Button variant="ghost" onClick={() => finish()}>{t("zdx.label.intro.later")}</Button>
          </div>
        </>
      )}
      {step === "access" && (
        <>
          <p className="text-sm text-muted-foreground">{t("zdx.text.intro.access")}</p>
          {missing.map((id) => (
            <div key={id} className="flex items-center justify-between gap-3">
              <span className="text-sm">{t(`zdx.label.permission.${id}`)}</span>
              <Button variant="outline" size="sm" onClick={() => void permissionsOpen(id)}>{t("zdx.label.permission.openSettings")}</Button>
            </div>
          ))}
          {screenMissing && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm">{t("zdx.text.intro.needScreen")}</span>
              <Button variant="outline" size="sm" onClick={() => void openScreenRecordingSettings()}>{t("zdx.label.permission.openSettings")}</Button>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button loading={busy} onClick={() => void recheck()}>{t("zdx.label.intro.recheck")}</Button>
            <Button variant="outline" onClick={() => setStep("ready")}>{t("zdx.label.intro.continue")}</Button>
          </div>
        </>
      )}
      {step === "ready" && (
        <>
          <p className="text-sm text-muted-foreground">{t("zdx.text.intro.ready")}</p>
          <Button onClick={() => finish(true)}>{t("zdx.label.intro.finish")}</Button>
        </>
      )}
      </div>
    </Dialog>
  );
}

function ToolCard({ tool, selected, onSelect }: { tool: ToolCardModel; selected: boolean; onSelect: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={() => onSelect(tool.id)}
      className={selected
        ? "flex w-full cursor-pointer flex-col gap-1 rounded-lg border border-foreground bg-accent px-3 py-3 text-left"
        : "flex w-full cursor-pointer flex-col gap-1 rounded-lg border border-border bg-muted px-3 py-3 text-left"}
    >
      <span className="text-sm font-medium text-foreground">{t(tool.titleKey)}</span>
      <span className="text-xs text-muted-foreground">{t(tool.bodyKey)}</span>
    </button>
  );
}
