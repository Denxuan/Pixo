import Page from "@/components/Page";
import {
  ids,
  tools,
  codes,
  projectRows,
  type Connection,
  type Change,
  type Check,
  type Caller,
  type Release,
  type Plan,
  type Project,
  type Tool,
  type Update,
} from "@plugins/sdk/ui/model";

export default function Manager({ call }: { call: Caller }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const label = (key: string) => t("zdx.label.sdk." + key);
  const text = (key: string) => t("zdx.text.sdk." + key);
  const [tab, setTab] = useState("versions");
  const [tool, setTool] = useState<Tool>("java");
  const [connection, setConnection] = useState<Connection>();
  const [installed, setInstalled] = useState<Release[]>([]);
  const [remote, setRemote] = useState<Release[]>();
  const [updates, setUpdates] = useState<Update[]>();
  const [project, setProject] = useState<Project>();
  const [checks, setChecks] = useState<Check[]>();
  const [query, setQuery] = useState("");
  const [makeDefault, setMakeDefault] = useState(false);
  const [pending, setPending] = useState<{ request: Change; plan: Plan }>();
  const [bootstrap, setBootstrap] = useState(false);
  const [busy, setBusy] = useState("");
  const lock = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [limit, setLimit] = useState(40);
  const supports = (op: string) => connection?.tools?.includes("sdk_" + op);
  async function run(key: string, operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await operation();
    } catch (e) {
      setError(codes(e));
    } finally {
      lock.current = false;
      setBusy("");
    }
  }
  async function refresh() {
    const result = await call<{ items: Release[] | null }>("sdk.installed");
    setInstalled(result.items ?? []);
  }
  function connect(mode = "connect") {
    return run(mode, async () => {
      const info = await call<Connection | null>("sdk." + mode, mode === "bootstrap" ? { confirm: true } : undefined);
      if (!info) return;
      setConnection(info);
      setInstalled([]);
      setUpdates(undefined);
      setChecks(undefined);
      setProject(undefined);
      if (info.connected) await refresh();
    });
  }
  useEffect(() => {
    void connect();
  }, []);
  function plan(action: Change["action"], target: Tool, version = "") {
    const request = { action, tool: target, version, setDefault: action === "install" && makeDefault };
    void run("plan", async () => {
      const result = await call<Plan>("sdk.plan", request);
      setPending({ request, plan: result });
    });
  }
  function execute() {
    if (!pending) return;
    void run("apply", async () => {
      setPending(undefined);
      setRemote(undefined);
      await call("sdk.apply", { ...pending, confirm: true });
      setChecks(undefined);
      setUpdates(undefined);
      setNotice(text("done"));
      await refresh();
    });
  }
  const rows = installed.filter((i) => i.tool === tool);
  const releases = (remote ?? []).filter((i) => i.version.toLowerCase().includes(query.toLowerCase().trim()));
  const frame = {
    background: token.colorBgContainer,
    border: "1px solid " + token.colorBorderSecondary,
    borderRadius: 14,
  };
  const muted = { color: token.colorTextSecondary };
  const warning = error && (
    <Alert showIcon type="error" title={t("zdx.text.sdk.errors." + error, { defaultValue: text("failed") })} />
  );
  const busyBar = busy && (
    <div role="status" className="flex items-center gap-2 text-sm" style={muted}>
      <Spin size="small" />
      {text(busy === "apply" ? "applying" : busy === "bootstrap" ? "downloading" : "loading")}
    </div>
  );
  const choose = (
    <Button disabled={!!busy} onClick={() => void connect("select")}>
      {label("select")}
    </Button>
  );
  const reset = (
    <Button disabled={!!busy} onClick={() => void connect("reset")}>
      {label("reset")}
    </Button>
  );
  const empty = <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text("empty")} />;
  return (
    <Page
      title={label("title")}
      fill
      extra={
        <Flex gap={8} align="center">
          {connection?.connected && <Tag color="success">SDK {connection.version}</Tag>}
          <Button disabled={!!busy} onClick={() => void connect()}>
            {label("refresh")}
          </Button>
        </Flex>
      }
    >
      <div className="mx-auto flex min-h-0 w-full max-w-[1100px] flex-1 flex-col gap-3 overflow-auto">
        {remote === undefined && (
          <>
            {warning}
            {busyBar}
          </>
        )}
        {notice && <Alert showIcon type="success" title={notice} />}
        {!connection?.connected ? (
          <div style={frame} className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <Typography.Title level={4}>{label("link")}</Typography.Title>
            <Typography.Text type="secondary" className="max-w-lg">
              {text("setup")}
            </Typography.Text>
            <Flex gap={8} wrap justify="center">
              {connection && !connection.custom && (
                <Button type="primary" disabled={!!busy} onClick={() => setBootstrap(true)}>
                  {label("bootstrap")}
                </Button>
              )}
              {choose}
              {(connection?.custom || error) && reset}
            </Flex>
          </div>
        ) : (
          <>
            <div className="shrink-0 overflow-x-auto">
              <Segmented
                disabled={!!busy}
                options={["versions", "updates", "project", "doctor", "settings"].map((value) => ({
                  value,
                  label: label(value),
                }))}
                value={tab}
                onChange={(value) => {
                  setTab(value);
                  setNotice("");
                  setError("");
                }}
              />
            </div>
            {tab === "versions" ? (
              <div className="flex min-h-0 flex-1 overflow-hidden max-sm:flex-col" style={frame}>
                <div
                  className="flex w-48 shrink-0 flex-col gap-1 overflow-auto p-2 max-sm:w-auto max-sm:flex-row"
                  style={{ background: token.colorFillQuaternary }}
                >
                  {ids.map((id) => {
                    const current = installed.find((i) => i.tool === id && i.current);
                    return (
                      <button
                        type="button"
                        key={id}
                        disabled={!!busy}
                        aria-pressed={tool === id}
                        className="flex shrink-0 cursor-pointer flex-col gap-1 rounded-lg border-none px-3 py-2 text-left text-sm"
                        style={{
                          background: tool === id ? token.colorPrimaryBg : "transparent",
                          color: tool === id ? token.colorPrimary : token.colorText,
                        }}
                        onClick={() => setTool(id)}
                      >
                        <strong>{tools[id]}</strong>
                        <span className="max-w-full truncate text-xs" style={muted}>
                          {current?.version ?? label("noDefault")}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="min-w-0 flex-1 overflow-auto p-5">
                  <Flex justify="space-between" align="center" gap={12} wrap>
                    <div>
                      <Typography.Title level={4} style={{ margin: 0 }}>
                        {tools[tool]}
                      </Typography.Title>
                      <Typography.Text type="secondary">
                        {t("zdx.text.sdk.count", { total: rows.length })}
                      </Typography.Text>
                    </div>
                    <Button
                      type="primary"
                      disabled={!!busy || !supports("available_versions")}
                      onClick={() =>
                        void run("available", async () => {
                          setRemote([]);
                          setLimit(40);
                          setQuery("");
                          setMakeDefault(false);
                          const result = await call<{ items: Release[] | null }>("sdk.available", { tool });
                          setRemote(result.items ?? []);
                        })
                      }
                    >
                      {label("add")}
                    </Button>
                  </Flex>
                  {!rows.length && !busy && empty}
                  {rows.map((item) => (
                    <div
                      className="mt-4 flex flex-col gap-2 rounded-xl p-4"
                      key={item.version}
                      style={{
                        border: "1px solid " + (item.current ? token.colorPrimaryBorder : token.colorBorderSecondary),
                      }}
                    >
                      <Flex align="center" gap={8} wrap>
                        <strong className="break-all font-mono text-base">{item.version}</strong>
                        {item.current && <Tag color="blue">{label("default")}</Tag>}
                        {!item.managed && <Tag>{label("external")}</Tag>}
                        <div className="ml-auto flex flex-wrap gap-2">
                          {!item.current && (
                            <Button
                              size="small"
                              disabled={!!busy || !supports("set_default")}
                              onClick={() => plan("set_default", tool, item.version)}
                            >
                              {label("set_default")}
                            </Button>
                          )}
                          <Button
                            size="small"
                            type="text"
                            danger
                            disabled={!!busy || !supports("uninstall")}
                            onClick={() => plan("uninstall", tool, item.version)}
                          >
                            {label("uninstall")}
                          </Button>
                        </div>
                      </Flex>
                      <Typography.Text type="secondary" className="break-all font-mono text-xs select-text">
                        {item.path}
                      </Typography.Text>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5" style={frame}>
                <Typography.Text type="secondary">{text(tab)}</Typography.Text>
                {tab === "updates" && (
                  <>
                    <Button
                      className="self-start"
                      type="primary"
                      disabled={!!busy || !supports("check_updates")}
                      onClick={() =>
                        void run("updates", async () =>
                          setUpdates((await call<{ items: Update[] }>("sdk.updates")).items ?? []),
                        )
                      }
                    >
                      {label("check")}
                    </Button>
                    {updates?.length === 0 && empty}
                    {updates?.map((u) => (
                      <Flex key={u.tool} gap={12} wrap align="center">
                        <strong>{tools[u.tool]}</strong>
                        <span>
                          {u.current || label("noDefault")} → {u.latest}
                        </span>
                        {u.available ? (
                          <Button disabled={!!busy || !supports("update")} onClick={() => plan("update", u.tool)}>
                            {label("update")}
                          </Button>
                        ) : (
                          <Tag color="green">{label("latest")}</Tag>
                        )}
                      </Flex>
                    ))}
                  </>
                )}
                {tab === "project" && (
                  <>
                    <Button
                      type="primary"
                      className="self-start"
                      disabled={!!busy || !supports("project_versions")}
                      onClick={() =>
                        void run("project", async () => {
                          const result = await call<Project | null>("sdk.project");
                          if (result) setProject(result);
                        })
                      }
                    >
                      {label("chooseProject")}
                    </Button>
                    {project &&
                      (project.found ? (
                        <>
                          <Typography.Text className="break-all select-text">{project.file}</Typography.Text>
                          {projectRows(project, installed).map((r) => (
                            <Flex key={r.tool} align="center" gap={12} wrap>
                              <strong>{tools[r.tool]}</strong>
                              <span>{r.version}</span>
                              <Tag>{label(r.state)}</Tag>
                            </Flex>
                          ))}
                        </>
                      ) : (
                        <Empty description={text("noProject")} />
                      ))}
                  </>
                )}
                {tab === "doctor" && (
                  <>
                    <Button
                      type="primary"
                      className="self-start"
                      disabled={!!busy || !supports("doctor")}
                      onClick={() =>
                        void run("doctor", async () =>
                          setChecks((await call<{ checks: Check[] }>("sdk.doctor")).checks),
                        )
                      }
                    >
                      {label("inspect")}
                    </Button>
                    {checks?.map((check, i) => (
                      <Flex key={i} align="center" wrap gap={8}>
                        <Tag color={check.status === "ok" ? "green" : check.status === "error" ? "red" : "orange"}>
                          {label(check.status === "ok" ? "ok" : check.status === "error" ? "issue" : "warning")}
                        </Tag>
                        <strong>
                          {check.name === "sdk_home"
                            ? "SDK_HOME"
                            : check.name === "state"
                              ? label("state")
                              : t("zdx.label.sdk.toolCheck", {
                                  tool: tools[check.name.split("_")[0] as Tool] ?? check.name,
                                })}
                        </strong>
                        <span className="break-all font-mono text-xs select-text" style={muted}>
                          {check.path ?? text("repair")}
                        </span>
                      </Flex>
                    ))}
                  </>
                )}
                {tab === "settings" && (
                  <>
                    <Typography.Text strong className="break-all select-text">
                      {connection.path}
                    </Typography.Text>
                    <Flex gap={8} wrap>
                      {choose}
                      {reset}
                    </Flex>
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <Drawer
        open={remote !== undefined}
        title={t("zdx.label.sdk.available", { tool: tools[tool] })}
        size="min(460px,95vw)"
        onClose={() => {
          if (!busy) {
            setRemote(undefined);
            setError("");
          }
        }}
      >
        <Flex vertical gap={12}>
          {warning}
          {busyBar}
          <Input
            allowClear
            placeholder={t("zdx.placeholder.sdk.search")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(40);
            }}
          />
          <Checkbox checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)}>
            {label("makeDefault")}
          </Checkbox>
          {!busy && !error && !releases.length && empty}
          {releases.slice(0, limit).map((r) => (
            <Flex key={r.version} align="center" gap={8} wrap>
              <strong className="break-all font-mono">{r.version}</strong>
              {r.lts && <Tag color="green">LTS</Tag>}
              <Button
                className="ml-auto"
                disabled={!!busy || r.installed || !supports("install")}
                onClick={() => plan("install", tool, r.version)}
              >
                {label(r.installed ? "installed" : "install")}
              </Button>
            </Flex>
          ))}
          {limit < releases.length && <Button onClick={() => setLimit(limit + 40)}>{label("more")}</Button>}
        </Flex>
      </Drawer>
      <Modal
        centered
        open={!!pending}
        title={pending && label(pending.request.action)}
        okText={label("confirm")}
        cancelText={label("cancel")}
        okButtonProps={{ danger: pending?.request.action === "uninstall" }}
        onOk={execute}
        onCancel={() => setPending(undefined)}
      >
        {pending && (
          <Flex vertical gap={10}>
            <Typography.Text strong>
              {tools[pending.plan.tool]} · {pending.plan.version}
            </Typography.Text>
            {pending.plan.path && <Typography.Text className="break-all">{pending.plan.path}</Typography.Text>}
            <Typography.Text>{text(pending.request.action)}</Typography.Text>
            {pending.request.setDefault && <Typography.Text>{label("makeDefault")}</Typography.Text>}
          </Flex>
        )}
      </Modal>
      <Modal
        centered
        open={bootstrap}
        title={label("bootstrap")}
        okText={label("confirm")}
        cancelText={label("cancel")}
        onCancel={() => setBootstrap(false)}
        onOk={() => {
          setBootstrap(false);
          void connect("bootstrap");
        }}
      >
        {text("downloadHint")}
      </Modal>
    </Page>
  );
}
