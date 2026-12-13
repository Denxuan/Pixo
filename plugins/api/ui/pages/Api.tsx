import { listen } from "@tauri-apps/api/event";
import { CloseOutlined, DeleteOutlined, EnvironmentOutlined, ExportOutlined, ImportOutlined, PlayCircleOutlined, PoweroffOutlined, ReloadOutlined, SaveOutlined, UndoOutlined } from "@ant-design/icons";
import { Splitter } from "antd";
import { eventMatchesShortcut } from "@/utils/shortcut";

import {
  ApiRequestError,
  apiCollectionDelete,
  apiCollectionSave,
  apiEnvironmentActivate,
  apiEnvironments,
  apiExchangeCancel,
  apiExchangeFrame,
  apiExchangeSend,
  apiExportCollection,
  apiFolderDelete,
  apiFolderSave,
  apiHistory,
  apiHistoryClear,
  apiHistoryDelete,
  apiImportCollection,
  apiProtoDelete,
  apiProtoImport,
  apiProtoMethods,
  apiProtoSets,
  apiReorder,
  apiRequestDelete,
  apiRequestDuplicate,
  apiRequestGet,
  apiRequestSave,
  apiSaveBody,
  apiSetEnabled,
  apiSettingsGet,
  apiStatus,
  toApiError,
  apiCollections,
} from "@plugins/api/ui/api";
import CollectionPane from "@plugins/api/ui/components/CollectionPane";
import { NameDialog, SettingsDialog, VariableDialog } from "@plugins/api/ui/components/Dialogs";
import { EnvironmentDialog } from "@plugins/api/ui/components/EnvironmentDialog";
import RequestEditor from "@plugins/api/ui/components/RequestEditor";
import ResponsePane, { type ResponseView } from "@plugins/api/ui/components/ResponsePane";
import { draftMethod, methodColor, requestMark } from "@plugins/api/ui/method";
import { toCurl } from "@plugins/api/ui/curl";
import { draftKey, grpcDocument, httpDocument, moveId, normalizeDocument, siblingFolderIds, siblingRequestIds, streamDocument } from "@plugins/api/ui/model";
import { historyFields, joinBytes } from "@plugins/api/ui/response";
import { apiErrorText } from "@plugins/api/ui/message";
import { SAVE_REQUEST_SHORTCUT } from "@plugins/api/ui/saveShortcut";
import { folderSubtreeIds, historyTabKey, requestTabKey, retargetTab, scratchTabKey, tabCloseTargets, tabsAfterClose, tabsAfterCloseMany } from "@plugins/api/ui/tabs";
import type { ApiSettings, ApiStatus, Collection, Draft, Environments, HistoryItem, ProtoMethod, ProtoSet } from "@plugins/api/ui/types";
import Page from "@/components/Page";
import { SettingRow } from "@/components/SettingGroup";
import ToolState from "@/components/ToolState";

const emptyView: ResponseView = { result: null, bodyText: "", messages: [], error: "", liveStatus: "" };

type OpenTab = {
  key: string;
  draft: Draft;
  baseline: string;
  view: ResponseView;
};

type ClosePrompt = { key: string; intent: "close" | "delete" } | { intent: "closeMany"; keys: string[]; prefer: string | null };

function tabDirty(tab: OpenTab) {
  return draftKey(tab.draft) !== tab.baseline;
}

