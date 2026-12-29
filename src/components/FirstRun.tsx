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
  const { token } = antdTheme.useToken();
  const introduced = useSettingsStore((state) => state.introduced);
  const setIntroduced = useSettingsStore((state) => state.setIntroduced);
  const hydrated = useSyncExternalStore(
    (onChange) => useSettingsStore.persist.onFinishHydration(onChange),
    () => useSettingsStore.persist.hasHydrated(),
    () => true,
  );
  const [step, setStep] = useState<Step>("tools");
  const [choice, setChoice] = useState<string[]>([]);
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
    if (go && choice.length === 1) navigate(`/${choice[0]}`);
  }

  function toggle(id: string) {
    setChoice((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function collectAccess() {
    const next: SystemPermission["id"][] = [];
    let screen = false;
    if (choice.includes("clipboard")) {
      await permissionsPrepare().catch(() => undefined);
      const permissions = await permissionsStatus();
      for (const item of permissions) {
        if (!item.granted) next.push(item.id);
      }
    }
    if (choice.includes("screenshot")) {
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
    setBusy(true);
    setNotice("");
    try {
      const selected = [...daily, ...more].filter((tool) => choice.includes(tool.id));
      for (const tool of selected) await tool.enable();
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
    <Modal open={open} title={title} footer={null} closable={step !== "access"} onCancel={() => finish()} mask={{closable:false}} centered width={520} styles={{body:{maxHeight:"calc(100vh - 136px)",overflowY:"auto"}}}>
      {notice && <Alert className="mb-3" type="warning" showIcon message={notice} />}
      {step === "tools" && (
        <Flex vertical gap={12}>
          <Typography.Paragraph style={{ margin: 0 }}>{t("zdx.text.intro.tools")}</Typography.Paragraph>
          <div role="group" aria-label={t("zdx.label.intro.tools")} className="flex flex-col gap-2">
          <div className="grid grid-cols-2 gap-2">
            {daily.map((tool) => <ToolCard key={tool.id} tool={tool} selected={choice.includes(tool.id)} onSelect={toggle} />)}
          </div>
          {more.length > 0 && (
            <div className="flex flex-col gap-2">
              <Typography.Text style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary }}>{t("zdx.label.nav.more")}</Typography.Text>
              {more.map((tool) => <ToolCard key={tool.id} tool={tool} selected={choice.includes(tool.id)} onSelect={toggle} />)}
            </div>
          )}
          </div>
          <Flex gap={8} wrap>
            <Button type="primary" loading={busy} onClick={() => void applyTools()}>{t("zdx.label.intro.continue")}</Button>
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
          <Typography.Paragraph style={{ margin: 0 }}>{t("zdx.text.intro.ready")}</Typography.Paragraph>
          <Button type="primary" onClick={() => finish(true)}>{t("zdx.label.intro.finish")}</Button>
        </Flex>
      )}
    </Modal>
  );
}

function ToolCard({ tool, selected, onSelect }: { tool: ToolCardModel; selected: boolean; onSelect: (id: string) => void }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={selected}
      onClick={() => onSelect(tool.id)}
      className="flex w-full cursor-pointer flex-col gap-1 rounded-xl border-0 px-3 py-3 text-left"
      style={{
        background: selected ? token.colorPrimaryBg : token.colorFillQuaternary,
        boxShadow: `inset 0 0 0 1px ${selected ? token.colorPrimary : token.colorBorder}`,
      }}
    >
      <span className="font-medium" style={{ color: token.colorText }}>{t(tool.titleKey)}</span>
      <Typography.Text type="secondary">{t(tool.bodyKey)}</Typography.Text>
    </button>
  );
}
