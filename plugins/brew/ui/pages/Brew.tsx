import { openUrl } from "@tauri-apps/plugin-opener";
import { listen } from "@tauri-apps/api/event";

import {
  BrewRequestError,
  brewCached,
  brewCheckUpdates,
  brewInstall,
  brewOpen,
  brewPin,
  brewSearch,
  brewSetEnabled,
  brewSnapshot,
  brewUninstall,
  brewUpgrade,
  brewUpgradeAll,
} from "@plugins/brew/ui/api";
import Page from "@/components/Page";
import ToolState, { StatusDot } from "@/components/ToolState";
import { useHostOs } from "@/hooks/useHostOs";
import type { BrewFilter, BrewPackage, BrewSearchHit, BrewView } from "@plugins/brew/ui/types";
import { allowsKind } from "@plugins/brew/ui/list";
import { dependencyTree, type BrewTreeNode } from "@plugins/brew/ui/tree";
import { brewErrorText } from "@plugins/brew/ui/message";
import { isDesktop } from "@/utils/desktop";
import { confirmToolChange } from "@/utils/toolToggle";
import { brewToggle } from "@plugins/brew/ui/toggle";

export default function BrewPage() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const hostOs = useHostOs();
  const [view, setView] = useState<BrewView | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<BrewFilter>("all");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<BrewSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [acting, setActing] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const prompt = t("zdx.text.brew.passwordPrompt");
  const target = (location.state as { package?: string } | null)?.package ?? "";

  const checkAfterEnable = useRef(false);

  async function loadAndCheck(alive: () => boolean = () => true) {
    try {
      const next = await brewSnapshot();
      if (alive()) setView(next);
      if (!next.status.enabled || next.status.missing || next.status.busy) return;
      const checked = await brewCheckUpdates();
      if (!alive()) return;
      setError("");
      setView(checked);
    } catch (caught: unknown) {
      if (!alive()) return;
      const request = caught instanceof BrewRequestError ? caught : null;
      if (request?.code !== "busy" && request?.code !== "disabled") {
        setError(request ? brewErrorText(t, request) : t("zdx.text.brew.error.unknown"));
      }
      const cached = await brewCached().catch(() => null);
      if (alive() && cached) setView(cached);
    }
  }

  useEffect(() => {
    if (hostOs && hostOs !== "macos") navigate("/", { replace: true });
  }, [hostOs, navigate]);

  useEffect(() => {
    if (!isDesktop() || hostOs !== "macos") return;
    let alive = true;
    void loadAndCheck(() => alive);
    return () => {
      alive = false;
    };
  }, [hostOs]);

  useEffect(() => {
    if (!isDesktop() || hostOs !== "macos") return;
    let stop: (() => void) | undefined;
    let disposed = false;
    void listen("brew://snapshot", () => {
      void brewCached().then((next) => {
        setView(next);
        if (!checkAfterEnable.current) return;
        if (!next.status.enabled || next.status.missing) {
          checkAfterEnable.current = false;
          return;
        }
        if (next.status.busy) return;
        checkAfterEnable.current = false;
        void brewCheckUpdates().then(setView).catch((caught: unknown) => {
          const request = caught instanceof BrewRequestError ? caught : null;
          if (request?.code !== "busy") {
            setError(request ? brewErrorText(t, request) : t("zdx.text.brew.error.unknown"));
          }
        });
      }).catch(() => undefined);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, [hostOs, t]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed || !view?.status.enabled || view.status.missing) {
      setHits([]);
      setSearching(false);
      setSearchError("");
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      setSearching(true);
      setSearchError("");
      void brewSearch(trimmed)
        .then((rows) => {
          if (alive) setHits(rows);
        })
        .catch((caught: unknown) => {
          if (!alive) return;
          setHits([]);
          setSearchError(caught instanceof BrewRequestError ? brewErrorText(t, caught) : t("zdx.text.brew.error.unknown"));
        })
        .finally(() => {
          if (alive) setSearching(false);
        });
    }, 300);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [query, t, view?.status.enabled, view?.status.missing]);

  useEffect(() => {
    if (!target || !view) return;
    setCollapsed({});
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(`brew-${target}`)?.scrollIntoView({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [target, view]);

  async function run(action: () => Promise<BrewView>) {
    setActing(true);
    setError("");
    try {
      setView(await action());
    } catch (caught) {
      setError(caught instanceof BrewRequestError ? brewErrorText(t, caught) : t("zdx.text.brew.error.unknown"));
      const cached = await brewCached().catch(() => null);
      if (cached) setView(cached);
    } finally {
      setActing(false);
    }
  }

  if (!isDesktop()) {
    return <Page title={t("zdx.label.brew.title")} description={t("zdx.text.brew.desktopOnly")}><Alert type="info" showIcon message={t("zdx.text.brew.desktopOnly")} /></Page>;
  }
  if (hostOs && hostOs !== "macos") {
    return null;
  }
  if (!view || hostOs === null) {
    return (
      <Page title={t("zdx.label.brew.title")} description={t("zdx.text.brew.description")}>
        <ToolState loading description={t("zdx.text.app.opening")} />
      </Page>
    );
  }
  if (!view.status.enabled) {
    return (
      <Page title={t("zdx.label.brew.title")} description={t("zdx.text.brew.description")}>
        <ToolState
          description={t("zdx.text.brew.disabled")}
          action={<Button type="primary" onClick={() => confirmToolChange(t, brewToggle, true, async () => { checkAfterEnable.current = true; await brewSetEnabled(true); })}>{t("zdx.label.brew.enable")}</Button>}
        />
      </Page>
    );
  }

  const busy = acting || view.status.busy;
  const updatable = view.packages.filter((item) => item.updatable);
  const selfUpdating = view.packages.filter((item) => item.selfUpdating);
  const tree = dependencyTree(view.packages, filter, query);
  const visibleHits = hits.filter((item) => allowsKind(filter, item.kind));
  const installedHits = view.packages.filter((item) => allowsKind(filter, item.kind) && (!query.trim() || `${item.name} ${item.displayName}`.toLowerCase().includes(query.trim().toLowerCase())));
  const phaseKey = `zdx.text.brew.phase.${view.status.phase}`;
  const phaseText = t(phaseKey);
  const checked = view.status.checkedAt
    ? t("zdx.text.brew.checkedAt", { time: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(view.status.checkedAt) })
    : "";

  return (
    <Page
      title={t("zdx.label.brew.title")}
      description={t("zdx.text.brew.description")}
      extra={view.status.missing ? undefined : (
        <>
          {phaseText !== phaseKey && <StatusDot tone="busy" label={phaseText} />}
          <Button onClick={() => void run(brewCheckUpdates)} loading={view.status.phase === "checking"} disabled={busy}>{t("zdx.label.brew.check")}</Button>
          <Dropdown
            trigger={["click"]}
            menu={{
              items: [{ key: "disable", label: t("zdx.label.brew.disable") }],
              onClick: () => confirmToolChange(t, brewToggle, false, async () => { await brewSetEnabled(false); }),
            }}
          >
            <Button aria-label={t("zdx.label.nav.moreActions")} icon={<EllipsisOutlined />} />
          </Dropdown>
        </>
      )}
    >
      <Flex vertical gap={20}>
        {error && <Alert type="error" showIcon message={error} />}
        {view.status.missing && (
          <Alert
            type="warning"
            showIcon
            message={t("zdx.text.brew.missing")}
            description={t("zdx.text.brew.missingHelp")}
            action={<Button onClick={() => void openUrl("https://brew.sh")}>{t("zdx.label.brew.installDocs")}</Button>}
          />
        )}
        {!view.status.missing && (
          <>
            <section aria-label={t("zdx.label.brew.updatable")}>
              <Flex justify="space-between" align="center" gap={12} className="mb-2">
                <Flex align="center" gap={8}>
                  <Typography.Title level={5} style={{ margin: 0 }}>{t("zdx.label.brew.updatable")}</Typography.Title>
                  <Typography.Text type="secondary">{updatable.length}</Typography.Text>
                </Flex>
                <Button type="primary" loading={view.status.phase === "upgrading"} disabled={busy || updatable.length === 0} onClick={() => confirmAll(t, () => run(() => brewUpgradeAll(prompt)))}>{t("zdx.label.brew.updateAll")}</Button>
              </Flex>
              {updatable.length === 0 && <Typography.Text type="secondary">{t("zdx.text.brew.emptyUpdatable")}</Typography.Text>}
              <Flex vertical gap={8}>
                {updatable.map((item) => (
                  <PackageRow key={item.id} item={item} active={item.id === target} busy={busy} t={t} onUpdate={() => void run(() => brewUpgrade(item.kind, item.name, prompt))} />
                ))}
              </Flex>
            </section>
            {selfUpdating.length > 0 && (
              <section aria-label={t("zdx.label.brew.selfUpdating")}>
                <Typography.Title level={5}>{t("zdx.label.brew.selfUpdating")}</Typography.Title>
                <Flex vertical gap={8}>
                  {selfUpdating.map((item) => (
                    <div key={item.id} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate">{item.displayName}</span>
                      <Tag>{t(`zdx.label.brew.kind.${item.kind}`)}</Tag>
                    </div>
                  ))}
                </Flex>
              </section>
            )}
            <section aria-label={t("zdx.label.brew.installed")}>
              <Flex justify="space-between" align="center" gap={12} wrap className="mb-2">
                <Typography.Title level={5} style={{ margin: 0 }}>{t("zdx.label.brew.installed")}</Typography.Title>
                <Flex gap={8} wrap>
                  <Segmented
                    aria-label={t("zdx.label.brew.installed")}
                    value={filter}
                    onChange={(value) => {
                      if (value === "all" || value === "formula" || value === "cask") setFilter(value);
                    }}
                    options={[
                      { value: "all", label: t("zdx.label.brew.all") },
                      { value: "formula", label: t("zdx.label.brew.formula") },
                      { value: "cask", label: t("zdx.label.brew.cask") },
                    ]}
                  />
                  <Input
                    allowClear
                    value={query}
                    placeholder={t("zdx.placeholder.brew.search")}
                    aria-label={t("zdx.placeholder.brew.search")}
                    onChange={(event) => setQuery(event.target.value)}
                    style={{ width: 220 }}
                  />
                </Flex>
              </Flex>
              {query.trim() ? (
                <>
                  {installedHits.length === 0 && <Typography.Text type="secondary">{t("zdx.text.brew.noMatch")}</Typography.Text>}
                  <Flex vertical gap={8}>
                    {installedHits.map((item) => (
                      <PackageRow
                        key={item.id}
                        item={item}
                        active={item.id === target}
                        busy={busy}
                        t={t}
                        onOpen={item.appName ? () => void brewOpen(item.kind, item.name).catch((caught: unknown) => setError(caught instanceof BrewRequestError ? brewErrorText(t, caught) : t("zdx.text.brew.error.unknown"))) : undefined}
                        onPin={() => void run(() => brewPin(item.kind, item.name, !item.pinned))}
                        onUninstall={() => confirmRemove(t, item.displayName, () => run(() => brewUninstall(item.kind, item.name, prompt)))}
                      />
                    ))}
                  </Flex>
                  <div className="mt-4">
                    <Typography.Title level={5}>{t("zdx.label.brew.available")}</Typography.Title>
                    {searching && <Spin size="small" />}
                    {searchError && <Alert type="warning" showIcon message={searchError} />}
                    {!searching && !searchError && visibleHits.length === 0 && <Typography.Text type="secondary">{t("zdx.text.brew.emptySearch")}</Typography.Text>}
                    <Flex vertical gap={8} className="mt-2">
                      {visibleHits.map((item) => (
                        <div key={`${item.kind}:${item.name}`} className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          <Tag>{t(`zdx.label.brew.kind.${item.kind}`)}</Tag>
                          <Button size="small" disabled={busy} onClick={() => void run(() => brewInstall(item.kind, item.name, prompt))}>{t("zdx.label.brew.install")}</Button>
                        </div>
                      ))}
                    </Flex>
                  </div>
                </>
              ) : (
                <>
                  {tree.length === 0 && <Typography.Text type="secondary">{t("zdx.text.brew.emptyInstalled")}</Typography.Text>}
                  {tree.length > 0 && <Typography.Text type="secondary">{t("zdx.text.brew.treeHint")}</Typography.Text>}
                  <InstalledTree
                    nodes={tree}
                    depth={0}
                    busy={busy}
                    query={query}
                    collapsed={collapsed}
                    target={target}
                    onToggle={(path) => setCollapsed((current) => ({ ...current, [path]: !current[path] }))}
                    onOpen={(item) => void brewOpen(item.kind, item.name).catch((caught: unknown) => setError(caught instanceof BrewRequestError ? brewErrorText(t, caught) : t("zdx.text.brew.error.unknown")))}
                    onPin={(item) => void run(() => brewPin(item.kind, item.name, !item.pinned))}
                    onUninstall={(item) => confirmRemove(t, item.displayName, () => run(() => brewUninstall(item.kind, item.name, prompt)))}
                  />
                </>
              )}
            </section>
            <div>
              {checked && <div>{checked}</div>}
              <Typography.Text type="secondary">{t("zdx.text.brew.localHint")}</Typography.Text>
            </div>
          </>
        )}
      </Flex>
    </Page>
  );
}

function InstalledTree({
  nodes,
  depth,
  path,
  busy,
  query,
  collapsed,
  target,
  onToggle,
  onOpen,
  onPin,
  onUninstall,
}: {
  nodes: BrewTreeNode[];
  depth: number;
  path?: string;
  busy: boolean;
  query: string;
  collapsed: Record<string, boolean>;
  target: string;
  onToggle: (path: string) => void;
  onOpen: (item: BrewPackage) => void;
  onPin: (item: BrewPackage) => void;
  onUninstall: (item: BrewPackage) => void;
}) {
  const { t } = useTranslation();
  return (
    <Flex vertical gap={8}>
      {nodes.map((node) => {
        const here = path ? `${path}/${node.item.id}` : node.item.id;
        const open = Boolean(query.trim()) || !collapsed[here];
        return (
          <div key={here}>
            <div className="flex items-start gap-1" style={{ paddingLeft: depth * 20 }}>
              {node.children.length > 0 ? (
                <button
                  type="button"
                  className="mt-1 inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0"
                  aria-expanded={open}
                  aria-label={t(open ? "zdx.label.brew.collapse" : "zdx.label.brew.expand")}
                  onClick={() => onToggle(here)}
                >
                  <RightOutlined style={{ transform: open ? "rotate(90deg)" : undefined }} />
                </button>
              ) : (
                <span className="mt-1 inline-flex h-8 w-8 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <PackageRow
                  item={node.item}
                  active={node.item.id === target}
                  anchor={node.anchor}
                  busy={busy}
                  t={t}
                  onOpen={node.item.appName ? () => onOpen(node.item) : undefined}
                  onPin={() => onPin(node.item)}
                  onUninstall={() => onUninstall(node.item)}
                />
              </div>
            </div>
            {open && node.children.length > 0 && (
              <InstalledTree
                nodes={node.children}
                depth={depth + 1}
                path={here}
                busy={busy}
                query={query}
                collapsed={collapsed}
                target={target}
                onToggle={onToggle}
                onOpen={onOpen}
                onPin={onPin}
                onUninstall={onUninstall}
              />
            )}
          </div>
        );
      })}
    </Flex>
  );
}

function PackageRow({
  item,
  active,
  anchor,
  busy,
  t,
  onUpdate,
  onOpen,
  onPin,
  onUninstall,
}: {
  item: BrewPackage;
  active: boolean;
  anchor?: boolean;
  busy: boolean;
  t: (key: string, options?: Record<string, unknown>) => string;
  onUpdate?: () => void;
  onOpen?: () => void;
  onPin?: () => void;
  onUninstall?: () => void;
}) {
  const version = item.updatable && item.currentVersion
    ? `${item.installedVersion} → ${item.currentVersion}`
    : item.installedVersion;
  const quietActions = !onUpdate;
  return (
    <div id={anchor ? `brew-${item.id}` : undefined} className="group flex flex-wrap items-center gap-2 rounded-lg px-1 py-1" style={active ? { outline: "1px solid var(--pixo-primary)" } : undefined}>
      <span className="min-w-0 flex-1 truncate">{item.displayName}</span>
      <Typography.Text type="secondary">{version}</Typography.Text>
      <Tag>{t(`zdx.label.brew.kind.${item.kind}`)}</Tag>
      {item.pinned && <Tag>{t("zdx.label.brew.pinned")}</Tag>}
      {!item.requested && <Tag>{t("zdx.label.brew.pulledIn")}</Tag>}
      <div className={quietActions && !active ? "flex flex-wrap items-center gap-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" : "flex flex-wrap items-center gap-2"}>
        {onUpdate && <Button size="small" disabled={busy} onClick={onUpdate}>{t("zdx.label.brew.update")}</Button>}
        {onOpen && <Button size="small" disabled={busy} onClick={onOpen}>{t("zdx.label.brew.open")}</Button>}
        {onPin && <Button size="small" disabled={busy} onClick={onPin}>{t(item.pinned ? "zdx.label.brew.unpin" : "zdx.label.brew.pin")}</Button>}
        {onUninstall && <Button size="small" danger disabled={busy} onClick={onUninstall}>{t("zdx.label.brew.uninstall")}</Button>}
      </div>
    </div>
  );
}

function confirmAll(t: (key: string) => string, onOk: () => void | Promise<void>) {
  Modal.confirm({
    title: t("zdx.text.brew.updateAllTitle"),
    content: t("zdx.text.brew.updateAllBody"),
    okText: t("zdx.label.brew.updateAll"),
    cancelText: t("zdx.label.brew.cancel"),
    onOk: () => {
      void onOk();
    },
  });
}

function confirmRemove(t: (key: string, options?: Record<string, unknown>) => string, name: string, onOk: () => void | Promise<void>) {
  Modal.confirm({
    title: t("zdx.text.brew.uninstallTitle", { name }),
    content: t("zdx.text.brew.uninstallBody"),
    okText: t("zdx.label.brew.uninstall"),
    cancelText: t("zdx.label.brew.cancel"),
    okButtonProps: { danger: true },
    onOk: () => {
      void onOk();
    },
  });
}