export default function ApiPage() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ApiStatus | null>(null);
  const [settings, setSettings] = useState<ApiSettings | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [environments, setEnvironments] = useState<Environments>({ activeId: null, environments: [] });
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [protoSets, setProtoSets] = useState<ProtoSet[]>([]);
  const [methods, setMethods] = useState<ProtoMethod[]>([]);
  const [openTabs, setOpenTabs] = useState<OpenTab[]>([]);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"collections" | "history">("collections");
  const [filter, setFilter] = useState("");
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const [exchangeId, setExchangeId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [envOpen, setEnvOpen] = useState(false);
  const [variables, setVariables] = useState<Collection | null>(null);
  const [namer, setNamer] = useState<{ title: string; initial: string; submit: (name: string) => void } | null>(null);
  const [closing, setClosing] = useState<ClosePrompt | null>(null);
  const openTabsRef = useRef<OpenTab[]>([]);
  const activeTabRef = useRef<string | null>(null);
  const sendingKeyRef = useRef<string | null>(null);
  const exchangeRef = useRef<number | null>(null);
  const tabSeed = useRef(1);
  const savingRef = useRef(false);
  const onSaveShortcutRef = useRef<() => void>(() => undefined);
  const { token } = antdTheme.useToken();

  const liveMethods = useMemo(() => {
    const methods: Record<number, string> = {};
    for (const tab of openTabs) {
      if (tab.draft.id == null) continue;
      methods[tab.draft.id] = draftMethod(tab.draft);
    }
    return methods;
  }, [openTabs]);
  const current = openTabs.find((item) => item.key === activeTab) ?? null;
  const draft = current?.draft ?? null;
  const view = current?.view ?? emptyView;
  const dirty = current != null && tabDirty(current);
  const sending = sendingKey != null && sendingKey === activeTab;
  const defaults = settings ?? { timeoutSeconds: 30, followRedirects: true, hasCa: false, dbPath: "" };

  const report = useCallback((caught: unknown) => {
    const request = caught instanceof ApiRequestError ? caught : toApiError(caught);
    setError(apiErrorText(t, request));
  }, [t]);

  const refresh = useCallback(async () => {
    const [nextCollections, nextEnvironments, nextHistory, nextSets, nextSettings] = await Promise.all([
      apiCollections(),
      apiEnvironments(),
      apiHistory(),
      apiProtoSets(),
      apiSettingsGet(),
    ]);
    setCollections(nextCollections);
    setEnvironments(nextEnvironments);
    setHistory(nextHistory);
    setProtoSets(nextSets);
    setSettings(nextSettings);
  }, []);

  useEffect(() => {
    let alive = true;
    void apiStatus()
      .then((next) => {
        if (!alive) return;
        setStatus(next);
        if (next.enabled) return refresh();
      })
      .catch((caught: unknown) => {
        if (alive) report(caught);
      });
    return () => {
      alive = false;
    };
  }, [refresh, report]);

  useEffect(() => {
    const unlisten = listen<boolean>("enabled", (message) => {
      setStatus((current) => (current ? { ...current, enabled: message.payload === true } : current));
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, []);

  useEffect(() => {
    const id = draft?.document.protocol === "grpc" ? draft.document.grpc?.protoSetId ?? 0 : 0;
    if (!id) {
      setMethods([]);
      return;
    }
    let alive = true;
    void apiProtoMethods(id).then((rows) => {
      if (alive) setMethods(rows);
    }).catch(() => {
      if (alive) setMethods([]);
    });
    return () => {
      alive = false;
    };
  }, [draft?.document.protocol, draft?.document.grpc?.protoSetId]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.repeat || event.isComposing || !eventMatchesShortcut(event, SAVE_REQUEST_SHORTCUT)) return;
      event.preventDefault();
      onSaveShortcutRef.current();
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  function selectTab(key: string) {
    activeTabRef.current = key;
    setActiveTab(key);
  }

  function writeTabs(tabs: OpenTab[], active: string | null) {
    openTabsRef.current = tabs;
    activeTabRef.current = active;
    setOpenTabs(tabs);
    setActiveTab(active);
  }

  function openTab(next: OpenTab) {
    const tabs = openTabsRef.current.some((item) => item.key === next.key)
      ? openTabsRef.current
      : [...openTabsRef.current, next];
    writeTabs(tabs, next.key);
    setError("");
  }

  function setActiveDraft(next: Draft) {
    const key = activeTabRef.current;
    if (!key) return;
    const tabs = openTabsRef.current.map((item) => (item.key === key ? { ...item, draft: next } : item));
    openTabsRef.current = tabs;
    setOpenTabs(tabs);
  }

  function patchView(key: string, update: (view: ResponseView) => ResponseView) {
    const tabs = openTabsRef.current.map((item) => (item.key === key ? { ...item, view: update(item.view) } : item));
    openTabsRef.current = tabs;
    setOpenTabs(tabs);
  }

  function markSending(key: string | null) {
    sendingKeyRef.current = key;
    setSendingKey(key);
  }

  function markExchange(id: number | null) {
    exchangeRef.current = id;
    setExchangeId(id);
  }

  function dropTab(key: string) {
    dropTabs([key], null, true);
  }

  function dropTabs(keys: string[], prefer: string | null, single = false) {
    if (keys.length === 0) return;
    if (sendingKeyRef.current && keys.includes(sendingKeyRef.current)) {
      const exchange = exchangeRef.current;
      if (exchange != null) void apiExchangeCancel(exchange).catch(() => undefined);
      markSending(null);
      markExchange(null);
    }
    const removed = single
      ? tabsAfterClose(openTabsRef.current, activeTabRef.current, keys[0] ?? "")
      : tabsAfterCloseMany(openTabsRef.current, activeTabRef.current, keys, prefer);
    writeTabs(removed.tabs, removed.activeKey);
  }

  async function openSaved(id: number) {
    const key = requestTabKey(id);
    if (openTabsRef.current.some((item) => item.key === key)) {
      selectTab(key);
      return;
    }
    try {
      const saved = await apiRequestGet(id);
      if (openTabsRef.current.some((item) => item.key === key)) {
        selectTab(key);
        return;
      }
      const document = normalizeDocument(saved.document, defaults) ?? httpDocument(defaults);
      const next: Draft = {
        id: saved.id,
        name: saved.name,
        collectionId: saved.collectionId,
        folderId: saved.folderId,
        document,
        authSecret: saved.authSecret,
      };
      openTab({ key, draft: next, baseline: draftKey(next), view: emptyView });
    } catch (caught) {
      report(caught);
    }
  }

  async function copyCurl(draft: Draft) {
    if ((draft.document.protocol !== "http" && draft.document.protocol !== "sse") || !draft.document.http) {
      setError(t("zdx.text.api.curlMissing"));
      return;
    }
    const baseUrl = environments.environments.find((item) => item.id === environments.activeId)?.baseUrl ?? "";
    const curl = toCurl(draft.document.http, draft.authSecret, baseUrl, draft.document.protocol === "sse");
    if (!curl) {
      setError(t("zdx.text.api.curlMissing"));
      return;
    }
    await navigator.clipboard.writeText(curl);
    setNotice(t("zdx.text.api.copied"));
  }

  function openHistory(item: HistoryItem) {
    const key = historyTabKey(item.id);
    if (openTabsRef.current.some((tab) => tab.key === key)) {
      selectTab(key);
      return;
    }
    const document = normalizeDocument(item.request, defaults);
    if (!document) {
      setError(t("zdx.text.api.error.import_invalid"));
      return;
    }
    const next: Draft = { id: null, name: item.title, collectionId: null, folderId: null, document, authSecret: "" };
    openTab({
      key,
      draft: next,
      baseline: draftKey(next),
      view: {
        result: {
          protocol: item.protocol,
          historyId: item.id,
          status: typeof item.summary.status === "number" ? item.summary.status : undefined,
          reason: typeof item.summary.reason === "string" ? item.summary.reason : undefined,
          grpcStatus: typeof item.summary.grpcStatus === "number" ? item.summary.grpcStatus : undefined,
          grpcMessage: typeof item.summary.grpcMessage === "string" ? item.summary.grpcMessage : undefined,
          timeMs: typeof item.summary.timeMs === "number" ? item.summary.timeMs : undefined,
          size: typeof item.summary.size === "number" ? item.summary.size : undefined,
          finalUrl: typeof item.summary.finalUrl === "string" ? item.summary.finalUrl : undefined,
          redirects: typeof item.summary.redirects === "number" ? item.summary.redirects : undefined,
          truncated: item.summary.truncated === true,
          bodyKind: typeof item.summary.bodyKind === "string" ? item.summary.bodyKind : undefined,
          contentType: typeof item.summary.contentType === "string" ? item.summary.contentType : undefined,
          headers: historyFields(item.summary.headers),
          messages: typeof item.summary.messages === "number" ? item.summary.messages : undefined,
        },
        bodyText: "",
        messages: [],
        error: item.error ? apiErrorText(t, { code: item.error, params: {} }) : "",
        liveStatus: "",
        sent: document,
      },
    });
  }

  function requestClose(key: string) {
    closeTabs([key], null);
  }

  function closeTabs(keys: string[], prefer: string | null) {
    const targets = openTabsRef.current.filter((item) => keys.includes(item.key));
    const dirty = targets.filter(tabDirty);
    if (dirty.length === 0) {
      dropTabs(keys, prefer, keys.length === 1);
      return;
    }
    if (dirty.length === 1) {
      const clean = keys.filter((item) => item !== dirty[0]?.key);
      if (clean.length > 0) dropTabs(clean, prefer);
      setClosing({ key: dirty[0]?.key ?? "", intent: "close" });
      return;
    }
    setClosing({ intent: "closeMany", keys, prefer });
  }

  function duplicateOpen(item: OpenTab) {
    const id = item.draft.id;
    if (id == null) return;
    ask(t("zdx.label.api.duplicate"), item.draft.name, (name) => void run(async () => {
      const copied = await apiRequestDuplicate(id, name);
      await refresh();
      await openSaved(copied.id);
    }));
  }

  function renameOpen(item: OpenTab) {
    ask(t("zdx.label.api.rename"), item.draft.name, (name) => {
      const current = openTabsRef.current.find((tab) => tab.key === item.key);
      if (!current) return;
      if (current.draft.id == null) {
        const tabs = openTabsRef.current.map((tab) => (tab.key === current.key ? { ...tab, draft: { ...tab.draft, name } } : tab));
        openTabsRef.current = tabs;
        setOpenTabs(tabs);
        return;
      }
      void run(async () => {
        if (current.draft.collectionId == null) {
          setError(t("zdx.text.api.needCollection"));
          return;
        }
        const next = { ...current.draft, name };
        await apiRequestSave(next);
        const tabs = openTabsRef.current.map((tab) => (tab.key === current.key ? { ...tab, draft: next, baseline: draftKey(next) } : tab));
        openTabsRef.current = tabs;
        setOpenTabs(tabs);
        await refresh();
      });
    });
  }

  function ask(title: string, initial: string, submit: (name: string) => void) {
    setNamer({ title, initial, submit });
  }

  async function run(action: () => Promise<void>) {
    setError("");
    setNotice("");
    try {
      await action();
    } catch (caught) {
      report(caught);
    }
  }

  async function send() {
    const key = activeTabRef.current;
    const item = key ? openTabsRef.current.find((tab) => tab.key === key) : undefined;
    if (!key || !item) return;
    if (sendingKeyRef.current) {
      setError(t("zdx.text.api.error.busy"));
      return;
    }
    const snapshot = item.draft;
    markSending(key);
    setError("");
    patchView(key, () => ({ ...emptyView, sent: snapshot.document }));
    const decoder = new TextDecoder();
    const chunks: Uint8Array[] = [];
    let body = "";
    try {
      const result = await apiExchangeSend(
        snapshot,
        snapshot.name || t("zdx.text.api.untitled"),
        (event) => {
          if (event.kind === "started" && typeof event.exchangeId === "number") markExchange(event.exchangeId);
          if (event.kind === "status") {
            patchView(key, (current) => ({
              ...current,
              liveStatus: t("zdx.text.api.httpStatus", { status: event.status ?? 0, reason: event.reason ?? "" }),
              result: { ...(current.result ?? {}), protocol: snapshot.document.protocol, status: event.status, reason: event.reason, headers: event.headers, finalUrl: event.finalUrl },
            }));
          }
          if (event.kind === "message") patchView(key, (current) => ({ ...current, messages: [...current.messages, event.json] }));
          if (event.kind === "frame") {
            patchView(key, (current) => ({
              ...current,
              messages: [...current.messages, {
                direction: event.direction === "out" ? "out" : "in",
                event: event.event ?? "",
                data: event.data ?? "",
                id: event.id ?? "",
                binary: event.binary === true,
                size: event.size,
              }],
            }));
          }
          if (event.kind === "trailer") {
            patchView(key, (current) => ({
              ...current,
              liveStatus: t("zdx.text.api.grpcStatus", { status: event.grpcStatus ?? 0, message: event.grpcMessage ?? "" }),
            }));
          }
        },
        (bytes) => {
          chunks.push(bytes.slice());
          body += decoder.decode(bytes, { stream: true });
          patchView(key, (current) => ({ ...current, bodyText: body }));
        },
      );
      body += decoder.decode();
      const bodyBytes = result.bodyKind === "binary" ? undefined : joinBytes(chunks);
      patchView(key, (current) => ({
        ...current,
        result,
        messages: snapshot.document.protocol === "grpc" ? (current.messages.length > 0 ? current.messages : result.preview ?? []) : current.messages,
        bodyText: result.bodyKind === "binary" ? "" : body || result.bodyPreview || "",
        bodyBytes,
        error: "",
        liveStatus: "",
      }));
      await refresh();
    } catch (caught) {
      const request = toApiError(caught);
      if (request.code !== "cancelled") patchView(key, (current) => ({ ...current, error: apiErrorText(t, request) }));
      await refresh().catch(() => undefined);
    } finally {
      if (sendingKeyRef.current === key) {
        markSending(null);
        markExchange(null);
      }
    }
  }

  async function saveTab(key: string): Promise<string | null> {
    const item = openTabsRef.current.find((tab) => tab.key === key);
    if (!item || savingRef.current) return null;
    if (item.draft.collectionId == null) {
      selectTab(key);
      setError(t("zdx.text.api.needCollection"));
      return null;
    }
    const snapshot = item.draft;
    savingRef.current = true;
    try {
      const saved = await apiRequestSave(snapshot);
      const savedDraft = { ...snapshot, id: saved.id };
      const nextKey = requestTabKey(saved.id);
      const live = openTabsRef.current.find((tab) => tab.key === key);
      const nextDraft = live ? { ...live.draft, id: saved.id } : savedDraft;
      const replaced = retargetTab(openTabsRef.current, activeTabRef.current, key, nextKey, (tab) => ({
        ...tab,
        draft: nextDraft,
        baseline: draftKey(savedDraft),
      }));
      writeTabs(replaced.tabs, replaced.activeKey);
      setNotice(t("zdx.text.api.saved"));
      await refresh();
      return nextKey;
    } finally {
      savingRef.current = false;
    }
  }

  async function saveDraft() {
    const key = activeTabRef.current;
    if (!key) return;
    await run(async () => {
      await saveTab(key);
    });
  }

  async function saveClosing(pending: ClosePrompt) {
    if (pending.intent === "closeMany") return;
    setError("");
    try {
      const nextKey = await saveTab(pending.key);
      if (!nextKey) return;
      if (pending.intent === "close") dropTab(nextKey);
      setClosing(null);
    } catch (caught) {
      report(caught);
    }
  }

  onSaveShortcutRef.current = () => {
    if (namer != null || settingsOpen || envOpen || variables != null) return;
    if (closing && closing.intent !== "closeMany") {
      void saveClosing(closing);
      return;
    }
    void saveDraft();
  };

  async function removeRequest(id: number) {
    await apiRequestDelete(id);
    const open = openTabsRef.current.find((item) => item.draft.id === id);
    if (open) dropTab(open.key);
    await refresh();
  }

  function dropFolderTabs(folderId: number) {
    const collection = collections.find((item) => item.folders.some((folder) => folder.id === folderId));
    if (!collection) return;
    const folderIds = new Set(folderSubtreeIds(collection.folders, folderId));
    for (const item of openTabsRef.current) {
      if (item.draft.folderId != null && folderIds.has(item.draft.folderId)) dropTab(item.key);
    }
  }

  function folderHasDirty(folderId: number) {
    const collection = collections.find((item) => item.folders.some((folder) => folder.id === folderId));
    if (!collection) return false;
    const folderIds = new Set(folderSubtreeIds(collection.folders, folderId));
    return openTabsRef.current.some((item) => item.draft.folderId != null && folderIds.has(item.draft.folderId) && tabDirty(item));
  }

  if (!status || (!settings && status.enabled)) {
    return (
      <Page title={t("zdx.label.api.title")} description={t("zdx.text.api.description")}>
        {error ? (
          <Space direction="vertical">
            <Alert type="error" showIcon message={error} />
            <Button icon={<ReloadOutlined />} onClick={() => void refresh().then(() => setError("")).catch(report)}>{t("zdx.label.api.retry")}</Button>
          </Space>
        ) : <Spin />}
      </Page>
    );
  }

  if (!status.enabled) {
    return (
      <Page title={t("zdx.label.api.title")} description={t("zdx.text.api.description")}>
        <ToolState
          description={t("zdx.text.api.disabled")}
          action={<Button type="primary" icon={<PlayCircleOutlined />} onClick={() => void run(async () => { setStatus(await apiSetEnabled(true)); await refresh(); })}>{t("zdx.label.api.enable")}</Button>}
        />
      </Page>
    );
  }

  return (
    <Page
      fill
      title={t("zdx.label.api.title")}
      extra={
        <Space>
          <Select
            size="small"
            aria-label={t("zdx.label.api.environment")}
            value={environments.activeId ?? 0}
            style={{ minWidth: 148 }}
            options={[
              { value: 0, label: t("zdx.label.api.noEnvironment") },
              ...environments.environments.map((environment) => ({ value: environment.id, label: environment.name })),
            ]}
            onChange={(id) => void run(async () => {
              await apiEnvironmentActivate(id === 0 ? null : id);
              await refresh();
            })}
          />
          <Tooltip title={t("zdx.label.api.manageEnvironments")}>
            <Button size="small" aria-label={t("zdx.label.api.manageEnvironments")} icon={<EnvironmentOutlined />} onClick={() => setEnvOpen(true)} />
          </Tooltip>
          <Tooltip title={t("zdx.label.api.settings")}>
            <Button size="small" aria-label={t("zdx.label.api.settings")} icon={<SettingOutlined />} onClick={() => setSettingsOpen(true)} />
          </Tooltip>
          <Tooltip title={t("zdx.label.api.disable")}>
            <Button size="small" aria-label={t("zdx.label.api.disable")} icon={<PoweroffOutlined />} onClick={() => void run(async () => setStatus(await apiSetEnabled(false)))} />
          </Tooltip>
        </Space>
      }
    >
      {error && <Alert type="error" showIcon message={error} />}
      {notice && <Alert type="success" showIcon message={notice} />}
      {!status.keychain && <Alert type="warning" showIcon message={t("zdx.text.api.keychain")} />}
      <div className="flex min-h-0 flex-1 gap-3">
        <CollectionPane
          collections={collections}
          history={history}
          activeId={draft?.id ?? null}
          liveMethods={liveMethods}
          filter={filter}
          tab={tab}
          onFilter={setFilter}
          onTab={setTab}
          onOpenRequest={(id) => void openSaved(id)}
          onOpenHistory={openHistory}
          onNewCollection={() => ask(t("zdx.label.api.newCollection"), "", (name) => void run(async () => {
            await apiCollectionSave(null, name);
            await refresh();
          }))}
          onImport={() => void run(async () => {
            const imported = await apiImportCollection(t("zdx.label.api.import"));
            if (imported.path) {
              setNotice(t("zdx.text.api.imported"));
              await refresh();
            }
          })}
          onNewFolder={(collectionId, parentId) => ask(t("zdx.label.api.newFolder"), "", (name) => void run(async () => {
            await apiFolderSave(null, collectionId, parentId, name);
            await refresh();
          }))}
          onNewRequest={(collectionId, folderId, protocol) => {
            const key = scratchTabKey(tabSeed.current);
            tabSeed.current += 1;
            const document = protocol === "grpc"
              ? grpcDocument(defaults)
              : protocol === "sse" || protocol === "websocket" || protocol === "socketio"
                ? streamDocument(protocol, defaults)
                : httpDocument(defaults);
            const next: Draft = {
              id: null,
              name: t("zdx.text.api.untitled"),
              collectionId,
              folderId,
              document,
              authSecret: "",
            };
            openTab({ key, draft: next, baseline: draftKey(next), view: emptyView });
          }}
          onRenameCollection={(collection) => ask(t("zdx.label.api.rename"), collection.name, (name) => void run(async () => {
            await apiCollectionSave(collection.id, name);
            await refresh();
          }))}
          onDeleteCollection={(id) => {
            const dirtyTabs = openTabsRef.current.some((item) => item.draft.collectionId === id && tabDirty(item));
            confirmDelete(t, () => void run(async () => {
              await apiCollectionDelete(id);
              for (const item of [...openTabsRef.current]) {
                if (item.draft.collectionId === id) dropTab(item.key);
              }
              await refresh();
            }), dirtyTabs ? t("zdx.text.api.deleteCollectionDirty") : undefined);
          }}
          onExportCollection={(collection) => void run(async () => {
            const exported = await apiExportCollection(collection.id, t("zdx.label.api.export"), exportName(collection.name));
            if (exported.path) setNotice(t("zdx.text.api.exported"));
          })}
          onVariables={setVariables}
          onRenameFolder={(collectionId, folder) => ask(t("zdx.label.api.rename"), folder.name, (name) => void run(async () => {
            await apiFolderSave(folder.id, collectionId, folder.parentId, name);
            await refresh();
          }))}
          onDeleteFolder={(id) => confirmDelete(t, () => void run(async () => {
            await apiFolderDelete(id);
            dropFolderTabs(id);
            await refresh();
          }), folderHasDirty(id) ? t("zdx.text.api.deleteFolderDirty") : undefined)}
          onRenameRequest={(request) => ask(t("zdx.label.api.rename"), request.name, (name) => void run(async () => {
            const open = openTabsRef.current.find((item) => item.draft.id === request.id);
            if (open) {
              if (open.draft.collectionId == null) {
                setError(t("zdx.text.api.needCollection"));
                return;
              }
              const next = { ...open.draft, name };
              await apiRequestSave(next);
              const tabs = openTabsRef.current.map((item) => (item.key === open.key ? { ...item, draft: next, baseline: draftKey(next) } : item));
              openTabsRef.current = tabs;
              setOpenTabs(tabs);
            } else {
              const saved = await apiRequestGet(request.id);
              await apiRequestSave({
                id: saved.id,
                name,
                collectionId: saved.collectionId,
                folderId: saved.folderId,
                document: saved.document,
                authSecret: saved.authSecret,
              });
            }
            await refresh();
          }))}
          onDuplicateRequest={(request) => ask(t("zdx.label.api.duplicate"), request.name, (name) => void run(async () => {
            const copied = await apiRequestDuplicate(request.id, name);
            await refresh();
            await openSaved(copied.id);
          }))}
          onCopyCurl={(request) => void run(async () => {
            const open = openTabsRef.current.find((item) => item.draft.id === request.id);
            if (open) {
              await copyCurl(open.draft);
              return;
            }
            const saved = await apiRequestGet(request.id);
            const document = normalizeDocument(saved.document, defaults);
            if (!document) {
              setError(t("zdx.text.api.curlMissing"));
              return;
            }
            await copyCurl({
              id: saved.id,
              name: saved.name,
              collectionId: saved.collectionId,
              folderId: saved.folderId,
              document,
              authSecret: saved.authSecret,
            });
          })}
          onDeleteRequest={(id) => {
            const open = openTabsRef.current.find((item) => item.draft.id === id);
            if (open && tabDirty(open)) {
              setClosing({ key: open.key, intent: "delete" });
              return;
            }
            confirmDelete(t, () => void run(() => removeRequest(id)));
          }}
          onMoveCollection={(id, direction) => void run(async () => {
            const ids = collections.slice().sort((left, right) => left.sort - right.sort || left.id - right.id).map((item) => item.id);
            const next = moveId(ids, id, direction);
            if (!next) return;
            await apiReorder("collection", null, null, next);
            await refresh();
          })}
          onMoveFolder={(collection, folder, direction) => void moveRows("folder", collection, folder.parentId, siblingFolderIds(collection.folders, folder.parentId), folder.id, direction)}
          onMoveRequest={(collection, request, direction) => void moveRows("request", collection, request.folderId, siblingRequestIds(collection.requests, request.folderId), request.id, direction)}
          onDeleteHistory={(id) => void run(async () => {
            await apiHistoryDelete(id);
            await refresh();
          })}
          onClearHistory={() => confirmDelete(t, () => void run(async () => {
            await apiHistoryClear();
            await refresh();
          }))}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {openTabs.length > 0 && (
            <Tabs
              className="shrink-0"
              type="editable-card"
              hideAdd
              size="small"
              activeKey={activeTab ?? undefined}
              onChange={selectTab}
              onEdit={(target, action) => {
                if (action === "remove" && typeof target === "string") requestClose(target);
              }}
              styles={{ body: { display: "none" }, content: { display: "none" } }}
              items={openTabs.map((item, index) => {
                const unsaved = tabDirty(item);
                const name = item.draft.name.trim() || t("zdx.text.api.untitled");
                const mark = requestMark(item.draft.document.protocol, draftMethod(item.draft), undefined);
                const method = mark.text || t("zdx.label.api.protocolGrpc");
                const url = item.draft.document.http?.url.trim() ?? "";
                return {
                  key: item.key,
                  label: (
                    <Dropdown
                      trigger={["contextMenu"]}
                      menu={{
                        items: [
                          { key: "close", label: t("zdx.label.api.close"), onClick: () => requestClose(item.key) },
                          { key: "others", label: t("zdx.label.api.closeOthers"), disabled: openTabs.length < 2, onClick: () => closeTabs(tabCloseTargets(openTabs.map((tab) => tab.key), item.key, "others"), item.key) },
                          { key: "right", label: t("zdx.label.api.closeRight"), disabled: index === openTabs.length - 1, onClick: () => closeTabs(tabCloseTargets(openTabs.map((tab) => tab.key), item.key, "right"), item.key) },
                          { key: "all", label: t("zdx.label.api.closeAll"), onClick: () => closeTabs(tabCloseTargets(openTabs.map((tab) => tab.key), item.key, "all"), null) },
                          { type: "divider" },
                          { key: "duplicate", label: t("zdx.label.api.duplicate"), disabled: item.draft.id == null, onClick: () => duplicateOpen(item) },
                          { key: "rename", label: t("zdx.label.api.rename"), onClick: () => renameOpen(item) },
                          { key: "url", label: t("zdx.label.api.copyUrl"), disabled: !url, onClick: () => { void navigator.clipboard.writeText(url).then(() => setNotice(t("zdx.text.api.copied"))).catch(() => undefined); } },
                          { key: "curl", label: t("zdx.label.api.copyCurl"), disabled: item.draft.document.protocol === "grpc" || item.draft.document.protocol === "websocket" || item.draft.document.protocol === "socketio", onClick: () => void run(() => copyCurl(item.draft)) },
                        ],
                      }}
                    >
                      <span className="inline-flex items-center gap-1" onContextMenu={(event) => event.preventDefault()}>
                        <span style={{ color: mark.colored ? methodColor(method) : token.colorTextSecondary }}>{method}</span>
                        <span className="max-w-40 truncate" title={name}>{name}</span>
                        {unsaved ? <span style={{ color: token.colorWarning }}>{t("zdx.label.api.unsaved")}</span> : null}
                      </span>
                    </Dropdown>
                  ),
                };
              })}
            />
          )}
        {draft && activeTab ? (
        <Splitter orientation="vertical" className="min-h-0 min-w-0 flex-1">
          <Splitter.Panel defaultSize="46%" min={220}>
              <RequestEditor
                key={activeTab}
                draft={draft}
                collections={collections}
                protoSets={protoSets}
                methods={methods}
                sending={sending}
                dirty={dirty}
                baseUrl={environments.environments.find((item) => item.id === environments.activeId)?.baseUrl ?? ""}
                onDraft={setActiveDraft}
                onSave={() => void saveDraft()}
                onSend={() => void send()}
                onCancel={() => {
                  if (exchangeId != null) void apiExchangeCancel(exchangeId).catch(report);
                }}
                onFrame={(text) => {
                  if (exchangeId == null) return;
                  void apiExchangeFrame(exchangeId, text).catch(report);
                }}
                canFrame={exchangeId != null}
                onImportProto={() => {
                  const key = activeTabRef.current;
                  void run(async () => {
                    const imported = await apiProtoImport(t("zdx.label.api.importProto"));
                    if (!imported.id || !key) return;
                    setNotice(t("zdx.text.api.imported"));
                    await refresh();
                    const live = openTabsRef.current.find((item) => item.key === key);
                    const grpc = live?.draft.document.protocol === "grpc" ? live.draft.document.grpc : undefined;
                    if (!live || !grpc) return;
                    const next: Draft = {
                      ...live.draft,
                      document: { protocol: "grpc", grpc: { ...grpc, protoSetId: imported.id, service: "", method: "" } },
                    };
                    const tabs = openTabsRef.current.map((item) => (item.key === key ? { ...item, draft: next } : item));
                    openTabsRef.current = tabs;
                    setOpenTabs(tabs);
                  });
                }}
                onDeleteProto={(id) => confirmDelete(t, () => void run(async () => {
                  await apiProtoDelete(id);
                  await refresh();
                }))}
              />
          </Splitter.Panel>
          <Splitter.Panel min={160}>
            <ResponsePane
              key={activeTab ?? "empty"}
              view={view}
              sending={sending}
              document={draft?.document ?? null}
              onClearExample={draft?.document.http?.example ? () => {
                const http = draft.document.http;
                if (!http) return;
                setActiveDraft({ ...draft, document: { ...draft.document, http: { ...http, example: null } } });
              } : undefined}
              onSaveExample={draft?.document.protocol === "http" ? () => {
                const http = draft.document.http;
                if (!http) return;
                const body = (view.bodyText || view.result?.bodyPreview || "").slice(0, 65536);
                if (!body) return;
                setActiveDraft({
                  ...draft,
                  document: {
                    ...draft.document,
                    http: {
                      ...http,
                      example: {
                        status: view.result?.status ?? 0,
                        contentType: view.result?.contentType ?? "",
                        body,
                      },
                    },
                  },
                });
                setNotice(t("zdx.text.api.exampleSaved"));
              } : undefined}
              onSaveBody={() => {
                const historyId = view.result?.historyId;
                if (historyId == null) return;
                const extension = view.result?.bodyKind === "json" ? "json" : view.result?.bodyKind === "binary" ? "bin" : "txt";
                void run(async () => {
                  const saved = await apiSaveBody(historyId, t("zdx.label.api.saveBody"), `response.${extension}`);
                  if (saved.path) setNotice(t("zdx.text.api.exported"));
                });
              }}
            />
          </Splitter.Panel>
        </Splitter>
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.api.pickRequest")} />
          </div>
        )}
        </div>
      </div>
      <Modal
        open={closing != null}
        title={t(closing?.intent === "delete" ? "zdx.text.api.deleteDirtyTitle" : closing?.intent === "closeMany" ? "zdx.text.api.closeManyTitle" : "zdx.text.api.closeDirtyTitle")}
        onCancel={() => setClosing(null)}
        footer={(
          <Flex gap={8} justify="flex-end">
            <Button icon={<CloseOutlined />} onClick={() => setClosing(null)}>{t("zdx.label.api.cancel")}</Button>
            <Button
              danger={closing?.intent === "delete"}
              icon={closing?.intent === "delete" ? <DeleteOutlined /> : <UndoOutlined />}
              onClick={() => {
                const pending = closing;
                if (!pending) return;
                setClosing(null);
                if (pending.intent === "closeMany") {
                  dropTabs(pending.keys, pending.prefer);
                  return;
                }
                if (pending.intent === "delete") {
                  const id = openTabsRef.current.find((item) => item.key === pending.key)?.draft.id;
                  if (id != null) void run(() => removeRequest(id));
                  return;
                }
                dropTab(pending.key);
              }}
            >
              {t(closing?.intent === "delete" ? "zdx.label.api.delete" : "zdx.label.api.dontSave")}
            </Button>
            {closing?.intent !== "closeMany" && (
              <Button
                type="primary"
                icon={<SaveOutlined />}
                onClick={() => {
                  if (closing) void saveClosing(closing);
                }}
              >
                {t("zdx.label.api.save")}
              </Button>
            )}
          </Flex>
        )}
      >
        {closing?.intent === "closeMany"
          ? t("zdx.text.api.closeMany")
          : t(closing?.intent === "delete" ? "zdx.text.api.deleteDirty" : "zdx.text.api.closeDirty", {
            name: openTabs.find((item) => item.key === closing?.key)?.draft.name.trim() || t("zdx.text.api.untitled"),
          })}
      </Modal>
      <NameDialog
        open={namer != null}
        title={namer?.title ?? ""}
        initial={namer?.initial ?? ""}
        onCancel={() => setNamer(null)}
        onSubmit={(name) => {
          const submit = namer?.submit;
          setNamer(null);
          submit?.(name);
        }}
      />
      <VariableDialog
        open={variables != null}
        title={t("zdx.label.api.variables")}
        scope="collection"
        ownerId={variables?.id ?? 0}
        variables={variables?.variables ?? []}
        onClose={() => setVariables(null)}
        onChanged={() => void refresh()}
        onError={setError}
      />
      <EnvironmentDialog
        open={envOpen}
        environments={environments.environments}
        activeId={environments.activeId}
        onClose={() => setEnvOpen(false)}
        onChanged={() => void refresh()}
        onError={setError}
      />
      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onChanged={setSettings}
        onError={setError}
      />
    </Page>
  );

  async function moveRows(kind: "folder" | "request", collection: Collection, parentId: number | null, ids: number[], id: number, direction: -1 | 1) {
    const next = moveId(ids, id, direction);
    if (!next) return;
    await run(async () => {
      await apiReorder(kind, collection.id, parentId, next);
      await refresh();
    });
  }
}

function confirmDelete(t: (key: string) => string, onOk: () => void, content?: string) {
  Modal.confirm({
    title: t("zdx.text.api.confirmDelete"),
    content,
    okText: t("zdx.label.api.delete"),
    cancelText: t("zdx.label.api.cancel"),
    okButtonProps: { danger: true },
    onOk,
  });
}

function exportName(name: string) {
  const cleaned = name.replace(/[\\/]/g, "-").slice(0, 70);
  return `${cleaned || "collection"}.json`;
}

export function ApiPlace({ onNotice, onError }: { profile: unknown; onNotice: (message: string) => void; onError: (message: string) => void }) {
  const { t } = useTranslation();
  const [path, setPath] = useState("");
  useEffect(() => {
    void apiSettingsGet().then((settings) => setPath(settings.dbPath)).catch((caught: unknown) => onError(apiErrorText(t, toApiError(caught))));
  }, [onError, t]);
  return (
    <SettingRow label={t("zdx.label.api.data")} description={path || t("zdx.text.api.disabled")}>
      <Button disabled={!path} onClick={() => void reveal(path, t, onNotice, onError)}>{t("zdx.label.system.reveal")}</Button>
    </SettingRow>
  );
}

export function ApiExport({ onNotice, onError }: { profile: unknown; onNotice: (message: string) => void; onError: (message: string) => void }) {
  const { t } = useTranslation();
  const [collections, setCollections] = useState<Collection[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => {
    void apiCollections().then(setCollections).catch((caught: unknown) => onError(apiErrorText(t, toApiError(caught))));
  }, [onError, t]);
  return (
    <SettingRow label={t("zdx.label.api.exportCollection")} description={t("zdx.text.api.exportHint")}>
      <Space>
        <Select
          aria-label={t("zdx.label.api.collection")}
          value={selected ?? undefined}
          placeholder={t("zdx.label.api.collection")}
          style={{ minWidth: 180 }}
          options={collections.map((collection) => ({ value: collection.id, label: collection.name }))}
          onChange={setSelected}
        />
        <Button
          icon={<ExportOutlined />}
          disabled={selected == null}
          onClick={() => {
            const collection = collections.find((item) => item.id === selected);
            if (!collection) return;
            void apiExportCollection(collection.id, t("zdx.label.api.export"), exportName(collection.name))
              .then((saved) => { if (saved.path) onNotice(t("zdx.text.api.exported")); })
              .catch((caught: unknown) => onError(apiErrorText(t, toApiError(caught))));
          }}
        >
          {t("zdx.label.api.export")}
        </Button>
        <Button
          icon={<ImportOutlined />}
          onClick={() => {
            void apiImportCollection(t("zdx.label.api.import"))
              .then((saved) => { if (saved.path) onNotice(t("zdx.text.api.imported")); })
              .catch((caught: unknown) => onError(apiErrorText(t, toApiError(caught))));
          }}
        >
          {t("zdx.label.api.import")}
        </Button>
      </Space>
    </SettingRow>
  );
}

function reveal(path: string, t: (key: string) => string, onNotice: (message: string) => void, onError: (message: string) => void) {
  void import("@tauri-apps/plugin-opener").then(({ revealItemInDir }) => revealItemInDir(path)).then(() => onNotice("")).catch(() => onError(t("zdx.text.api.error.storage")));
}
