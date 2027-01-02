import Workbench from "@plugins/devtools/ui/components/Workbench";
import FileTools from "@plugins/devtools/ui/components/FileTools";
import { WorkspaceMenu } from "@pixo/plugin-sdk";
import { ArrowLeftOutlined, PoweroffOutlined } from "@ant-design/icons";
import { listen } from "@tauri-apps/api/event";

import { devtoolsSetEnabled, devtoolsStatus, toDevtoolsError, type DevtoolsStatus } from "@plugins/devtools/ui/api";
import Base64Tool from "@plugins/devtools/ui/components/Base64Tool";
import BcryptTool from "@plugins/devtools/ui/components/BcryptTool";
import CipherTool from "@plugins/devtools/ui/components/CipherTool";
import CronTool from "@plugins/devtools/ui/components/CronTool";
import HmacTool from "@plugins/devtools/ui/components/HmacTool";
import JsonDiffTool from "@plugins/devtools/ui/components/JsonDiffTool";
import JwtTool from "@plugins/devtools/ui/components/JwtTool";
import PasswordTool from "@plugins/devtools/ui/components/PasswordTool";
import RegexTool from "@plugins/devtools/ui/components/RegexTool";
import RsaTool from "@plugins/devtools/ui/components/RsaTool";
import TimestampTool from "@plugins/devtools/ui/components/TimestampTool";
import ToolCards from "@plugins/devtools/ui/components/ToolCards";
import UuidTool from "@plugins/devtools/ui/components/UuidTool";
import { devtoolsErrorText } from "@plugins/devtools/ui/message";
import { confirmToolChange } from "@plugins/devtools/ui/toggle";
import { toolGroups, TOOLS, type ToolId } from "@plugins/devtools/ui/tools";
import { useLocation } from "react-router";
import { Page } from "@pixo/plugin-sdk";
import { ToolState } from "@pixo/plugin-sdk";

const PANES: Record<ToolId, () => ReactNode> = {
  timestamp: TimestampTool,
  cron: CronTool,
  uuid: UuidTool,
  password: PasswordTool,
  hmac: HmacTool,
  jwt: JwtTool,
  base64: Base64Tool,
  cipher: CipherTool,
  bcrypt: BcryptTool,
  rsa: RsaTool,
  regex: RegexTool,
  json: JsonDiffTool,
  formats: () => <Workbench kind="formats" />,
  model: () => <Workbench kind="model" />,
  sql: () => <Workbench kind="sql" />,
  path: () => <Workbench kind="path" />,
  diff: () => <Workbench kind="diff" />,
  text: () => <Workbench kind="text" />,
  codec: () => <Workbench kind="codec" />,
  radix: () => <Workbench kind="radix" />,
  storage: () => <Workbench kind="storage" />,
  cidr: () => <Workbench kind="cidr" />,
  dates: () => <Workbench kind="dates" />,
  lookup: () => <Workbench kind="lookup" />,
  certificate: () => <Workbench kind="certificate" />,
  file: () => <FileTools />,
  qr: () => <FileTools qr />,
};

function GroupIcon({id}: {id: ToolId}) {
  const Icon = TOOLS.find(entry => entry.id === id)?.icon;
  return Icon ? <Icon /> : null;
}

