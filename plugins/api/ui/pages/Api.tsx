import ScopeAuthDialog from "@plugins/api/ui/components/ScopeAuthDialog";
import SpecDialog from "@plugins/api/ui/components/SpecDialog";
import HistoryDialog from "@plugins/api/ui/components/HistoryDialog";
import { VariableContext } from "@plugins/api/ui/components/VariableInput";
import { extractValues, resolveDraft, validVariable, validPath, variableNames } from "@plugins/api/ui/workflow";
import { historyRequest } from "@plugins/api/ui/history";
import { listen } from "@tauri-apps/api/event";
import { CheckOutlined, CloseOutlined, DeleteOutlined, EnvironmentOutlined, ExportOutlined, ImportOutlined, PlayCircleOutlined, PoweroffOutlined, ReloadOutlined, SaveOutlined, UndoOutlined } from "@ant-design/icons";
import { Splitter } from "antd";
import { eventMatchesShortcut } from "@pixo/plugin-sdk";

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
  apiVariableSave,
} from "@plugins/api/ui/api";
import CollectionPane, {protocolItems} from "@plugins/api/ui/components/CollectionPane";
import { NameDialog, SettingsDialog, VariableDialog } from "@plugins/api/ui/components/Dialogs";
import { EnvironmentDialog } from "@plugins/api/ui/components/EnvironmentDialog";
import RequestEditor from "@plugins/api/ui/components/RequestEditor";
import ResponsePane, { type ResponseView } from "@plugins/api/ui/components/ResponsePane";
import { draftMethod, methodColor, requestMark } from "@plugins/api/ui/method";
import { parseCurl, toCurl, type CurlImport } from "@plugins/api/ui/curl";
import { draftKey, grpcDocument, httpDocument, moveId, normalizeDocument, siblingFolderIds, siblingRequestIds, streamDocument } from "@plugins/api/ui/model";
import { joinBytes } from "@plugins/api/ui/response";
import { apiErrorText } from "@plugins/api/ui/message";
import { SAVE_REQUEST_SHORTCUT } from "@plugins/api/ui/saveShortcut";
import { folderSubtreeIds, requestTabKey, retargetTab, scratchTabKey, tabCloseTargets, tabsAfterClose, tabsAfterCloseMany } from "@plugins/api/ui/tabs";
import type { ApiSettings, ApiStatus, Collection, Draft, Environments, ProtoMethod, ProtoSet, RequestProtocol } from "@plugins/api/ui/types";
import { Page } from "@pixo/plugin-sdk";
import { SettingRow } from "@pixo/plugin-sdk";
import { ToolState } from "@pixo/plugin-sdk";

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
  const [historyOpen, setHistoryOpen] = useState(false);
  const [specOpen, setSpecOpen] = useState(false);
  const [scope, setScope] = useState<{collection: Collection; folderId: number | null} | null>(null);
  const [protoSets, setProtoSets] = useState<ProtoSet[]>([]);
  const [methods, setMethods] = useState<ProtoMethod[]>([]);
  const [openTabs, setOpenTabs] = useState<OpenTab[]>([]);
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, updateNotice] = useState<{ text: string } | null>(null);
  function setNotice(text: string) {
    updateNotice(text ? { text } : null);
  }
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => updateNotice(null), 2500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const location = useLocation();
  const navigate = useNavigate();
  const launched = useRef("");
  const [sideBySide, setSideBySide] = useState(() => {
    try { return localStorage.getItem("pixo-api-horizontal") === "true"; }
    catch { return false; }
  });
  const editorArea = useRef<HTMLDivElement>(null);
  const [editorWidth, setEditorWidth] = useState(0);
  const wide = editorWidth >= 800;
  useEffect(() => {
    const area = editorArea.current;
    if (!area) return;
    const observer = new ResizeObserver(([entry]) => setEditorWidth(entry.contentRect.width));
    observer.observe(area);
    return () => observer.disconnect();
  }, [status?.enabled, Boolean(settings)]);
  const horizontal = wide && sideBySide;
  const [maxResponse, setMaxResponse] = useState(false);
  const [ratios, setRatios] = useState(() => {
    function read(id: string, fallback: number) {
      try { return Math.min(85, Math.max(15, Number(localStorage.getItem(id)) || fallback)); }
      catch { return fallback; }
    }
    return { beside: read("pixo-api-beside", 54), below: read("pixo-api-below", 52) };
  });
  const direction = horizontal ? "beside" : "below";
  const share = ratios[direction];
  useEffect(() => { setMaxResponse(false); }, [activeTab]);
  const [initialWidth] = useState(() => {
    try {
      const saved = localStorage.getItem("pixo-api-sidebar");
      return saved === "0" ? 0 : Math.max(196, Math.min(420, Number(saved) || 240));
    }
    catch { return 240; }
  });
  const [filter, setFilter] = useState("");
  const [curlOpen, setCurlOpen] = useState(false);
  const [curlText, setCurlText] = useState("");
  const [curlError, setCurlError] = useState("");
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
  const suggestions = useMemo(() => variableNames(
    (settings?.globalVariableNames ?? []).map(name => ({name})),
    collections.find(c => c.id === draft?.collectionId)?.variables ?? [],
    environments.environments.find(e => e.id === environments.activeId)?.variables ?? [],
  ), [settings,collections,draft?.collectionId,environments]);
  const defaults = settings ?? { timeoutSeconds: 30, followRedirects: true, hasCa: false, dbPath: "" };

  const report = useCallback((caught: unknown) => {
    const request = caught instanceof ApiRequestError ? caught : toApiError(caught);
    setError(apiErrorText(t, request));
  }, [t]);

  const refresh = useCallback(async () => {
    const [nextCollections, nextEnvironments, nextSets, nextSettings] = await Promise.all([
      apiCollections(),
      apiEnvironments(),
      apiProtoSets(),
      apiSettingsGet(),
    ]);
    setCollections(nextCollections);
    setEnvironments(nextEnvironments);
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
      if (message.payload) void refresh().catch(report);
      setStatus((current) => (current ? { ...current, enabled: message.payload === true } : current));
    });
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [refresh, report]);

  useEffect(() => {
    function guard(event: Event) {
      if (openTabsRef.current.some(tabDirty)) event.preventDefault();
    }
    window.addEventListener("pixo:before-disable:api", guard);
    return () => window.removeEventListener("pixo:before-disable:api", guard);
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

  useEffect(() => {
    if (!status?.enabled || location.pathname !== "/api" || launched.current === location.key) return;
    const id = Number((location.state as { focus?: string } | null)?.focus);
    if (!Number.isSafeInteger(id) || id < 1) return;
    launched.current = location.key;
    void openSaved(id);
    navigate("/api", { replace: true, state: null });
  }, [status?.enabled, location.key, location.pathname, location.state, navigate]);

  async function copyCurl(draft: Draft) {
    if ((draft.document.protocol !== "http" && draft.document.protocol !== "sse") || !draft.document.http) {
      setError(t("zdx.text.api.curlMissing"));
      return;
    }
    const baseUrl = environments.environments.find((item) => item.id === environments.activeId)?.baseUrl ?? "";
    const resolved = resolveDraft(draft, collections);
    const curl = toCurl(resolved.document.http ?? draft.document.http, resolved.authSecret, baseUrl, draft.document.protocol === "sse");
    if (!curl) {
      setError(t("zdx.text.api.curlMissing"));
      return;
    }
    await navigator.clipboard.writeText(curl);
    setNotice(t("zdx.text.api.copied"));
  }

  function openRequest(collectionId: number | null, folderId: number | null, protocol: RequestProtocol, curl?: CurlImport) {
    const key = scratchTabKey(tabSeed.current);
    tabSeed.current += 1;
    const base = protocol === "grpc"
      ? grpcDocument(defaults)
      : protocol === "sse" || protocol === "websocket" || protocol === "socketio"
        ? streamDocument(protocol, defaults)
        : httpDocument(defaults);
    if (collectionId && !curl) {
      const target = protocol === "grpc" ? base.grpc : base.http;
      if (target) target.auth = {kind:"inherit"};
    }
    const http = base.http && curl
      ? { ...base.http, method: curl.method, url: curl.url, query: curl.query, headers: curl.headers, body: curl.body, auth: curl.auth }
      : base.http;
    const next: Draft = {
      id: null,
      name: t("zdx.text.api.untitled"),
      collectionId,
      folderId,
      document: { ...base, http },
      authSecret: curl?.authSecret ?? "",
    };
    openTab({ key, draft: next, baseline: draftKey(next), view: emptyView });
  }

  function applyCurlImport() {
    const parsed = parseCurl(curlText);
    if (!parsed) {
      setCurlError(t("zdx.text.api.curlInvalid"));
      return;
    }
    setCurlOpen(false);
    setCurlText("");
    setCurlError("");
    openRequest(null, null, "http", parsed);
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
    const snapshot = resolveDraft(item.draft, collections);
    const rules = snapshot.document.protocol === "http" ? snapshot.document.http?.extractions ?? [] : [];
    const owner = (scope: string) => scope === "environment" ? environments.activeId : snapshot.collectionId;
    if (rules.length && (!status?.keychain || rules.some(rule => !owner(rule.scope) || !validVariable.test(rule.name) || !validPath.test(rule.path))
        || new Set(rules.map(rule => rule.scope + ":" + rule.name)).size !== rules.length)) {
      setError(t("zdx.text.api.invalidRules"));
      return;
    }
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
      if (rules.length && result.status && result.status >= 200 && result.status < 300) {
        try {
          const values = extractValues(result.truncated ? "" : body || result.bodyPreview || "", rules);
          for (const value of values) {
            const id = owner(value.scope);
            if (id) await apiVariableSave(value.scope, id, value.name, value.value, true);
          }
          setNotice(t("zdx.text.api.extracted", {count:values.length}));
        } catch (error) {
          setError(error instanceof ApiRequestError ? apiErrorText(t,error) : t("zdx.text.api.extractFailed"));
        }
      }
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
    if (historyOpen || scope || specOpen || namer != null || settingsOpen || envOpen || variables != null || curlOpen) return;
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
      fill padded={false}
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
      {notice && <div role="status" className="pointer-events-none fixed inset-x-0 top-14 z-50 flex justify-center">
        <span className="inline-flex items-center gap-2 rounded-lg px-4 py-2" style={{background:token.colorBgElevated,boxShadow:token.boxShadowSecondary}}>
          <CheckOutlined style={{color:token.colorSuccess}}/>{notice.text}
        </span>
      </div>}
      {!status.keychain && <Alert type="warning" showIcon message={t("zdx.text.api.keychain")} />}
      <Splitter className="min-h-0 min-w-0 flex-1" onResizeEnd={sizes => {
        if (!Number.isFinite(sizes[0])) return;
        try { localStorage.setItem("pixo-api-sidebar", String(sizes[0])); } catch { /* Session only. */ }
      }}>
        <Splitter.Panel min={196} max="45%" defaultSize={initialWidth} collapsible={{ start: true, end: true, showCollapsibleIcon: true }}>
        <CollectionPane
          onHistory={() => setHistoryOpen(true)}
          onSpec={() => setSpecOpen(true)}
          onScopeAuth={(collection,folderId) => setScope({collection,folderId})}
          collections={collections}
          activeId={draft?.id ?? null}
          liveMethods={liveMethods}
          filter={filter}
          onFilter={setFilter}
          onOpenRequest={(id) => void openSaved(id)}
          onNewCollection={() => ask(t("zdx.label.api.newCollection"), "", (name) => void run(async () => {
            await apiCollectionSave(null, name);
            await refresh();
          }))}
          onImportCurl={() => {
            setCurlError("");
            setCurlOpen(true);
          }}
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
          onNewRequest={openRequest}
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
        />
        </Splitter.Panel>
        <Splitter.Panel min={440}>
        <div ref={editorArea} className="flex h-full min-h-0 min-w-0 flex-1 flex-col px-4 pb-3 pt-2" style={{boxSizing:"border-box"}}>
          {openTabs.length > 0 && (
            <Tabs
              className="shrink-0"
              tabBarStyle={{marginBottom:12}}
              tabBarExtraContent={<Space size={4}>
                <Dropdown trigger={["click"]} menu={{items:protocolItems(t,protocol=>openRequest(draft?.collectionId ?? null,draft?.folderId ?? null,protocol))}}>
                  <Button type="text" size="small" aria-label={t("zdx.label.api.newRequest")} icon={<PlusOutlined/>}/>
                </Dropdown>
                <Button size="small" type="text" aria-pressed={maxResponse} onClick={() => setMaxResponse(value => !value)}>
                  {t(maxResponse ? "zdx.label.api.restoreEditor" : "zdx.label.api.expandResponse")}
                </Button>
                {wide && <Segmented size="small" aria-label={t("zdx.label.api.arrange")}
                value={horizontal ? "beside" : "below"}
                options={["below","beside"].map(value => ({value,label:t("zdx.label.api."+value)}))}
                onChange={value => {
                  setSideBySide(value === "beside");
                  try { localStorage.setItem("pixo-api-horizontal",String(value === "beside")); } catch { /* Session only */ }
                }} />}</Space>}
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
                        <span style={{ color: mark.colored ? methodColor(method,token.colorText) : token.colorTextSecondary }}>{method}</span>
                        <span className="max-w-40 truncate" title={name}>{name}</span>
                        {unsaved ? <span aria-label={t("zdx.label.api.unsaved")} title={t("zdx.label.api.unsaved")} style={{color:token.colorWarning}}>●</span> : null}
                      </span>
                    </Dropdown>
                  ),
                };
              })}
            />
          )}
        {draft && activeTab ? (
        // Ant Design caches the measured axis until the container changes size.
        <Splitter key={direction} orientation={horizontal ? "horizontal" : "vertical"} className="min-h-0 min-w-0 flex-1"
          onResize={([request,response]) => {
            if (maxResponse || !request || !response) return;
            const value = 100 * request / (request + response);
            setRatios(previous => ({...previous, [direction]: value}));
          }}
          onResizeEnd={([request,response]) => {
            if (maxResponse || !request || !response) return;
            const value = Math.round(100 * request / (request + response));
            setRatios(previous => ({...previous, [direction]: value}));
            try { localStorage.setItem("pixo-api-" + direction, String(value)); } catch { /* Session only */ }
          }}>
          <Splitter.Panel size={maxResponse ? 0 : (horizontal ? Math.max(42000 / editorWidth, Math.min(100 - 32000 / editorWidth, share)) : share) + "%"}
            style={horizontal ? { paddingInlineEnd: 14, boxSizing: "border-box" } : { paddingBottom: 8, boxSizing: "border-box" }}
            resizable={!maxResponse} min={maxResponse ? 0 : horizontal ? 420 : 210}>
              <VariableContext.Provider value={suggestions}>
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
              </VariableContext.Provider>
          </Splitter.Panel>
          <Splitter.Panel min={horizontal ? 320 : 120} style={{ paddingTop: horizontal || maxResponse ? 0 : 8, boxSizing: "border-box" }}>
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
          <div className="flex min-h-0 flex-1 overflow-auto">
            <div className="m-auto flex w-full max-w-[520px] flex-col gap-4 p-5">
              <Typography.Title level={4} style={{margin:0}}>{t("zdx.label.api.newRequest")}</Typography.Title>
              <div className="grid grid-cols-2 gap-2">
                {protocolItems(t,protocol => openRequest(null,null,protocol)).map(choice =>
                  <Button key={choice.key} onClick={choice.onClick} style={{height:52,justifyContent:"start"}}>{choice.label}</Button>
                )}
                <Button style={{height:52}} icon={<ImportOutlined />} onClick={() => {setCurlError(""); setCurlOpen(true);}}>
                  {t("zdx.label.api.importCurl")}
                </Button>
              </div>
              <Flex gap={8} wrap>
                <Button icon={<ImportOutlined/>} onClick={()=>setSpecOpen(true)}>{t("zdx.label.api.spec")}</Button>
                <Button icon={<HistoryOutlined/>} onClick={()=>setHistoryOpen(true)}>{t("zdx.label.api.history")}</Button>
              </Flex>
            </div>
          </div>
        )}
        </div>
        </Splitter.Panel>
      </Splitter>
      {scope && <ScopeAuthDialog {...scope} onClose={() => setScope(null)} onSaved={() => {
        setScope(null);
        setNotice(t("zdx.text.api.saved"));
        void refresh().catch(report);
      }}/>}
      {specOpen && <SpecDialog defaults={defaults} collections={collections}
        editing={new Set(openTabs.flatMap(tab => tab.draft.id && tab.draft.collectionId ? [tab.draft.collectionId] : []))}
        onClose={() => setSpecOpen(false)} onImported={(message) => {
          setSpecOpen(false);
          setNotice(message);
          void refresh().catch(report);
        }}/>}
      {historyOpen && <HistoryDialog onClose={() => setHistoryOpen(false)} onRestore={item => {
        const document = historyRequest(item);
        if (!document) return;
        const draft: Draft = {id:null,name:item.title,collectionId:null,folderId:null,document,authSecret:""};
        openTab({key:scratchTabKey(tabSeed.current++),draft,baseline:draftKey(draft),view:emptyView});
        setHistoryOpen(false);
      }}/>}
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
      <Modal
        open={curlOpen}
        title={t("zdx.label.api.importCurl")}
        okText={t("zdx.label.api.import")}
        cancelText={t("zdx.label.api.cancel")}
        onCancel={() => setCurlOpen(false)}
        onOk={applyCurlImport}
      >
        <Input.TextArea
          aria-label={t("zdx.label.api.importCurl")}
          rows={8}
          value={curlText}
          placeholder={t("zdx.placeholder.api.curl")}
          onChange={(event) => { setCurlText(event.target.value); setCurlError(""); }}
        />
        {curlError && <Alert className="mt-2" type="error" showIcon message={curlError} />}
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
