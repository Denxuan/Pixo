import type { Caller, Workspace } from "@plugins/sdk/ui/model";
import type { Run } from "@plugins/sdk/ui/workflows";

export default function ProjectSwitcher({
  folders,
  project,
  call,
  run,
  busy,
  onChange,
  open,
}: {
  folders: string[];
  project?: Workspace;
  call: Caller;
  run: Run;
  busy: boolean;
  onChange: (value: string[]) => void;
  open: (value: Workspace) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [shown, show] = useState(false);
  const label = (key: string) => t("zdx.label.sdk." + key);
  const pinned = !!project && folders.includes(project.directory);
  const pin = (directory?: string) =>
    void run("folders", async () => {
      const next = directory
        ? await call<string[]>("sdk.forget", { directory })
        : await call<string[]>("sdk.pin", { revision: project?.revision });
      onChange(next);
      if (!next.length) show(false);
    });
  if (!project && !folders.length) return null;
  return (
    <>
      <Button disabled={busy} onClick={() => show(true)}>
        {t("zdx.label.sdk.folders", { total: folders.length })} ⌄
      </Button>
      <Modal title={label("switchProject")} open={shown} footer={null} onCancel={() => show(false)}>
        <Flex vertical gap={12}>
          {project && (
            <Button
              disabled={busy}
              type={pinned ? "default" : "primary"}
              onClick={() => pin(pinned ? project.directory : undefined)}
            >
              {label(pinned ? "forget" : "pin")}
            </Button>
          )}
          {folders.map((directory) => (
            <Flex key={directory} gap={8} align="center">
              <Button
                disabled={busy || directory === project?.directory}
                className="min-w-0 flex-1"
                title={directory}
                onClick={() => {
                  show(false);
                  void run("project", async () => open(await call<Workspace>("sdk.reopen", { directory })));
                }}
              >
                <span className="truncate">{directory}</span>
              </Button>
              <Button type="text" disabled={busy} onClick={() => pin(directory)}>
                {label("forget")}
              </Button>
            </Flex>
          ))}
          <Typography.Text type="secondary">{t("zdx.text.sdk.folders")}</Typography.Text>
        </Flex>
      </Modal>
    </>
  );
}
