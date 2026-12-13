import { listen } from "@tauri-apps/api/event";

import {
  ApiRequestError,
  apiCollectionDelete,
  apiCollectionSave,
  apiEnvironmentActivate,
  apiEnvironments,
  apiExchangeCancel,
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
import { EnvironmentDialog, NameDialog, SettingsDialog, VariableDialog } from "@plugins/api/ui/components/Dialogs";
import RequestEditor from "@plugins/api/ui/components/RequestEditor";
import ResponsePane, { type ResponseView } from "@plugins/api/ui/components/ResponsePane";
import { draftKey, httpDocument, moveId, normalizeDocument, siblingFolderIds, siblingRequestIds } from "@plugins/api/ui/model";
import { apiErrorText } from "@plugins/api/ui/message";
import type { ApiSettings, ApiStatus, Collection, Draft, Environments, HistoryItem, ProtoMethod, ProtoSet } from "@plugins/api/ui/types";
import Page from "@/components/Page";
import { SettingRow } from "@/components/SettingGroup";
import ToolState from "@/components/ToolState";

const emptyView: ResponseView = { result: null, bodyText: "", messages: [], error: "", liveStatus: "" };

export default function ApiPage() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<ApiStatus | null>(null);
  const [settings, setSettings] = useState<ApiSettings | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [environments, setEnvironments] = useState<Environments>({ activeId: null, environments: [] });
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [protoSets, setProtoSets] = useState<ProtoSet[]>([]);
  const [methods, setMethods] = useState<ProtoMethod[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState("");
  const [view, setView] = useState<ResponseView>(emptyView);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<"collections" | "history">("collections");
  const [filter, setFilter] = useState("");
  const [sending, setSending] = useState(false);
  const [exchangeId, setExchangeId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [envOpen, setEnvOpen] = useState(false);
  const [variables, setVariables] = useState<Collection | null>(null);
  const [namer, setNamer] = useState<{ title: string; initial: string; submit: (name: string) => void } | null>(null);

  const dirty = draft != null && draftKey(draft) !== baseline;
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

  function guard(action: () => void) {
    if (!dirty) {
      action();
      return;
    }
    Modal.confirm({
      title: t("zdx.text.api.dirtyTitle"),
      content: t("zdx.text.api.dirty"),
      okText: t("zdx.label.api.discard"),
      cancelText: t("zdx.label.api.keep"),
      okButtonProps: { danger: true },
      onOk: action,
    });
  }

  function adopt(next: Draft) {
    setDraft(next);
    setBaseline(draftKey(next));
    setError("");
  }

  async function openSaved(id: number) {
    try {
      const saved = await apiRequestGet(id);
      const document = normalizeDocument(saved.document, defaults) ?? httpDocument(defaults);
      adopt({
        id: saved.id,
        name: saved.name,
        collectionId: saved.collectionId,
        folderId: saved.folderId,
        document,
        authSecret: saved.authSecret,
      });
      setView(emptyView);
    } catch (caught) {
      report(caught);
    }
  }

  function openHistory(item: HistoryItem) {
    const document = normalizeDocument(item.request, defaults);
    if (!document) {
      setError(t("zdx.text.api.error.import_invalid"));
      return;
    }
    adopt({ id: null, name: item.title, collectionId: null, folderId: null, document, authSecret: "" });
    setView({
      result: {
        protocol: item.protocol,
        status: typeof item.summary.status === "number" ? item.summary.status : undefined,
        reason: typeof item.summary.reason === "string" ? item.summary.reason : undefined,
        grpcStatus: typeof item.summary.grpcStatus === "number" ? item.summary.grpcStatus : undefined,
        grpcMessage: typeof item.summary.grpcMessage === "string" ? item.summary.grpcMessage : undefined,
        timeMs: typeof item.summary.timeMs === "number" ? item.summary.timeMs : undefined,
        size: typeof item.summary.size === "number" ? item.summary.size : undefined,
        finalUrl: typeof item.summary.finalUrl === "string" ? item.summary.finalUrl : undefined,
        truncated: item.summary.truncated === true,
      },
      bodyText: "",
      messages: [],
      error: item.error ? apiErrorText(t, { code: item.error, params: {} }) : "",
      liveStatus: "",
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
    if (!draft) return;
    setSending(true);
    setError("");
    setView(emptyView);
    const decoder = new TextDecoder();
    let body = "";
    try {
      const result = await apiExchangeSend(
        draft,
        draft.name || t("zdx.text.api.untitled"),
        (event) => {
          if (event.kind === "started" && typeof event.exchangeId === "number") setExchangeId(event.exchangeId);
          if (event.kind === "status") {
            setView((current) => ({
              ...current,
              liveStatus: t("zdx.text.api.httpStatus", { status: event.status ?? 0, reason: event.reason ?? "" }),
              result: { ...(current.result ?? {}), protocol: "http", status: event.status, reason: event.reason, headers: event.headers, finalUrl: event.finalUrl },
            }));
          }
          if (event.kind === "message") setView((current) => ({ ...current, messages: [...current.messages, event.json] }));
          if (event.kind === "trailer") {
            setView((current) => ({
              ...current,
              liveStatus: t("zdx.text.api.grpcStatus", { status: event.grpcStatus ?? 0, message: event.grpcMessage ?? "" }),
            }));
          }
        },
        (bytes) => {
          body += decoder.decode(bytes, { stream: true });
          setView((current) => ({ ...current, bodyText: body }));
        },
      );
      setView((current) => ({
        ...current,
        result,
        messages: current.messages.length > 0 ? current.messages : result.preview ?? [],
        bodyText: result.bodyKind === "binary" ? "" : body || result.bodyPreview || "",
        error: "",
        liveStatus: "",
      }));
      await refresh();
    } catch (caught) {
      const request = toApiError(caught);
      if (request.code !== "cancelled") setView((current) => ({ ...current, error: apiErrorText(t, request) }));
      await refresh().catch(() => undefined);
    } finally {
      setSending(false);
      setExchangeId(null);
    }
  }

  async function saveDraft() {
    if (!draft) return;
    if (draft.collectionId == null) {
      setError(t("zdx.text.api.needCollection"));
      return;
    }
    await run(async () => {
      const saved = await apiRequestSave(draft);
      adopt({ ...draft, id: saved.id });
      setNotice(t("zdx.text.api.saved"));
      await refresh();
    });
  }

  if (!status || (!settings && status.enabled)) {
    return (
      <Page title={t("zdx.label.api.title")} description={t("zdx.text.api.description")}>
        {error ? (
          <Space direction="vertical">
            <Alert type="error" showIcon message={error} />
            <Button onClick={() => void refresh().then(() => setError("")).catch(report)}>{t("zdx.label.api.retry")}</Button>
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
          action={<Button type="primary" onClick={() => void run(async () => { setStatus(await apiSetEnabled(true)); await refresh(); })}>{t("zdx.label.api.enable")}</Button>}
        />
      </Page>
    );
  }

  return (
    <Page
      fill
      title={t("zdx.label.api.title")}
      description={t("zdx.text.api.description")}
      extra={
        <Space>
          <Select
            aria-label={t("zdx.label.api.environment")}
            value={environments.activeId ?? 0}
            style={{ minWidth: 160 }}
            options={[
              { value: 0, label: t("zdx.label.api.noEnvironment") },
              ...environments.environments.map((environment) => ({ value: environment.id, label: environment.name })),
            ]}
            onChange={(id) => void run(async () => {
              await apiEnvironmentActivate(id === 0 ? null : id);
              await refresh();
            })}
          />
          <Button onClick={() => setEnvOpen(true)}>{t("zdx.label.api.manageEnvironments")}</Button>
          <Button aria-label={t("zdx.label.api.settings")} icon={<SettingOutlined />} onClick={() => setSettingsOpen(true)} />
          <Button onClick={() => void run(async () => setStatus(await apiSetEnabled(false)))}>{t("zdx.label.api.disable")}</Button>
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
          filter={filter}
          tab={tab}
          onFilter={setFilter}
          onTab={setTab}
          onOpenRequest={(id) => guard(() => void openSaved(id))}
          onOpenHistory={(item) => guard(() => openHistory(item))}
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
          onNewRequest={(collectionId, folderId) => guard(() => adopt({
            id: null,
            name: t("zdx.text.api.untitled"),
            collectionId,
            folderId,
            document: httpDocument(defaults),
            authSecret: "",
          }))}
          onRenameCollection={(collection) => ask(t("zdx.label.api.rename"), collection.name, (name) => void run(async () => {
            await apiCollectionSave(collection.id, name);
            await refresh();
          }))}
          onDeleteCollection={(id) => confirmDelete(t, () => void run(async () => {
            await apiCollectionDelete(id);
            if (draft?.collectionId === id) setDraft(null);
            await refresh();
          }))}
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
            await refresh();
          }))}
          onRenameRequest={(request) => ask(t("zdx.label.api.rename"), request.name, (name) => void run(async () => {
            if (draft?.id === request.id) {
              if (draft.collectionId == null) {
                setError(t("zdx.text.api.needCollection"));
                return;
              }
              const next = { ...draft, name };
              await apiRequestSave(next);
              adopt(next);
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
          onDeleteRequest={(id) => confirmDelete(t, () => void run(async () => {
            await apiRequestDelete(id);
            if (draft?.id === id) setDraft(null);
            await refresh();
          }))}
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
        {draft ? (
          <RequestEditor
            draft={draft}
            collections={collections}
            protoSets={protoSets}
            methods={methods}
            sending={sending}
            onDraft={setDraft}
            onSave={() => void saveDraft()}
            onSend={() => void send()}
            onCancel={() => {
              if (exchangeId != null) void apiExchangeCancel(exchangeId).catch(report);
            }}
            onImportProto={() => void run(async () => {
              const imported = await apiProtoImport(t("zdx.label.api.importProto"));
              if (!imported.id) return;
              setNotice(t("zdx.text.api.imported"));
              await refresh();
              if (draft.document.protocol === "grpc") {
                const grpc = draft.document.grpc;
                if (grpc) setDraft({ ...draft, document: { ...draft.document, grpc: { ...grpc, protoSetId: imported.id, service: "", method: "" } } });
              }
            })}
            onDeleteProto={(id) => confirmDelete(t, () => void run(async () => {
              await apiProtoDelete(id);
              await refresh();
            }))}
          />
        ) : (
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <Empty description={t("zdx.text.api.pickRequest")} />
          </div>
        )}
        <ResponsePane
          view={view}
          sending={sending}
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
      </div>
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

function confirmDelete(t: (key: string) => string, onOk: () => void) {
  Modal.confirm({
    title: t("zdx.text.api.confirmDelete"),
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
      <Button disabled={!path} onClick={() => void reveal(path, t, onNotice, onError)}>{t("zdx.label.api.reveal")}</Button>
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
