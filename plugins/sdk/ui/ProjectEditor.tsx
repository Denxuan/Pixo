import ToolBadge from "@plugins/sdk/ui/ToolBadge";
import { projectChoices, tools, type Release, type Scope, type Tool, type Workspace } from "@plugins/sdk/ui/model";

export default function ProjectEditor({
  project,
  installed,
  busy,
  choose,
  save,
  install,
}: {
  project?: Workspace;
  installed: Release[];
  busy: boolean;
  choose: () => void;
  save: (scope: Scope, tool: Tool, version: string) => void;
  install?: (tool: Tool) => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const label = (k: string) => t("zdx.label.sdk." + k);
  const text = (k: string) => t("zdx.text.sdk." + k);
  const [scope, setScope] = useState<Scope>("shared");
  const [edit, setEdit] = useState<{ tool: Tool; version: string }>();
  const file = scope === "shared" ? ".sdk-version" : ".sdk-version.local";
  const rows = project ? projectChoices(project, scope, installed) : [];
  const row = rows.find((r) => r.tool === edit?.tool);
  const muted = { color: token.colorTextSecondary };
  const pick = (
    <Button type={project ? "default" : "primary"} disabled={busy} onClick={choose}>
      {label("chooseProject")}
    </Button>
  );
  if (!project)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <svg width="64" height="56" viewBox="0 0 64 56" aria-hidden="true" style={{ color: token.colorPrimary }}>
          <path
            fill="currentColor"
            opacity=".18"
            d="M4 11Q4 5 10 5H25L32 12H54Q60 12 60 18V44Q60 50 54 50H10Q4 50 4 44Z"
          />
          <path
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M5 20H59M25 29L19 35L25 41M39 29L45 35L39 41"
          />
        </svg>
        <strong className="text-lg">{label("project")}</strong>
        <span className="max-w-md leading-6" style={muted}>
          {text("project")}
        </span>
        {pick}
      </div>
    );
  return (
    <>
      <Flex justify="space-between" align="center" gap={12} wrap>
        <div className="min-w-0 flex-1">
          <strong className="block truncate text-lg">
            {project.directory.split(/[\\/]/).filter(Boolean).pop() || project.directory}
          </strong>
          <span style={muted} className="block break-all font-mono text-xs select-text">
            {project.directory}
          </span>
        </div>
        {pick}
      </Flex>
      <div
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl p-3"
        style={{ background: token.colorFillQuaternary }}
      >
        <Segmented
          disabled={busy}
          value={scope}
          options={["shared", "local"].map((value) => ({ value, label: label(value) }))}
          onChange={(v) => setScope(v === "local" ? "local" : "shared")}
        />
        <code>{file}</code>
      </div>
      <div style={muted} className="text-xs">
        {text(scope)}
      </div>
      <div>
        {rows.map((r) => (
          <div
            key={r.tool}
            className="flex flex-wrap items-center gap-3 py-3"
            style={{ borderBottom: "1px solid " + token.colorBorderSecondary }}
          >
            <ToolBadge tool={r.tool} />
            <div className="min-w-36 flex-1">
              <strong>{tools[r.tool]}</strong>
              <div className="flex flex-wrap items-center gap-1 text-xs" style={muted}>
                {r.effective
                  ? t("zdx.text.sdk.effective", { version: r.effective.version })
                  : project.detected?.[r.tool]
                    ? text("detected")
                    : text("unpinned")}
                {!r.effective && project.detected?.[r.tool] && (
                  <Tag color="blue">
                    {project.detected[r.tool]?.source} · {project.detected[r.tool]?.version}
                  </Tag>
                )}
                {r.override && <Tag color="gold">{label("local")}</Tag>}
                {r.effective && (
                  <span
                    style={{
                      color:
                        r.effective.state === "notExact" ? token.colorWarningTextActive : token.colorSuccessTextActive,
                    }}
                  >
                    {label(r.effective.state)}
                  </span>
                )}
              </div>
            </div>
            {r.options.length ? (
              <Dropdown
                trigger={["click"]}
                disabled={busy}
                menu={{
                  items: r.options.map((version) => ({ key: version, label: version, disabled: r.saved === version })),
                  selectedKeys: r.saved ? [r.saved] : [],
                  onClick: ({ key }) => setEdit({ tool: r.tool, version: key }),
                }}
              >
                <Button
                  disabled={busy}
                  style={{ minWidth: 160, justifyContent: "space-between" }}
                  aria-label={t("zdx.label.sdk.chooseVersion", { tool: tools[r.tool] })}
                >
                  {r.saved ?? label("choose")}{" "}
                  <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" style={muted}>
                    <path d="M2 4L6 8L10 4" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" />
                  </svg>
                </Button>
              </Dropdown>
            ) : (
              <Flex align="center" gap={8}>
                <code>{r.saved}</code>
                <Button className="min-w-40" disabled={busy || !install} onClick={() => install?.(r.tool)}>
                  {label("add")}
                </Button>
              </Flex>
            )}
          </div>
        ))}
      </div>
      {edit && row && (
        <Modal
          open
          title={t("zdx.label.sdk.saveTitle", { tool: tools[edit.tool] })}
          okText={label("save")}
          cancelText={label("cancel")}
          onCancel={() => setEdit(undefined)}
          onOk={() => {
            save(scope, edit.tool, edit.version);
            setEdit(undefined);
          }}
        >
          <div className="flex flex-col gap-3 py-3">
            <code className="break-all">
              {project.directory}/{file}
            </code>
            <div className="flex items-center gap-3 rounded-xl p-4" style={{ background: token.colorFillQuaternary }}>
              <ToolBadge tool={edit.tool} />
              <span style={muted}>{row.saved ?? label("unset")}</span> →{" "}
              <strong style={{ color: token.colorPrimary }}>{edit.version}</strong>
            </div>
            {row.override && (
              <Alert type="warning" showIcon title={t("zdx.text.sdk.override", { version: row.override })} />
            )}
            {row.locked && <Alert type="warning" showIcon title={text("locked")} />}
            <span style={muted}>{text("project")}</span>
          </div>
        </Modal>
      )}
    </>
  );
}
