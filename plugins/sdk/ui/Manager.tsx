import ProjectSwitcher from "@plugins/sdk/ui/ProjectSwitcher";
import Transfer from "@plugins/sdk/ui/Transfer";
import Preferences from "@plugins/sdk/ui/Preferences";
import StoragePanel from "@plugins/sdk/ui/StoragePanel";
import {
  finishOptions,
  missing,
  reviewSteps,
  restore,
  applyStep,
  type DiskRow,
  type Step,
  type Review,
} from "@plugins/sdk/ui/workflows";
import ProjectEditor from "@plugins/sdk/ui/ProjectEditor";
import ToolBadge from "@plugins/sdk/ui/ToolBadge";
import { Page } from "@pixo/plugin-sdk";
import {
  ids,
  tools,
  codes,
  checkUpdates,
  filterReleases,
  type Connection,
  type Change,
  type Check,
  type Caller,
  type Release,
  type Plan,
  type Workspace,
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
  const [project, setProject] = useState<Workspace>();
  const [folders, setFolders] = useState<string[]>([]);
  const [batch, setBatch] = useState<Review[]>([]);
  const [migration, importRows] = useState<Release[]>();
  const [defaults, includeDefaults] = useState(false);
  const [stage, setStage] = useState("");
  const [diskRows, setDiskRows] = useState<DiskRow[]>();
  const [checks, setChecks] = useState<Check[]>();
  const [query, setQuery] = useState("");
  const [ltsOnly, setLtsOnly] = useState(false);
  const [hideInstalled, setHideInstalled] = useState(false);
  const [justInstalled, setJustInstalled] = useState<Plan>();
  const [makeDefault, setMakeDefault] = useState(false);
  const [pending, setPending] = useState<{ request: Change; plan: Plan; followUp?: boolean }>();
  const [finish, setFinish] = useState<ReturnType<typeof finishOptions>>();
  const [bootstrap, setBootstrap] = useState(false);
  const [busy, setBusy] = useState("");
  const lock = useRef(false);
  const reads = useRef(new Map<string, symbol>());
  const [loading, setLoading] = useState<string[]>([]);
  function invalidateReads() {
    reads.current.clear();
    setDiskRows(undefined);
    setLoading([]);
    setRemote(undefined);
  }
  async function queryData<T>(key: string, read: () => Promise<T>, commit: (data: T) => void) {
    if (reads.current.has(key)) return;
    const ticket = Symbol(key);
    reads.current.set(key, ticket);
    setLoading([...reads.current.keys()]);
    setError("");
    try {
      const data = await read();
      if (reads.current.get(key) === ticket) commit(data);
    } catch (e) {
      if (reads.current.get(key) === ticket) setError(codes(e));
    } finally {
      if (reads.current.get(key) === ticket) {
        reads.current.delete(key);
        setLoading([...reads.current.keys()]);
      }
    }
  }
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [limit, setLimit] = useState(40);
  const supports = (op: string) => connection?.tools?.includes("sdk_" + op);
  const tasks = project ? missing(project, installed) : [];
  function review(steps: Step[], exact = false) {
    void run("plan", async () => {
      const plans = await reviewSteps(call, steps, installed, exact);
      if (!plans.length) setNotice(text("complete"));
      setBatch(plans);
    });
  }
  function executeBatch() {
    void run("batch", async () => {
      setBatch([]);
      let completed = 0;
      try {
        for (const item of batch) {
          setStage(
            t("zdx.text.sdk.stage", {
              index: completed + 1,
              total: batch.length,
              tool: tools[item.plan.tool],
              version: item.plan.version,
            }),
          );
          await applyStep(call, item);
          completed++;
        }
        setNotice(text("done"));
      } catch (e) {
        setStage(
          t("zdx.text.sdk.interrupted", { total: batch.length, completed, tool: tools[batch[completed].plan.tool] }),
        );
        throw e;
      } finally {
        if (completed === batch.length) setStage("");

        setUpdates(undefined);
        setChecks(undefined);
        await refresh();
      }
    });
  }
  async function run(key: string, operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    if (["connect", "reset", "select", "apply", "batch", "bootstrap"].includes(key)) invalidateReads();
    setBusy(key);
    setError("");
    setStage("");
    setNotice("");
    if (key !== "plan") setJustInstalled(undefined);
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
    return result.items ?? [];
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
      if (info.connected) {
        await refresh();
        setFolders(await call<string[]>("sdk.folders"));
      }
    });
  }
  useEffect(() => {
    void connect();
  }, []);
  const finishSupported = !!supports("finish_update");
  function plan(action: Change["action"], target: Tool, version = "") {
    if (action === "set_default") {
      const options = finishOptions(finishSupported, installed, target, version, project);
      if (options) {
        setFinish(options);
        return;
      }
    }
    const followUp =
      action === "install" &&
      remote !== undefined &&
      makeDefault &&
      finishSupported &&
      target !== "rust" &&
      installed.some((i) => i.tool === target && i.current && i.managed);
    const request = {
      action,
      tool: target,
      version,
      setDefault: action === "install" && remote !== undefined && makeDefault && !followUp,
    };
    void run("plan", async () => {
      const result = await call<Plan>("sdk.plan", request);
      if (tab === "updates" && version && result.version !== version) throw { code: "expired" };
      setPending({ request, plan: result, followUp });
    });
  }
  function execute() {
    if (!pending) return;
    void run("apply", async () => {
      setPending(undefined);
      setRemote(undefined);
      try {
        await call("sdk.apply", { ...pending, confirm: true });
      } catch (e) {
        if (pending.request.action === "finish_update") {
          await refresh();
          setUpdates(undefined);
          throw { code: "finish_failed" };
        }
        throw e;
      }
      setChecks(undefined);
      setUpdates(undefined);
      setNotice(text("done"));
      const latest = await refresh();
      if (
        (pending.followUp || tab === "updates") &&
        finishSupported &&
        ["install", "update"].includes(pending.request.action)
      ) {
        setFinish(finishOptions(finishSupported, latest, pending.plan.tool, pending.plan.version, project));
      }
      if (tab === "updates" && ["install", "update", "set_default"].includes(pending.request.action))
        setJustInstalled(pending.plan);
    });
  }
  function available(tool: Tool) {
    setTool(tool);
    setRemote([]);
    setLimit(40);
    setQuery("");
    setMakeDefault(false);
    setLtsOnly(false);
    setHideInstalled(false);
    void queryData(
      "available",
      () => call<{ items: Release[] | null }>("sdk.available", { tool }),
      (result) => setRemote(result.items ?? []),
    );
  }
  const rows = installed.filter((i) => i.tool === tool).sort((a, b) => Number(b.current) - Number(a.current));
  const releases = filterReleases(remote ?? [], query, ltsOnly, hideInstalled);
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
      {text(busy === "apply" || busy === "batch" ? "applying" : busy === "bootstrap" ? "downloading" : "loading")}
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
          <Button
            disabled={!!busy}
            onClick={() => {
              if (tab === "project" && project) {
                void run("refresh", async () => {
                  await refresh();
                  setProject(await call<Workspace>("sdk.refresh_project", { revision: project.revision }));
                });
              } else void connect();
            }}
          >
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
        {stage && <Typography.Text>{stage}</Typography.Text>}
        {(busy === "apply" || busy === "batch") && <Transfer call={call} />}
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
                block
                size="large"
                className="min-w-[570px]"
                options={["versions", "project", "updates", "storage", "doctor", "settings"].map((value) => ({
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
                  className="flex w-52 shrink-0 flex-col gap-1 overflow-auto p-2 max-sm:w-auto max-sm:flex-row"
                  style={{ background: token.colorFillQuaternary }}
                >
                  {ids.map((id) => {
                    const current = installed.find((i) => i.tool === id && i.current);
                    return (
                      <button
                        type="button"
                        key={id}
                        aria-pressed={tool === id}
                        className="flex shrink-0 cursor-pointer items-center gap-3 rounded-xl border-none px-3 py-3 text-left text-sm transition-colors hover:brightness-95"
                        style={{
                          background: tool === id ? token.colorBgContainer : "transparent",
                          boxShadow: tool === id ? token.boxShadowTertiary : undefined,
                          color: tool === id ? token.colorPrimary : token.colorText,
                        }}
                        onClick={() => setTool(id)}
                      >
                        <ToolBadge tool={id} />
                        <div className="flex min-w-0 flex-col gap-1">
                          <strong>{tools[id]}</strong>
                          <span className="max-w-full truncate text-xs" style={muted}>
                            {current?.version ?? label("noDefault")}
                          </span>
                        </div>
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
                      onClick={() => available(tool)}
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
                        background: item.current ? token.colorPrimaryBg : undefined,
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
                {tab !== "project" && <Typography.Text type="secondary">{text(tab)}</Typography.Text>}
                {tab === "updates" && (
                  <>
                    {!finishSupported && <Alert type="info" showIcon title={text("legacySDK")} />}
                    <Button
                      className="self-start"
                      type="primary"
                      loading={loading.includes("updates")}
                      disabled={!supports("check_updates") || !!busy}
                      onClick={() => void queryData("updates", () => checkUpdates(call), setUpdates)}
                    >
                      {label("check")}
                    </Button>
                    {justInstalled && (
                      <Flex wrap align="center" gap={10}>
                        <ToolBadge tool={justInstalled.tool} />
                        <strong>
                          {tools[justInstalled.tool]} · {justInstalled.version}
                        </strong>
                        <Tag color="green">{label("installed")}</Tag>
                        {!installed.some(
                          (i) => i.tool === justInstalled.tool && i.version === justInstalled.version && i.current,
                        ) && (
                          <Button
                            disabled={!!busy || !supports("set_default")}
                            onClick={() => plan("set_default", justInstalled.tool, justInstalled.version)}
                          >
                            {label("set_default")}
                          </Button>
                        )}
                        {installed.some(
                          (i) => i.tool === justInstalled.tool && i.version !== justInstalled.version && i.managed,
                        ) && (
                          <Button disabled={!!busy} onClick={() => setTab("storage")}>
                            {label("reviewOld")}
                          </Button>
                        )}
                      </Flex>
                    )}
                    {updates?.length === 0 && empty}
                    {updates?.map((u) => (
                      <Flex
                        key={u.tool + u.current}
                        gap={12}
                        wrap
                        align="center"
                        className="rounded-xl p-3"
                        style={{ background: token.colorFillQuaternary }}
                      >
                        <ToolBadge tool={u.tool} />
                        <strong>{tools[u.tool]}</strong>
                        {u.lts && <Tag color="green">LTS</Tag>}
                        <span>
                          {u.current || label("noDefault")} {u.current !== u.latest && <>→ {u.latest}</>}
                        </span>
                        <div className="flex-1" />
                        {u.unknown ? (
                          <Tag color="warning">{label("unknown")}</Tag>
                        ) : u.alreadyInstalled ? (
                          <Flex align="center" gap={8} wrap>
                            <Tag color="green">{label("installed")}</Tag>
                            <Button
                              disabled={!!busy || !supports("set_default")}
                              onClick={() => plan("set_default", u.tool, u.latest)}
                            >
                              {label("set_default")}
                            </Button>
                          </Flex>
                        ) : u.available ? (
                          <Button
                            disabled={!!busy || !supports(u.lts ? "install" : "update")}
                            onClick={() => (u.lts ? plan("install", u.tool, u.latest) : plan("update", u.tool))}
                          >
                            {label("update")}
                          </Button>
                        ) : (
                          <Tag color="green">{label("latest")}</Tag>
                        )}
                      </Flex>
                    ))}
                  </>
                )}
                {tab === "storage" && (
                  <StoragePanel
                    rows={diskRows}
                    scanning={loading.includes("disk")}
                    scan={() =>
                      void queryData(
                        "disk",
                        () => call<DiskRow[]>("sdk.disk"),
                        (data) => setDiskRows(data.sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0))),
                      )
                    }
                    busy={!!busy}
                    project={project}
                    review={review}
                  />
                )}
                {tab === "project" && (
                  <>
                    {(project || folders.length > 0) && (
                      <Flex wrap align="center" gap={8}>
                        <ProjectSwitcher
                          folders={folders}
                          project={project}
                          call={call}
                          run={run}
                          busy={!!busy}
                          onChange={setFolders}
                          open={async (value) => {
                            setProject(value);
                            await refresh();
                          }}
                        />
                        {project && (
                          <>
                            <Button
                              className="ml-auto"
                              type="primary"
                              disabled={!!busy || !tasks.length || !supports("install")}
                              onClick={() => review(tasks)}
                            >
                              {t("zdx.label.sdk.fill", { total: tasks.length })}
                            </Button>
                          </>
                        )}
                      </Flex>
                    )}
                    <ProjectEditor
                      key={project?.directory}
                      project={project}
                      installed={installed}
                      busy={!!busy || !supports("project_versions")}
                      install={supports("available_versions") ? available : undefined}
                      choose={() =>
                        void run("project", async () => {
                          const result = await call<Workspace | null>("sdk.project");
                          if (result) {
                            setProject(result);
                            await refresh();
                          }
                        })
                      }
                      save={(scope, tool, version) =>
                        void run("save", async () => {
                          const result = await call<Workspace>("sdk.save_project", {
                            revision: project?.revision,
                            scope,
                            tool,
                            version,
                            confirm: true,
                          });
                          setProject(result);
                          setNotice(text("saved"));
                        })
                      }
                    />
                  </>
                )}
                {tab === "doctor" && (
                  <>
                    <Button
                      type="primary"
                      className="self-start"
                      loading={loading.includes("doctor")}
                      disabled={!supports("doctor")}
                      onClick={() =>
                        void queryData(
                          "doctor",
                          () => call<{ checks: Check[] }>("sdk.doctor"),
                          (data) => setChecks(data.checks),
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
                    <Preferences
                      call={call}
                      run={run}
                      busy={!!busy}
                      restore={(data) => {
                        includeDefaults(false);
                        importRows(data);
                      }}
                    />
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <Modal
        open={!!migration}
        title={label("import")}
        okText={label("review")}
        cancelText={label("cancel")}
        onCancel={() => importRows(undefined)}
        onOk={() => {
          if (migration) review(restore(migration, installed, defaults), true);
          importRows(undefined);
        }}
      >
        <Flex vertical gap={10}>
          <Typography.Text type="secondary">{text("importHint")}</Typography.Text>
          <div className="max-h-64 overflow-auto">
            {migration?.map((r, i) => (
              <Flex key={i} gap={8} align="center" className="py-1">
                <ToolBadge tool={r.tool} />
                {tools[r.tool]} · {r.version}
                {r.current && <Tag>{label("default")}</Tag>}
              </Flex>
            ))}
          </div>
          <Checkbox checked={defaults} onChange={(e) => includeDefaults(e.target.checked)}>
            {label("restoreDefaults")}
          </Checkbox>
        </Flex>
      </Modal>
      <Modal
        open={batch.length > 0}
        title={label("review")}
        onCancel={() => setBatch([])}
        okText={label("confirm")}
        cancelText={label("cancel")}
        okButtonProps={{ danger: batch.some((i) => i.request.cleanup) }}
        onOk={executeBatch}
      >
        <Flex vertical gap={12}>
          <Alert
            showIcon
            type={batch.some((i) => i.request.cleanup) ? "warning" : "info"}
            title={text(batch.some((i) => i.request.cleanup) ? "cleanupRisk" : "batchHint")}
          />
          <div className="max-h-80 overflow-auto">
            {batch.map(({ request, plan }, i) => (
              <div key={i} className="py-2">
                <Flex gap={8} align="center" wrap>
                  <ToolBadge tool={plan.tool} />
                  <strong>{tools[plan.tool]}</strong>
                  <Tag>{label(request.action)}</Tag>
                  {request.version !== plan.version && <span>{request.version} → </span>}
                  {plan.version}
                </Flex>
                <Typography.Text type="secondary" className="break-all font-mono text-xs">
                  {plan.path}
                </Typography.Text>
              </div>
            ))}
          </div>
        </Flex>
      </Modal>
      <Drawer
        open={remote !== undefined}
        title={t("zdx.label.sdk.available", { tool: tools[tool] })}
        size="min(460px,95vw)"
        onClose={() => {
          if (!busy) {
            reads.current.delete("available");
            setLoading([...reads.current.keys()]);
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
          <Flex wrap align="center" gap={12}>
            {remote?.some((r) => r.lts) && (
              <Checkbox
                checked={ltsOnly}
                onChange={(e) => {
                  setLtsOnly(e.target.checked);
                  setLimit(40);
                }}
              >
                {label("ltsOnly")}
              </Checkbox>
            )}
            <Checkbox
              checked={hideInstalled}
              onChange={(e) => {
                setHideInstalled(e.target.checked);
                setLimit(40);
              }}
            >
              {label("hideInstalled")}
            </Checkbox>
            <Typography.Text type="secondary">{t("zdx.text.sdk.results", { total: releases.length })}</Typography.Text>
          </Flex>
          <Checkbox checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)}>
            {label("makeDefault")}
          </Checkbox>
          {loading.includes("available") ? <Spin /> : !busy && !error && !releases.length && empty}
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
      {finish && (
        <Modal
          open
          title={label("finish_update")}
          okText={label("review")}
          cancelText={label("cancel")}
          onCancel={() => setFinish(undefined)}
          onOk={() => {
            const { tool, version, previous, migrate, prune } = finish;
            setFinish(undefined);
            void run("plan", async () => {
              const request: Change = {
                action: "finish_update",
                tool,
                version,
                previous,
                migrate,
                prune,
                setDefault: true,
              };
              const result = await call<Plan>("sdk.plan", request);
              if (result.version !== version || result.tool !== tool) throw { code: "expired" };
              setPending({ request, plan: result });
            });
          }}
        >
          <Flex vertical gap={12}>
            <Flex align="center" gap={10}>
              <ToolBadge tool={finish.tool} />
              <strong>
                {tools[finish.tool]} · {finish.previous} → {finish.version}
              </strong>
            </Flex>
            <Typography.Text type="secondary">{text("finish_update")}</Typography.Text>
            {(finish.tool === "nodejs" || finish.tool === "maven") && (
              <Checkbox checked={finish.migrate} onChange={(e) => setFinish({ ...finish, migrate: e.target.checked })}>
                {text("move_" + finish.tool)}
              </Checkbox>
            )}
            <Checkbox
              disabled={!finish.canPrune}
              checked={finish.prune}
              onChange={(e) => setFinish({ ...finish, prune: e.target.checked })}
            >
              {t("zdx.label.sdk.prune", { version: finish.previous })}
            </Checkbox>
            {!finish.canPrune && <Typography.Text type="secondary">{text("keepOld")}</Typography.Text>}
            {finish.prune && <Alert showIcon type="warning" title={text("cleanupRisk")} />}
          </Flex>
        </Modal>
      )}
      <Modal
        centered
        open={!!pending}
        title={pending && label(pending.request.action)}
        okText={label("confirm")}
        cancelText={label("cancel")}
        okButtonProps={{ danger: pending?.request.action === "uninstall" || pending?.request.prune }}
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
            {pending.request.migrate && <Typography.Text>{text("move_" + pending.request.tool)}</Typography.Text>}
            {pending.request.prune && (
              <Alert showIcon type="warning" title={t("zdx.label.sdk.prune", { version: pending.request.previous })} />
            )}
            {pending.followUp && <Typography.Text>{text("afterInstall")}</Typography.Text>}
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
