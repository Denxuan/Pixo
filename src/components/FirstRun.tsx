import { clipboardSetEnabled } from "@/api/clipboard";
import { dockerSetEnabled } from "@/api/docker";
import { brewSetEnabled } from "@/api/brew";
import { permissionsOpen, permissionsPrepare, permissionsStatus, type SystemPermission } from "@/api/permissions";
import { ScreenshotRequestError, openScreenRecordingSettings, screenshotRequestAccess, screenshotSetEnabled, screenshotStatus } from "@/api/screenshot";
import { sshSetEnabled } from "@/api/ssh";
import { useSettingsStore } from "@/stores/settings";
import { isDesktop } from "@/utils/desktop";
import { holdPermissionPrompt } from "@/utils/permissionGate";
import { useHostOs } from "@/hooks/useHostOs";
import { screenshotErrorText } from "@/utils/screenshotMessage";
import { formatShortcut, isApplePlatform } from "@/utils/shortcut";

type ToolId = "clipboard" | "screenshot" | "ssh" | "docker" | "brew";
type Step = "tools" | "access" | "ready";

const DAILY: ToolId[] = ["clipboard", "screenshot"];
const MORE: ToolId[] = ["ssh", "docker"];

export default function FirstRun() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { token } = antdTheme.useToken();
  const introduced = useSettingsStore((state) => state.introduced);
  const setIntroduced = useSettingsStore((state) => state.setIntroduced);
  const shortcut = useSettingsStore((state) => state.launcherShortcut);
  const hydrated = useSyncExternalStore(
    (onChange) => useSettingsStore.persist.onFinishHydration(onChange),
    () => useSettingsStore.persist.hasHydrated(),
    () => true,
  );
  const [step, setStep] = useState<Step>("tools");
  const [choice, setChoice] = useState<ToolId | null>(null);
  const [missing, setMissing] = useState<SystemPermission["id"][]>([]);
  const [screenMissing, setScreenMissing] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const desktop = isDesktop();
  const hostOs = useHostOs();
  const more: ToolId[] = hostOs === "macos" ? [...MORE, "brew"] : MORE;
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
      if (choice === "clipboard") await clipboardSetEnabled(true);
      if (choice === "screenshot") await screenshotSetEnabled(true);
      if (choice === "ssh") await sshSetEnabled(true);
      if (choice === "docker") await dockerSetEnabled(true);
      if (choice === "brew") await brewSetEnabled(true);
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
    <Modal open={open} title={title} footer={null} closable={step !== "access"} onCancel={() => finish()} maskClosable={false} width={520}>
      {notice && <Alert className="mb-3" type="warning" showIcon message={notice} />}
      {step === "tools" && (
        <Flex vertical gap={12}>
          <Typography.Paragraph style={{ margin: 0 }}>{t("zdx.text.intro.tools")}</Typography.Paragraph>
          <div role="radiogroup" aria-label={t("zdx.label.intro.tools")} className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            {DAILY.map((id) => <ToolCard key={id} id={id} selected={choice === id} onSelect={setChoice} />)}
          </div>
          <div className="flex flex-col gap-2">
            <Typography.Text style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{t("zdx.label.nav.more")}</Typography.Text>
            {more.map((id) => <ToolCard key={id} id={id} selected={choice === id} onSelect={setChoice} />)}
          </div>
          </div>
          <Flex gap={8} wrap>
            <Button type="primary" loading={busy} disabled={!choice} onClick={() => void applyTools()}>{t("zdx.label.intro.continue")}</Button>
            <Button type="text" onClick={() => finish()}>{t("zdx.label.intro.later")}</Button>
          </Flex>
        </Flex>
      )}
      {step === "access" && (
        <Flex vertical gap={12}>
          <Typography.Paragraph style={{ margin: 0 }}>{t("zdx.text.intro.access")}</Typography.Paragraph>
          {missing.map((id) => (
            <Flex key={id} justify="space-between" align="center" gap={12}>
              <span>{t(`zdx.label.permission.${id}`)}</span>
              <Button onClick={() => void permissionsOpen(id)}>{t("zdx.label.permission.openSettings")}</Button>
            </Flex>
          ))}
          {screenMissing && (
            <Flex justify="space-between" align="center" gap={12}>
              <span>{t("zdx.text.intro.needScreen")}</span>
              <Button onClick={() => void openScreenRecordingSettings()}>{t("zdx.label.permission.openSettings")}</Button>
            </Flex>
          )}
          <Flex gap={8} wrap>
            <Button type="primary" loading={busy} onClick={() => void recheck()}>{t("zdx.label.intro.recheck")}</Button>
            <Button onClick={() => setStep("ready")}>{t("zdx.label.intro.continue")}</Button>
          </Flex>
        </Flex>
      )}
      {step === "ready" && (
        <Flex vertical gap={12}>
          <Typography.Paragraph style={{ margin: 0 }}>{t("zdx.text.intro.ready", { shortcut: formatShortcut(shortcut, isApplePlatform()) })}</Typography.Paragraph>
          <Button type="primary" onClick={() => finish(true)}>{t("zdx.label.intro.finish")}</Button>
        </Flex>
      )}
    </Modal>
  );
}

function ToolCard({ id, selected, onSelect }: { id: ToolId; selected: boolean; onSelect: (id: ToolId) => void }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={() => onSelect(id)}
      className="flex w-full cursor-pointer flex-col gap-1 rounded-xl border-0 px-3 py-3 text-left"
      style={{
        background: selected ? token.colorPrimaryBg : token.colorFillQuaternary,
        boxShadow: `inset 0 0 0 1px ${selected ? token.colorPrimary : token.colorBorder}`,
      }}
    >
      <span className="font-medium" style={{ color: token.colorText }}>{t(`zdx.label.intro.tool.${id}`)}</span>
      <Typography.Text type="secondary">{t(`zdx.text.intro.tool.${id}`)}</Typography.Text>
    </button>
  );
}