export default function DevtoolsPage() {
  const { t } = useTranslation();
  const location = useLocation();
  const [status, setStatus] = useState<DevtoolsStatus | null>(null);
  const [category, setCategory] = useState("all");
  const [tool, setTool] = useState<ToolId | null>(null);
  const [openedTools, setOpenedTools] = useState<ToolId[]>([]);
  const [error, setError] = useState("");
  const current = TOOLS.find((item) => item.id === tool) ?? null;

  useEffect(() => {
    if (!tool) return;
    setOpenedTools(current => [tool, ...current.filter(id => id !== tool)]);
  }, [tool]);

  useEffect(() => {
    if (location.pathname !== "/devtools") return;
    const hostId = (location.state as { hostId?: unknown } | null)?.hostId;
    if (typeof hostId !== "number" || !Number.isInteger(hostId)) return;
    const opened = TOOLS[hostId - 1];
    if (opened) setTool(opened.id);
  }, [location.key, location.pathname, location.state]);

  useEffect(() => {
    let alive = true;
    let stop = () => {};
    void devtoolsStatus().then((next) => {
      if (alive) setStatus(next);
    }).catch((caught: unknown) => {
      if (alive) setError(devtoolsErrorText(t, toDevtoolsError(caught)));
    });
    void listen<boolean>("enabled", (event) => {
      setStatus({ enabled: event.payload });
    }).then((unlisten) => {
      if (alive) stop = unlisten;
      else unlisten();
    }).catch(() => undefined);
    return () => {
      alive = false;
      stop();
    };
  }, [t]);

  function toggle(enabled: boolean) {
    confirmToolChange(t, enabled, async () => {
      try {
        setStatus(await devtoolsSetEnabled(enabled));
        setError("");
      } catch (caught) {
        setError(devtoolsErrorText(t, toDevtoolsError(caught)));
      }
    });
  }

  const title = current ? t(current.labelKey) : t("zdx.label.devtools.title");
  const description = current ? t(current.textKey) : t("zdx.text.devtools.description");
  const extra = status?.enabled && !current
    ? <Button icon={<PoweroffOutlined />} onClick={() => toggle(false)}>{t("zdx.label.devtools.disable")}</Button>
    : undefined;
  const Pane = current ? PANES[current.id] : null;

  return (
    <Page fill padded={false} title={title} description={description} extra={extra}>
      {error && status ? <Alert type="error" showIcon message={error} /> : null}
      <WorkspaceMenu storageKey="devtools" toggleLabel={t("zdx.label.devtools.toggleSidebar")} label={t("zdx.label.devtools.switch")} items={!status?.enabled ? [] : [
        {
          id:"all", label:t("zdx.label.devtools.back"), icon:tool ? <ArrowLeftOutlined /> : undefined,
          selected:!tool && category === "all", select:() => {setTool(null); setCategory("all");}
        },
        ...(tool ? TOOLS.map(entry => ({
          id:entry.id, label:t(entry.labelKey), icon:<entry.icon />, selected:tool === entry.id, select:() => setTool(entry.id)
        })) : toolGroups.map(group => ({
          id:group.id, icon:<GroupIcon id={group.tools[0]} />, label:t("zdx.label.devtools.groups."+group.id), count:group.tools.length,
          selected:category === group.id, select:() => setCategory(group.id)
        })))
      ]}>
        {!status && !error && <ToolState loading description={t("zdx.text.devtools.opening")} />}
        {!status && error ? <Alert type="error" showIcon message={error} /> : null}
        {status && !status.enabled && (
          <ToolState
            description={t("zdx.text.devtools.disabled")}
            action={<Button type="primary" onClick={() => toggle(true)}>{t("zdx.label.devtools.enable")}</Button>}
          />
        )}
        {status?.enabled && !Pane && (
          <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-3">
            {category === "all" && openedTools.length > 0 && <div className="flex flex-wrap items-center gap-2">
              <Typography.Text type="secondary">{t("zdx.label.devtools.recentTools")}</Typography.Text>
              {openedTools.slice(0, 5).map(id => {
                const entry = TOOLS.find(item => item.id === id);
                return entry && <Button size="small" key={id} onClick={() => setTool(id)}>{t(entry.labelKey)}</Button>;
              })}
            </div>}
            <ToolCards category={category} onOpen={setTool} />
          </div>
        )}
        {status?.enabled && openedTools.length > 0 ? (
          <div className={Pane ? "flex flex-col gap-3" : "hidden"} hidden={!Pane} inert={!Pane || undefined} aria-hidden={!Pane}>
            <div className="flex flex-wrap items-center gap-2 pb-3" style={{borderBottom:"1px solid var(--pixo-border)"}}>
              <Typography.Text type="secondary">{description}</Typography.Text>
            </div>
            {openedTools.map((id) => {
              const ToolPane = PANES[id];
              const visible = tool === id;
              return (
                <div key={id} className={visible ? undefined : "hidden"} hidden={!visible} inert={!visible || undefined} aria-hidden={!visible}>
                  <ToolPane />
                </div>
              );
            })}
          </div>
        ) : null}
      </WorkspaceMenu>
    </Page>
  );
}
