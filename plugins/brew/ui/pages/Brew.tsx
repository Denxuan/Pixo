import WorkspaceMenu from "@/components/WorkspaceMenu";
import type { TFunction } from "i18next";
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
import { allowsKind, installedMatches } from "@plugins/brew/ui/list";
import { ancestorKeys, branchKeys, dependencyTree, toTableRows, type BrewTableRow } from "@plugins/brew/ui/tree";
import { brewErrorText } from "@plugins/brew/ui/message";
import { packageBusy, packageKey, upgradingAll } from "@plugins/brew/ui/jobs";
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
  const [updatesView, setUpdatesView] = useState(false);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<BrewSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [pending, setPending] = useState<string[]>([]);
  const [checkingNow, setCheckingNow] = useState(false);
  const [updatingAllNow, setUpdatingAllNow] = useState(false);
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [reveal, setReveal] = useState("");
  const filterRef = useRef(filter);
  const queryRef = useRef(query);
  filterRef.current = filter;
  queryRef.current = query;
  const prompt = t("zdx.text.brew.passwordPrompt");
  const target = location.pathname === "/brew"
    ? ((location.state as { package?: string; focus?: string } | null)?.package
      || (location.state as { focus?: string } | null)?.focus
      || "")
    : "";

  const checkAfterEnable = useRef(false);
  useEffect(() => {
    if (!isDesktop()) return;
    const stop = listen("brew://enabled", ({ payload }) => {
      if (typeof payload === "boolean") setView(current => current && ({ ...current, status: { ...current.status, enabled: payload } }));
    });
    return () => { void stop.then(unlisten => unlisten()); };
  }, []);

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
    setUpdatesView(false);
    const keys = ancestorKeys(toTableRows(dependencyTree(view.packages, filterRef.current, queryRef.current)), target);
    setExpandedKeys((current) => [...new Set([...current, ...keys])]);
    setReveal(target);
  }, [target, view]);

  useEffect(() => {
    if (!reveal) return;
    const node = document.getElementById(`brew-${reveal}`);
    if (!node) return;
    node.scrollIntoView({ block: "nearest" });
    setReveal("");
  }, [expandedKeys, reveal]);

  useEffect(() => {
    if (!query.trim() || !view) return;
    setExpandedKeys(branchKeys(toTableRows(dependencyTree(view.packages, filter, query))));
  }, [filter, query, view]);

  async function settle(action: () => Promise<BrewView>) {
    setError("");
    try {
      setView(await action());
    } catch (caught) {
      setError(caught instanceof BrewRequestError ? brewErrorText(t, caught) : t("zdx.text.brew.error.unknown"));
      const cached = await brewCached().catch(() => null);
      if (cached) setView(cached);
    }
  }

  async function runCheck() {
    setCheckingNow(true);
    try {
      await settle(brewCheckUpdates);
    } finally {
      setCheckingNow(false);
    }
  }

  async function runAll() {
    setUpdatingAllNow(true);
    try {
      await settle(() => brewUpgradeAll(prompt));
    } finally {
      setUpdatingAllNow(false);
    }
  }

  async function runItem(kind: string, name: string, action: () => Promise<BrewView>) {
    const key = packageKey(kind, name);
    setPending((current) => current.includes(key) ? current : [...current, key]);
    try {
      await settle(action);
    } finally {
      setPending((current) => current.filter((item) => item !== key));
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

  const jobs = view.status.jobs ?? [];
  const itemBusy = (kind: string, name: string) => packageBusy(jobs, pending, kind, name);
  const checking = checkingNow || view.status.phase === "checking" || jobs.some((job) => job.phase === "checking");
  const updatingAll = updatingAllNow || upgradingAll(jobs);
  const updatable = view.packages.filter((item) => item.updatable);
  const selfUpdating = view.packages.filter((item) => item.selfUpdating);
  const tree = dependencyTree(view.packages, filter, query);
  const rows = toTableRows(tree);
  const visibleHits = hits.filter((item) => allowsKind(filter, item.kind));
  const installedCount = view.packages.filter((item) => allowsKind(filter, item.kind) && installedMatches(item, query)).length;
  const phaseKey = `zdx.text.brew.phase.${view.status.phase}`;
  const phaseText = t(phaseKey);
  const checked = view.status.checkedAt
    ? t("zdx.text.brew.checkedAt", { time: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(view.status.checkedAt) })
    : "";

  return (
    <Page
      fill padded={false}
      title={t("zdx.label.brew.title")}
      description={t("zdx.text.brew.description")}
      extra={view.status.missing ? undefined : (
        <>
          {phaseText !== phaseKey && <StatusDot tone="busy" label={phaseText} />}
          <Button onClick={() => void runCheck()} loading={checking} disabled={checking}>{t("zdx.label.brew.check")}</Button>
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
      <Flex vertical gap={0} className="min-h-0 w-full flex-1 overflow-hidden">
        {error && <Alert className="shrink-0" type="error" showIcon message={error} />}
        {view.status.missing && (
          <Alert
            className="shrink-0"
            type="warning"
            showIcon
            message={t("zdx.text.brew.missing")}
            description={t("zdx.text.brew.missingHelp")}
            action={<Button onClick={() => void openUrl("https://brew.sh")}>{t("zdx.label.brew.installDocs")}</Button>}
          />
        )}
        {!view.status.missing && (
          <>
            <WorkspaceMenu storageKey="brew" toggleLabel={t("zdx.label.brew.toggleSidebar")} label={t("zdx.label.brew.viewMode")} items={[
              ...(["all","formula","cask"] as const).map(kind => ({
                id:kind,
                label:t(kind === "all" ? "zdx.label.brew.installed" : "zdx.label.brew."+kind),
                count:view.packages.filter(item => allowsKind(kind,item.kind)).length,
                selected:!updatesView && filter === kind,
                select:() => {setFilter(kind); setUpdatesView(false);}
              })),
              {
                id:"updates", label:t("zdx.label.brew.updatable"), count:updatable.length,
                selected:updatesView, select:() => setUpdatesView(true)
              }
            ]}>
            {updatesView ? <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
            <section aria-label={t("zdx.label.brew.updatable")} className="shrink-0">
              <Flex justify="space-between" align="center" gap={12} wrap className="mb-2">
                <Flex align="center" gap={8}>
                  <Typography.Text style={{ fontSize: 12, fontWeight: 600 }} type="secondary">{t("zdx.label.brew.updatable")}</Typography.Text>
                  <Typography.Text type="secondary">{updatable.length}</Typography.Text>
                </Flex>
                <Button type="primary" loading={updatingAll} disabled={updatingAll || updatable.length === 0} onClick={() => confirmAll(t, () => runAll())}>{t("zdx.label.brew.updateAll")}</Button>
              </Flex>
              {updatable.length === 0 && <Typography.Text type="secondary">{t("zdx.text.brew.emptyUpdatable")}</Typography.Text>}
              {updatable.length > 0 && (
                <UpdatableTable
                  items={updatable}
                  updatingAll={updatingAll}
                  itemBusy={itemBusy}
                  target={target}
                  onUpdate={(item) => void runItem(item.kind, item.name, () => brewUpgrade(item.kind, item.name, prompt))}
                />
              )}
            </section>
            {selfUpdating.length > 0 && (
              <section aria-label={t("zdx.label.brew.selfUpdating")} className="shrink-0">
                <Typography.Text type="secondary">{t("zdx.label.brew.selfUpdating")}</Typography.Text>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                  {selfUpdating.map((item) => (
                    <span key={item.id} className="inline-flex items-center gap-2">
                      <span>{item.displayName}</span>
                      <Tag className="m-0">{t(`zdx.label.brew.kind.${item.kind}`)}</Tag>
                    </span>
                  ))}
                </div>
              </section>
            )}
            </div> : <section aria-label={t("zdx.label.brew.installed")} className="flex min-h-0 flex-1 flex-col gap-2">
              <Flex justify="space-between" align="center" gap={12} wrap className="shrink-0">
                <Flex align="center" gap={8}>
                  <Typography.Text style={{ fontSize: 12, fontWeight: 600 }} type="secondary">{t(filter === "all" ? "zdx.label.brew.installed" : "zdx.label.brew." + filter)}</Typography.Text>
                  <Typography.Text type="secondary">{installedCount}</Typography.Text>
                </Flex>
                <Flex gap={8} wrap>
                  <Input
                    allowClear
                    value={query}
                    placeholder={t("zdx.placeholder.brew.search")}
                    aria-label={t("zdx.placeholder.brew.search")}
                    onChange={(event) => {
                      setHits([]);
                      setSearching(Boolean(event.target.value.trim()));
                      setSearchError("");
                      setQuery(event.target.value);
                    }}
                    style={{ width: "clamp(200px, 24vw, 320px)", maxWidth: "100%" }}
                  />
                </Flex>
              </Flex>
              {!query.trim() && rows.length > 0 && <Typography.Text type="secondary" className="shrink-0 text-xs">{t("zdx.text.brew.treeHint")}</Typography.Text>}
              <InstalledTable
                packages={view.packages}
                rows={rows}
                expandedRowKeys={expandedKeys}
                itemBusy={itemBusy}
                target={target}
                emptyText={query.trim() ? t("zdx.text.brew.noMatch") : t("zdx.text.brew.emptyInstalled")}
                onExpandedRowsChange={setExpandedKeys}
                onOpen={(item) => void brewOpen(item.kind, item.name).catch((caught: unknown) => setError(caught instanceof BrewRequestError ? brewErrorText(t, caught) : t("zdx.text.brew.error.unknown")))}
                onPin={(item) => void runItem(item.kind, item.name, () => brewPin(item.kind, item.name, !item.pinned))}
                onUninstall={(item) => confirmRemove(t, item.displayName, () => runItem(item.kind, item.name, () => brewUninstall(item.kind, item.name, prompt)))}
              />
              {query.trim() && (
                <AvailableTable
                  hits={visibleHits}
                  itemBusy={itemBusy}
                  searching={searching}
                  error={searchError}
                  onInstall={(item) => void runItem(item.kind, item.name, () => brewInstall(item.kind, item.name, prompt))}
                />
              )}
            </section>}
            <div className="shrink-0 pt-2 text-xs" style={{borderTop:"1px solid var(--pixo-border)",color:"var(--pixo-muted)"}}>
              {view.status.busy || checking || updatingAll || pending.length || jobs.length ? (
                <div role="status" className="flex items-center gap-2">
                  <Spin size="small" />
                  <span>{t("zdx.text.brew.processingPackages")}</span>
                  <span className="min-w-0 truncate">{jobs.map(job => job.name).filter(Boolean).join(", ")}</span>
                </div>
              ) : <>
                {checked && <span className="mr-4">{checked}</span>}
                <Typography.Text type="secondary">{t("zdx.text.brew.localHint")}</Typography.Text>
              </>}
            </div>
            </WorkspaceMenu>
          </>
        )}
      </Flex>
    </Page>
  );
}

function BrewExpandIcon({
  prefixCls,
  expanded,
  expandable,
  onClick,
}: {
  prefixCls: string;
  expanded: boolean;
  expandable: boolean;
  onClick: (event: React.MouseEvent<HTMLElement>) => void;
}) {
  const { t } = useTranslation();
  const iconPrefix = `${prefixCls}-row-expand-icon`;
  if (!expandable) return <span className={`${iconPrefix} ${iconPrefix}-spaced`} />;
  const state = expanded ? `${iconPrefix}-expanded` : `${iconPrefix}-collapsed`;
  return (
    <button
      type="button"
      className={`${iconPrefix} ${state}`}
      aria-expanded={expanded}
      aria-label={t(expanded ? "zdx.label.brew.collapse" : "zdx.label.brew.expand")}
      onClick={onClick}
    />
  );
}

function versionText(item: BrewPackage) {
  if (item.updatable && item.currentVersion) return `${item.installedVersion} → ${item.currentVersion}`;
  return item.installedVersion;
}

function InstalledTable({
  packages,
  rows,
  expandedRowKeys,
  itemBusy,
  target,
  emptyText,
  onExpandedRowsChange,
  onOpen,
  onPin,
  onUninstall,
}: {
  packages: BrewPackage[];
  rows: BrewTableRow[];
  expandedRowKeys: string[];
  itemBusy: (kind: string, name: string) => boolean;
  target: string;
  emptyText: string;
  onExpandedRowsChange: (keys: string[]) => void;
  onOpen: (item: BrewPackage) => void;
  onPin: (item: BrewPackage) => void;
  onUninstall: (item: BrewPackage) => void;
}) {
  const { t } = useTranslation();
  const frame = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState("");
  const selected = packages.find(item => item.id === selectedId);
  const [bodyHeight, setBodyHeight] = useState(240);
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node) return;
    const measure = () => {
      const header = node.querySelector(".ant-table-header");
      const headerHeight = header instanceof HTMLElement ? header.offsetHeight : 39;
      const next = Math.max(64, node.clientHeight - headerHeight - 2);
      setBodyHeight((current) => current === next ? current : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    const header = node.querySelector(".ant-table-header");
    if (header) observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={frame}
      className="min-h-0 flex-1 overflow-hidden"
      style={{
        background: "var(--pixo-paper)",
        border: "1px solid var(--pixo-border)",
        borderRadius: "var(--pixo-radius-lg)",
      }}
    >
      <Table<BrewTableRow>
        size="small"
        rowKey="key"
        pagination={false}
        dataSource={rows}
        locale={{ emptyText }}
        scroll={{ x: 584, y: bodyHeight }}
        expandable={{
          expandedRowKeys,
          indentSize: 16,
          onExpandedRowsChange: (keys) => onExpandedRowsChange(keys.map((key) => String(key))),
        }}
        components={{ ExpandIcon: BrewExpandIcon }}
        onRow={(row) => ({
          id: row.anchor ? `brew-${row.item.id}` : undefined,
          style: row.anchor && row.item.id === target ? { outline: "1px solid var(--pixo-primary)", outlineOffset: -1 } : undefined,
        })}
        columns={[
          {
            title: t("zdx.label.brew.name"),
            dataIndex: ["item", "displayName"],
            ellipsis: true,
            render: (_, row) => (
              <span title={row.item.displayName}>
                <Button size="small" type="link" style={{paddingInline:0,maxWidth:"100%"}} onClick={() => setSelectedId(row.item.id)}>
                  <span className="truncate">{row.item.displayName}</span>
                </Button>
                {row.item.pinned && <Tag className="ml-2">{t("zdx.label.brew.pinned")}</Tag>}
                {!row.item.requested && <Tag className="ml-2">{t("zdx.label.brew.pulledIn")}</Tag>}
              </span>
            ),
          },
          {
            title: t("zdx.label.brew.version"),
            width: 156,
            ellipsis: true,
            render: (_, row) => <Typography.Text type="secondary" className="tabular-nums">{versionText(row.item)}</Typography.Text>,
          },
          {
            title: t("zdx.label.brew.type"),
            responsive: ["lg"],
            width: 96,
            render: (_, row) => <Tag className="m-0">{t(`zdx.label.brew.kind.${row.item.kind}`)}</Tag>,
          },
          {
            title: t("zdx.label.brew.actions"),
            fixed: "right",
            width: 204,
            align: "right",
            onCell: () => ({ style: { whiteSpace: "nowrap" } }),
            render: (_, row) => {
              const busy = itemBusy(row.item.kind, row.item.name);
              return (
                <div className="inline-flex flex-wrap items-center justify-end gap-2">
                  {row.item.appName && <Button size="small" onClick={() => onOpen(row.item)}>{t("zdx.label.brew.open")}</Button>}
                  <Button size="small" disabled={busy} onClick={() => onPin(row.item)}>{t(row.item.pinned ? "zdx.label.brew.unpin" : "zdx.label.brew.pin")}</Button>
                  <Button size="small" danger disabled={busy} onClick={() => onUninstall(row.item)}>{t("zdx.label.brew.uninstall")}</Button>
                </div>
              );
            },
          },
        ]}
      />
      <Drawer open={!!selected} title={selected?.displayName} size={320} onClose={() => setSelectedId("")}>
        {selected && <div className="flex flex-col gap-3">
          <Typography.Text copyable>{selected.name}</Typography.Text>
          <div>{t("zdx.label.brew.version")}　{versionText(selected)}</div>
          <div>{t("zdx.label.brew.type")}　{t("zdx.label.brew.kind."+selected.kind)}</div>
          <strong>{t("zdx.label.brew.dependencies", {count:selected.dependencies.length})}</strong>
          {selected.dependencies.map(name => <Typography.Text key={name} copyable>{name}</Typography.Text>)}
        </div>}
      </Drawer>
    </div>
  );
}

function UpdatableTable({
  items,
  updatingAll,
  itemBusy,
  target,
  onUpdate,
}: {
  items: BrewPackage[];
  updatingAll: boolean;
  itemBusy: (kind: string, name: string) => boolean;
  target: string;
  onUpdate: (item: BrewPackage) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="overflow-auto"
      style={{
        background: "var(--pixo-paper)",
        border: "1px solid var(--pixo-border)",
        borderRadius: "var(--pixo-radius-lg)",
      }}
    >
      <Table<BrewPackage>
        size="small"
        rowKey="id"
        pagination={false}
        dataSource={items}
        onRow={(item) => ({
          style: item.id === target ? { outline: "1px solid var(--pixo-primary)", outlineOffset: -1 } : undefined,
        })}
        columns={[
          { title: t("zdx.label.brew.name"), dataIndex: "displayName", ellipsis: true },
          {
            title: t("zdx.label.brew.version"),
            width: 200,
            ellipsis: true,
            render: (_, item) => <Typography.Text type="secondary" className="tabular-nums">{versionText(item)}</Typography.Text>,
          },
          {
            title: t("zdx.label.brew.type"),
            width: 110,
            render: (_, item) => <Tag className="m-0">{t(`zdx.label.brew.kind.${item.kind}`)}</Tag>,
          },
          {
            title: t("zdx.label.brew.actions"),
            width: 100,
            align: "right",
            render: (_, item) => {
              const busy = updatingAll || itemBusy(item.kind, item.name);
              return <Button size="small" loading={itemBusy(item.kind, item.name)} disabled={busy} onClick={() => onUpdate(item)}>{t("zdx.label.brew.update")}</Button>;
            },
          },
        ]}
      />
    </div>
  );
}

function AvailableTable({
  hits,
  itemBusy,
  searching,
  error,
  onInstall,
}: {
  hits: BrewSearchHit[];
  itemBusy: (kind: string, name: string) => boolean;
  searching: boolean;
  error: string;
  onInstall: (item: BrewSearchHit) => void;
}) {
  const { t } = useTranslation();
  return (
    <Flex vertical gap={8} className="shrink-0">
      <Flex align="center" gap={8}>
        <Typography.Text style={{ fontSize: 12, fontWeight: 600 }} type="secondary">{t("zdx.label.brew.available")}</Typography.Text>
        {searching && <Spin size="small" />}
      </Flex>
      {error && <Alert type="warning" showIcon message={error} />}
      {!searching && !error && hits.length === 0 && <Typography.Text type="secondary">{t("zdx.text.brew.emptySearch")}</Typography.Text>}
      {hits.length > 0 && (
        <div
          className="max-h-48 overflow-auto"
          style={{
            background: "var(--pixo-paper)",
            border: "1px solid var(--pixo-border)",
            borderRadius: "var(--pixo-radius-lg)",
          }}
        >
          <Table<BrewSearchHit>
            size="small"
            pagination={false}
            rowKey={(row) => `${row.kind}:${row.name}`}
            dataSource={hits}
            columns={[
              { title: t("zdx.label.brew.name"), dataIndex: "name", ellipsis: true },
              {
                title: t("zdx.label.brew.type"),
                width: 110,
                render: (_, row) => <Tag className="m-0">{t(`zdx.label.brew.kind.${row.kind}`)}</Tag>,
              },
              {
                title: t("zdx.label.brew.actions"),
                width: 100,
                align: "right",
                render: (_, row) => {
                  const busy = itemBusy(row.kind, row.name);
                  return <Button size="small" loading={busy} disabled={busy} onClick={() => onInstall(row)}>{t("zdx.label.brew.install")}</Button>;
                },
              },
            ]}
          />
        </div>
      )}
    </Flex>
  );
}

function confirmAll(t: TFunction, onOk: () => void | Promise<void>) {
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

function confirmRemove(t: TFunction, name: string, onOk: () => void | Promise<void>) {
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
