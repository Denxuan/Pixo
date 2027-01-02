import { inheritedAuth } from "@plugins/api/ui/workflow";
import { RequestSections } from "@plugins/api/ui/components/SectionBar";
import VariableInput from "@plugins/api/ui/components/VariableInput";
import ExtractionEditor from "@plugins/api/ui/components/ExtractionEditor";
import { ClearOutlined, FolderOpenOutlined, SaveOutlined, SendOutlined, StopOutlined } from "@ant-design/icons";
import { eventMatchesShortcut, formatShortcut, isApplePlatform } from "@pixo/plugin-sdk";

import { apiPickFile } from "@plugins/api/ui/api";
import { SAVE_REQUEST_SHORTCUT, SEND_REQUEST_SHORTCUT } from "@plugins/api/ui/saveShortcut";
import { parseCurl } from "@plugins/api/ui/curl";
import DescriptionPreview from "@plugins/api/ui/components/DescriptionPreview";
import FieldList, { ParamTable } from "@plugins/api/ui/components/FieldList";
import JsonEditor from "@plugins/api/ui/components/JsonEditor";
import { methodColor } from "@plugins/api/ui/method";
import { bodySelection, formatJsonText, RAW_LANGUAGES, selectBodyMode, selectRawLanguage, type BodyMode, type RawLanguage } from "@plugins/api/ui/bodyMode";
import { blankGrpc, blankHttp, folderPath } from "@plugins/api/ui/model";
import { appendPathToken, bodyCount, enabledFieldCount, removePathToken, syncPathFields } from "@plugins/api/ui/params";
import type { Auth, Body, Collection, Draft, Part, ProtoMethod, ProtoSet } from "@plugins/api/ui/types";
import { API_STATUSES, HTTP_METHODS } from "@plugins/api/ui/types";

const ParentAuth = createContext<string>("");

export default function RequestEditor({
  draft,
  collections,
  protoSets,
  methods,
  sending,
  dirty,
  baseUrl,
  onDraft,
  onSave,
  onSend,
  onCancel,
  onFrame,
  canFrame,
  onImportProto,
  onDeleteProto,
}: {
  draft: Draft;
  collections: Collection[];
  protoSets: ProtoSet[];
  methods: ProtoMethod[];
  sending: boolean;
  dirty: boolean;
  baseUrl: string;
  onDraft: (draft: Draft) => void;
  onSave: () => void;
  onSend: () => void;
  onCancel: () => void;
  onFrame: (text: string) => void;
  canFrame: boolean;
  onImportProto: () => void;
  onDeleteProto: (id: number) => void;
}) {
  const { t } = useTranslation();
  const http = draft.document.http ?? blankHttp({ timeoutSeconds: 30, followRedirects: true });
  const grpc = draft.document.grpc ?? blankGrpc({ timeoutSeconds: http.timeoutSeconds });
  const collection = collections.find((item) => item.id === draft.collectionId) ?? null;
  const parent = inheritedAuth(collection,draft.folderId);
  const summary = parent?.auth.kind === "disabled" ? t("zdx.label.api.authNone") : parent
    ? t("zdx.text.api.authSource", {method:t("zdx.label.api."+parent.auth.kind),name:parent.variable})
    : t("zdx.label.api.globalAuth");
  const customMethod = !HTTP_METHODS.includes(http.method as (typeof HTTP_METHODS)[number]);
  const services = [...new Set(methods.map((method) => method.service))];
  const serviceMethods = methods.filter((method) => method.service === grpc.service);

  function patchHttp(next: typeof http) {
    const protocol = draft.document.protocol === "sse" || draft.document.protocol === "websocket" || draft.document.protocol === "socketio" ? draft.document.protocol : "http";
    onDraft({ ...draft, document: { ...draft.document, protocol, http: next, grpc: draft.document.grpc } });
  }

  function patchGrpc(next: typeof grpc) {
    onDraft({ ...draft, document: { ...draft.document, protocol: "grpc", http: draft.document.http, grpc: next } });
  }

  const { token } = antdTheme.useToken();
  const send = () => {
    if (!sending) onSend();
  };

  async function chooseFile() {
    const picked = await apiPickFile(t("zdx.label.api.chooseFile"));
    return picked.path;
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col gap-2 overflow-auto"
      onKeyDownCapture={(event) => {
        if (draft.document.protocol !== "http" && draft.document.protocol !== "sse") return;
        if (!event.currentTarget.contains(event.target as Node) || event.nativeEvent.isComposing) return;
        if (!eventMatchesShortcut(event, SEND_REQUEST_SHORTCUT)) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) send();
      }}
    >
      <Flex gap={4} align="center" className="shrink-0">
        <Popover trigger="click" placement="bottomLeft" title={t("zdx.label.api.locationTitle")}
          content={<div className="flex w-64 flex-col gap-2">
            <Select
              aria-label={t("zdx.label.api.collection")}
              value={draft.collectionId ?? undefined}
              placeholder={t("zdx.label.api.collection")}
              options={collections.map(item => ({ value: item.id, label: item.name }))}
              onChange={collectionId => onDraft({ ...draft, collectionId, folderId: null })}
            />
            <Select
              disabled={!collection}
              aria-label={t("zdx.label.api.folder")}
              value={draft.folderId ?? 0}
              options={[
                { value: 0, label: t("zdx.label.api.folderRoot") },
                ...(collection?.folders ?? []).map(folder => ({ value: folder.id, label: folderPath(collection?.folders ?? [], folder.id) })),
              ]}
              onChange={folderId => onDraft({ ...draft, folderId: folderId || null })}
            />
          </div>}>
          <Button type="text" size="small" style={{maxWidth:"46%",color:token.colorTextSecondary}}
            aria-label={t("zdx.label.api.locationTitle")} icon={<FolderOpenOutlined />}>
            <span className="truncate">{collection?.name ?? t("zdx.label.api.chooseCollection")}</span>
            {collection && draft.folderId && <span className="truncate">/ {folderPath(collection.folders,draft.folderId)}</span>}
            <span aria-hidden="true">▾</span>
          </Button>
        </Popover>
        <span aria-hidden="true" style={{color:token.colorTextQuaternary}}>/</span>
        <Input variant="borderless" size="small"
          aria-label={t("zdx.label.api.name")}
          placeholder={t("zdx.placeholder.api.name")}
          value={draft.name}
          onChange={event => onDraft({ ...draft, name: event.target.value })}
          style={{ flex:1, minWidth:56, fontWeight:600 }}
        />
        <Tooltip title={t("zdx.label.api.saveShortcut", { shortcut: formatShortcut(SAVE_REQUEST_SHORTCUT, isApplePlatform()) })}>
          <Button aria-label={t("zdx.label.api.save")} type="text" size="small" style={{color:dirty ? token.colorPrimaryText : token.colorTextSecondary}} icon={<SaveOutlined />} onClick={onSave}>{t("zdx.label.api.save")}</Button>
        </Tooltip>
      </Flex>

      <ParentAuth.Provider value={summary}>
      {draft.document.protocol === "grpc" ? (
        <GrpcForm
          request={grpc}
          authSecret={draft.authSecret}
          protoSets={protoSets}
          services={services}
          methods={serviceMethods}
          sending={sending}
          onChange={patchGrpc}
          onSecret={(authSecret) => onDraft({ ...draft, authSecret })}
          onSend={send}
          onCancel={onCancel}
          onImportProto={onImportProto}
          onDeleteProto={onDeleteProto}
        />
      ) : draft.document.protocol === "websocket" || draft.document.protocol === "socketio" ? (
        <SocketForm
          mode={draft.document.protocol}
          request={http}
          authSecret={draft.authSecret}
          sending={sending}
          canFrame={canFrame}
          onChange={patchHttp}
          onSecret={(authSecret) => onDraft({ ...draft, authSecret })}
          onSend={send}
          onCancel={onCancel}
          onFrame={onFrame}
        />
      ) : (
        <HttpForm
          request={http}
          authSecret={draft.authSecret}
          baseUrl={baseUrl}
          customMethod={customMethod}
          variant={draft.document.protocol === "sse" ? "sse" : "http"}
          sending={sending}
          onPickFile={chooseFile}
          onChange={patchHttp}
          onSecret={(authSecret) => onDraft({ ...draft, authSecret })}
          onSend={send}
          onCancel={onCancel}
        />
      )}
      </ParentAuth.Provider>
    </div>
  );
}

function HttpForm({
  request,
  authSecret,
  baseUrl,
  customMethod,
  variant,
  sending,
  onPickFile,
  onChange,
  onSecret,
  onSend,
  onCancel,
}: {
  request: NonNullable<Draft["document"]["http"]>;
  authSecret: string;
  baseUrl: string;
  customMethod: boolean;
  variant: "http" | "sse";
  sending: boolean;
  onPickFile: () => Promise<string | null>;
  onChange: (request: NonNullable<Draft["document"]["http"]>) => void;
  onSecret: (secret: string) => void;
  onSend: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [curlOpen, setCurlOpen] = useState(false);
  const [curlText, setCurlText] = useState("");
  const [curlError, setCurlError] = useState("");
  const relative = !request.url.includes("://");
  const showBase = relative && baseUrl.trim().length > 0;

  function applyCurl() {
    const parsed = parseCurl(curlText);
    if (!parsed) {
      setCurlError(t("zdx.text.api.curlInvalid"));
      return;
    }
    onChange({
      ...request,
      method: parsed.method,
      url: parsed.url,
      query: parsed.query,
      headers: parsed.headers,
      body: parsed.body,
      auth: parsed.auth,
    });
    if (parsed.auth.kind !== "none") onSecret(parsed.authSecret);
    setCurlOpen(false);
    setCurlText("");
    setCurlError("");
  }

  return (
    <>
      {showBase && (
        <Typography.Text type="secondary" ellipsis={{ tooltip: baseUrl }} className="shrink-0">
          {t("zdx.text.api.baseAddress", { url: baseUrl })}
        </Typography.Text>
      )}
      <Flex gap={8} align="center" className="shrink-0">
        <div className="min-w-0 flex-1">
          <Space.Compact block size="large">
            <Select
              aria-label={t("zdx.label.api.method")}
              value={customMethod ? "__custom" : request.method}
              style={{ width: 104, flexShrink: 0, fontSize: 13, fontWeight: 600 }}
              options={[
                ...HTTP_METHODS.map((method) => ({ value: method, label: <span style={{ color: methodColor(method, token.colorText) }}>{method}</span> })),
                { value: "__custom", label: t("zdx.label.api.customMethod") },
              ]}
              onChange={(method) => onChange({ ...request, method: method === "__custom" ? "" : method })}
            />
            {customMethod && (
              <Input
                aria-label={t("zdx.label.api.customMethod")}
                placeholder={t("zdx.placeholder.api.method")}
                value={request.method}
                style={{ width: 84, flexShrink: 0 }}
                onChange={(event) => onChange({ ...request, method: event.target.value })}
              />
            )}
            <VariableInput
              aria-label={t("zdx.label.api.url")}
              placeholder={showBase ? t("zdx.placeholder.api.path") : t("zdx.placeholder.api.url")}
              value={request.url}
              style={{ minWidth: 0, flex: 1, fontFamily: "ui-monospace, monospace", fontSize: 13 }}
              onPressEnter={(event) => {
                if (!event.nativeEvent.isComposing && !event.repeat) onSend();
              }}
              onValue={(url) => {
                onChange({ ...request, url, path: syncPathFields(url, request.path) });
              }}
            />
          </Space.Compact>
        </div>
        <Tooltip title={t("zdx.label.api.importCurl")}>
          <Button type="text" aria-label={t("zdx.label.api.importCurl")} icon={<ImportOutlined />} onClick={() => { setCurlError(""); setCurlOpen(true); }} />
        </Tooltip>
        {sending ? (
          <Button size="large" danger icon={<StopOutlined />} onClick={onCancel}>{t("zdx.label.api.cancel")}</Button>
        ) : (
          <Tooltip title={t("zdx.label.api.sendShortcut", { shortcut: formatShortcut(SEND_REQUEST_SHORTCUT, isApplePlatform()) })}>
            <Button size="large" style={{ fontSize: 14, fontWeight: 600 }} type="primary" icon={<SendOutlined />} onClick={onSend}>{t("zdx.label.api.send")}</Button>
          </Tooltip>
        )}
      </Flex>
      <Modal
        open={curlOpen}
        title={t("zdx.label.api.importCurl")}
        okText={t("zdx.label.api.import")}
        cancelText={t("zdx.label.api.cancel")}
        onCancel={() => setCurlOpen(false)}
        onOk={applyCurl}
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
      <div className="min-h-30 flex-1 overflow-hidden">
      <RequestSections
        items={[
          {
            key: "headers",
            label: <RequestTab label={t("zdx.label.api.tabHeader")} count={enabledFieldCount(request.headers)} />,
            children: <ParamTable compact title={t("zdx.label.api.commonHeader")} rows={request.headers} onChange={(headers) => onChange({ ...request, headers })} />,
          },
          {
            key: "query",
            label: <RequestTab label={t("zdx.label.api.tabQuery")} count={enabledFieldCount(request.query)} />,
            children: <ParamTable compact title={t("zdx.label.api.tabQuery")} rows={request.query} onChange={(query) => onChange({ ...request, query })} />,
          },
          {
            key: "path",
            label: <RequestTab label={t("zdx.label.api.tabPath")} count={enabledFieldCount(syncPathFields(request.url, request.path))} />,
            children: (
              <ParamTable
                title={t("zdx.label.api.tabPath")}
                rows={syncPathFields(request.url, request.path)}
                lockNames
                hint={t("zdx.text.api.pathHint")}
                onChange={(path) => {
                  const current = syncPathFields(request.url, request.path);
                  const removed = current.filter((field) => !path.some((item) => item.name === field.name));
                  const url = removed.reduce((next, field) => removePathToken(next, field.name), request.url);
                  onChange({ ...request, url, path: syncPathFields(url, path) });
                }}
                onAdd={() => {
                  const url = appendPathToken(request.url);
                  onChange({ ...request, url, path: syncPathFields(url, request.path) });
                }}
              />
            ),
          },
          {
            key: "body",
            label: <RequestTab label={t("zdx.label.api.tabBody")} count={bodyCount(request.body)} />,
            children: <BodyEditor body={request.body} onPickFile={onPickFile} onChange={(body) => onChange({ ...request, body })} />,
          },
          {
            key: "auth",
            label: t("zdx.label.api.auth"),
            children: <AuthEditor auth={request.auth} secret={authSecret} onAuth={(auth) => onChange({ ...request, auth })} onSecret={onSecret} />,
          },
          {
            key: "cookie",
            label: <RequestTab label={t("zdx.label.api.cookies")} count={enabledFieldCount(request.cookies)} />,
            children: <ParamTable compact title={t("zdx.label.api.cookies")} rows={request.cookies} onChange={(cookies) => onChange({ ...request, cookies })} />,
          },
          {
            key: "extract",
            label: <RequestTab label={t("zdx.label.api.extract")} count={request.extractions?.length ?? 0} />,
            children: <ExtractionEditor rules={request.extractions ?? []} onChange={extractions => onChange({...request,extractions})} />,
          },
          {
            key: "doc",
            label: t("zdx.label.api.doc"),
            children: <ApiDoc request={request} onChange={onChange} />,
          },
          {
            key: "settings",
            label: t("zdx.label.api.requestSettings"),
            children: <RequestSettings request={request} onChange={onChange} />,
          },
        ].filter((item) => variant === "http" || (item.key !== "body" && item.key !== "extract"))}
      />
      </div>
    </>
  );
}

function GrpcForm({
  request,
  authSecret,
  protoSets,
  services,
  methods,
  sending,
  onChange,
  onSecret,
  onSend,
  onCancel,
  onImportProto,
  onDeleteProto,
}: {
  request: NonNullable<Draft["document"]["grpc"]>;
  authSecret: string;
  protoSets: ProtoSet[];
  services: string[];
  methods: ProtoMethod[];
  sending: boolean;
  onChange: (request: NonNullable<Draft["document"]["grpc"]>) => void;
  onSecret: (secret: string) => void;
  onSend: () => void;
  onCancel: () => void;
  onImportProto: () => void;
  onDeleteProto: (id: number) => void;
}) {
  const { t } = useTranslation();
  const selected = methods.find((method) => method.method === request.method);
  const blocked = selected?.kind === "client" || selected?.kind === "bidi";
  return (
    <>
      <Flex gap={8} align="center" className="shrink-0">
        <Input
          aria-label={t("zdx.label.api.address")}
          placeholder={t("zdx.placeholder.api.address")}
          value={request.address}
          style={{ flex: "1 1 180px", minWidth: 140 }}
          onPressEnter={onSend}
          onChange={(event) => onChange({ ...request, address: event.target.value })}
        />
        <Flex align="center" gap={6} className="shrink-0">
          <Switch size="small" checked={request.tls} onChange={(tls) => onChange({ ...request, tls })} />
          <span>{t("zdx.label.api.tls")}</span>
        </Flex>
        <Tooltip title={blocked ? t("zdx.text.api.grpcBlocked") : t("zdx.label.api.send")}>
          <span>
            <Button type="primary" aria-label={t("zdx.label.api.send")} icon={<SendOutlined />} loading={sending} disabled={blocked} onClick={onSend} />
          </span>
        </Tooltip>
        {sending && (
          <Tooltip title={t("zdx.label.api.cancel")}>
            <Button aria-label={t("zdx.label.api.cancel")} icon={<StopOutlined />} onClick={onCancel} />
          </Tooltip>
        )}
      </Flex>
      <Flex gap={8} align="center" wrap className="shrink-0">
        <Select
          aria-label={t("zdx.label.api.proto")}
          value={request.protoSetId || undefined}
          placeholder={t("zdx.label.api.proto")}
          style={{ flex: "1 1 160px", minWidth: 140 }}
          options={protoSets.map((set) => ({ value: set.id, label: set.name }))}
          onChange={(protoSetId) => onChange({ ...request, protoSetId, service: "", method: "" })}
        />
        <Tooltip title={t("zdx.label.api.importProto")}>
          <Button aria-label={t("zdx.label.api.importProto")} icon={<FolderOpenOutlined />} onClick={onImportProto} />
        </Tooltip>
        <Tooltip title={t("zdx.label.api.deleteProto")}>
          <span>
            <Button aria-label={t("zdx.label.api.deleteProto")} icon={<DeleteOutlined />} disabled={!request.protoSetId} onClick={() => onDeleteProto(request.protoSetId)} />
          </span>
        </Tooltip>
        <Select
          aria-label={t("zdx.label.api.service")}
          value={request.service || undefined}
          placeholder={t("zdx.label.api.service")}
          style={{ flex: "1 1 160px", minWidth: 140 }}
          options={services.map((service) => ({ value: service, label: service }))}
          onChange={(service) => onChange({ ...request, service, method: "" })}
        />
        <Select
          aria-label={t("zdx.label.api.methodName")}
          value={request.method || undefined}
          placeholder={t("zdx.label.api.methodName")}
          style={{ flex: "1 1 160px", minWidth: 140 }}
          options={methods.map((method) => ({ value: method.method, label: `${method.method} · ${t(`zdx.label.api.kind.${method.kind}`)}` }))}
          onChange={(method) => onChange({ ...request, method })}
        />
      </Flex>
      {blocked && <Alert className="shrink-0" type="warning" showIcon message={t("zdx.text.api.grpcBlocked")} />}
      <div className="min-h-0 flex-1 overflow-auto">
      <RequestSections
        items={[
          {
            key: "json",
            label: t("zdx.label.api.json"),
            children: <JsonEditor value={request.json} label={t("zdx.label.api.json")} height="320px" onChange={(json) => onChange({ ...request, json })} />,
          },
          {
            key: "metadata",
            label: <RequestTab label={t("zdx.label.api.metadata")} count={enabledFieldCount(request.metadata)} />,
            children: <FieldList rows={request.metadata} nameLabel={t("zdx.label.api.name")} valueLabel={t("zdx.label.api.value")} onChange={(metadata) => onChange({ ...request, metadata })} />,
          },
          {
            key: "auth",
            label: t("zdx.label.api.auth"),
            children: <AuthEditor auth={request.auth} secret={authSecret} onAuth={(auth) => onChange({ ...request, auth })} onSecret={onSecret} />,
          },
          {
            key: "settings",
            label: t("zdx.label.api.requestSettings"),
            children: (
              <div className="flex flex-col gap-3">
                <Timeout value={request.timeoutSeconds} onChange={(timeoutSeconds) => onChange({ ...request, timeoutSeconds })} />
                <Checkbox checked={request.insecureTls} onChange={(event) => onChange({ ...request, insecureTls: event.target.checked })}>
                  {t("zdx.label.api.insecureTls")}
                </Checkbox>
                {request.insecureTls && <Alert type="warning" showIcon message={t("zdx.text.api.insecureTls")} />}
              </div>
            ),
          },
        ]}
      />
      </div>
    </>
  );
}

function RequestTab({ label, count }: { label: string; count: number }) {
  const { token } = antdTheme.useToken();
  const { i18n } = useTranslation();
  return (
    <span className="inline-flex items-center gap-1">
      {label}
      {count > 0 && (
        <span className="rounded px-1 text-xs" style={{ color: token.colorPrimaryText, background: token.colorPrimaryBg }}>
          {count.toLocaleString(i18n.language)}
        </span>
      )}
    </span>
  );
}

function BodyEditor({ body, onPickFile, onChange }: { body: Body; onPickFile: () => Promise<string | null>; onChange: (body: Body) => void }) {
  const { t } = useTranslation();
  const selection = bodySelection(body);
  const text = body.kind === "json" || body.kind === "text" ? body.text : "";
  const showEditor = selection.mode === "raw" || selection.mode === "msgpack";
  const jsonEditor = selection.mode === "msgpack" || selection.language === "json";
  return (
    <div className={showEditor ? "flex h-full min-h-0 flex-col gap-2" : "flex flex-col gap-2"}>
      <Flex align="center" gap={8} wrap>
        <Radio.Group
          value={selection.mode}
          onChange={(event) => onChange(selectBodyMode(body, event.target.value as BodyMode))}
        >
          <Radio value="none">{t("zdx.label.api.bodyMode.none")}</Radio>
          <Radio value="form-data">{t("zdx.label.api.bodyMode.formData")}</Radio>
          <Radio value="urlencoded">{t("zdx.label.api.bodyMode.urlencoded")}</Radio>
          <Radio value="binary">{t("zdx.label.api.bodyMode.binary")}</Radio>
          <Radio value="msgpack">{t("zdx.label.api.bodyMode.msgpack")}</Radio>
          <Radio value="raw">{t("zdx.label.api.bodyMode.raw")}</Radio>
        </Radio.Group>
        {selection.mode === "raw" && (
          <Select
            size="small"
            aria-label={t("zdx.label.api.bodyFormat")}
            value={selection.language}
            style={{ width: 132 }}
            options={RAW_LANGUAGES.map((language) => ({ value: language, label: t(`zdx.label.api.rawLanguage.${language}`) }))}
            onChange={(language) => onChange(selectRawLanguage(body, language as RawLanguage))}
          />
        )}
      </Flex>
      {showEditor && jsonEditor && (
        <Button
          type="link"
          size="small"
          className="self-start px-0"
          icon={<ReloadOutlined />}
          onClick={() => {
            const next = formatJsonText(text);
            if (next == null) return;
            onChange(selection.mode === "msgpack"
              ? { kind: "text", contentType: "application/msgpack", text: next }
              : { kind: "json", text: next });
          }}
        >
          {t("zdx.label.api.generateBody")}
        </Button>
      )}
      {showEditor && (
        <div className="min-h-0 flex-1">
        <JsonEditor
          value={text}
          label={t("zdx.label.api.body")}
          language={jsonEditor ? "json" : "text"}
          height="100%"
          minHeight="0"
          onChange={(value) => {
            if (selection.mode === "msgpack") {
              onChange({ kind: "text", contentType: "application/msgpack", text: value });
              return;
            }
            const current: Body = body.kind === "text" ? { ...body, text: value } : { kind: "json", text: value };
            onChange(selectRawLanguage(current, selection.language));
          }}
        />
        </div>
      )}
      {body.kind === "form" && <FieldList rows={body.fields} nameLabel={t("zdx.label.api.name")} valueLabel={t("zdx.label.api.value")} onChange={(fields) => onChange({ kind: "form", fields })} />}
      {body.kind === "multipart" && <PartList parts={body.fields} onPickFile={onPickFile} onChange={(fields) => onChange({ kind: "multipart", fields })} />}
      {body.kind === "file" && (
        <Flex gap={8} vertical>
          <FileChooser path={body.path} onPick={() => {
            void onPickFile().then((path) => {
              if (path) onChange({ ...body, path });
            });
          }} />
          <Input aria-label={t("zdx.label.api.contentType")} placeholder={t("zdx.placeholder.api.contentType")} value={body.contentType} onChange={(event) => onChange({ ...body, contentType: event.target.value })} />
        </Flex>
      )}
    </div>
  );
}

function PartList({ parts, onPickFile, onChange }: { parts: Part[]; onPickFile: () => Promise<string | null>; onChange: (parts: Part[]) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2">
      {parts.map((part, index) => (
        <div key={index} className="grid items-center gap-2" style={{ gridTemplateColumns: "auto 110px minmax(0, 1fr) minmax(168px, 1.4fr) auto" }}>
          <Checkbox checked={part.enabled} aria-label={t("zdx.label.api.rowEnabled")} onChange={(event) => onChange(parts.map((item, itemIndex) => itemIndex === index ? { ...item, enabled: event.target.checked } : item))} />
          <Select
            aria-label={t("zdx.label.api.partKind")}
            value={part.kind}
            style={{ width: "100%" }}
            options={[
              { value: "text", label: t("zdx.label.api.bodyText") },
              { value: "file", label: t("zdx.label.api.bodyFile") },
            ]}
            onChange={(kind) => onChange(parts.map((item, itemIndex) => {
              if (itemIndex !== index) return item;
              return kind === "file"
                ? { kind: "file", enabled: item.enabled, name: item.name, path: "" }
                : { kind: "text", enabled: item.enabled, name: item.name, value: "" };
            }))}
          />
          <Input aria-label={t("zdx.label.api.name")} placeholder={t("zdx.label.api.name")} value={part.name} onChange={(event) => onChange(parts.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} />
          {part.kind === "text" ? (
            <Input aria-label={t("zdx.label.api.value")} placeholder={t("zdx.label.api.value")} value={part.value} onChange={(event) => onChange(parts.map((item, itemIndex) => itemIndex === index && item.kind === "text" ? { ...item, value: event.target.value } : item))} />
          ) : (
            <div className="min-w-0 overflow-hidden">
              <FileChooser path={part.path} onPick={() => {
                void onPickFile().then((path) => {
                  if (!path) return;
                  onChange(parts.map((item, itemIndex) => itemIndex === index && item.kind === "file" ? { ...item, path } : item));
                });
              }} />
            </div>
          )}
          <Tooltip title={t("zdx.label.api.delete")}>
            <Button aria-label={t("zdx.label.api.delete")} icon={<DeleteOutlined />} onClick={() => onChange(parts.filter((_, itemIndex) => itemIndex !== index))} />
          </Tooltip>
        </div>
      ))}
      <Tooltip title={t("zdx.label.api.add")}>
        <Button type="dashed" aria-label={t("zdx.label.api.add")} icon={<PlusOutlined />} onClick={() => onChange([...parts, { kind: "text", enabled: true, name: "", value: "" }])} />
      </Tooltip>
    </div>
  );
}

function FileChooser({ path, onPick }: { path: string; onPick: () => void }) {
  const { t } = useTranslation();
  const name = path.split(/[/\\]/).filter(Boolean).pop() ?? "";
  return (
    <Flex gap={8} align="center" className="min-w-0 w-full">
      <Tooltip title={t("zdx.label.api.chooseFile")}>
        <Button className="shrink-0" aria-label={t("zdx.label.api.chooseFile")} icon={<FolderOpenOutlined />} onClick={onPick} />
      </Tooltip>
      <Tooltip title={path || undefined}>
        <span className="min-w-0 flex-1">
          <Typography.Text ellipsis type={name ? undefined : "secondary"}>{name || t("zdx.text.api.noFile")}</Typography.Text>
        </span>
      </Tooltip>
    </Flex>
  );
}

function BearerInput({ secret, onSecret }: { secret: string; onSecret: (value: string) => void }) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const label = t("zdx.label.api.bearerToken");
  const props = {
    "aria-label": label,
    placeholder: label,
    autoComplete: "off",
    spellCheck: false,
    autoCapitalize: "none",
    autoCorrect: "off",
    value: secret,
  };
  if (!CSS.supports("-webkit-text-security", "disc")) {
    return <Input.Password {...props} onChange={(event) => onSecret(event.target.value)} />;
  }
  const style = {
    fontFamily: "ui-monospace, monospace",
    WebkitTextSecurity: visible ? "none" : "disc",
  };
  return (
    <div className="flex flex-col gap-1">
      <Flex align="center" justify="space-between">
        <Typography.Text>{label}</Typography.Text>
        <Button size="small" type="text" onClick={() => setVisible(value => !value)}>
          {t(visible ? "zdx.label.api.hideToken" : "zdx.label.api.showToken")}
        </Button>
      </Flex>
      <Input.TextArea
        {...props}
        style={style}
        rows={5}
        onChange={(event) => onSecret(event.target.value.replace(/[\r\n]/g, ""))}
      />
    </div>
  );
}

function AuthEditor({
  auth,
  secret,
  onAuth,
  onSecret,
}: {
  auth: Auth;
  secret: string;
  onAuth: (auth: Auth) => void;
  onSecret: (secret: string) => void;
}) {
  const { t } = useTranslation();
  const source = useContext(ParentAuth);
  return (
    <div className="flex max-w-xl flex-col gap-3">
      <Select
        style={{width: 210}}
        aria-label={t("zdx.label.api.auth")}
        value={auth.kind}
        options={[
          { value: "inherit", label: t("zdx.label.api.inherit") },
          { value: "none", label: t("zdx.label.api.globalAuth") },
          { value: "disabled", label: t("zdx.label.api.authNone") },
          { value: "basic", label: t("zdx.label.api.basic") },
          { value: "bearer", label: t("zdx.label.api.bearer") },
          { value: "apikey", label: t("zdx.label.api.apikey") },
        ]}
        onChange={(kind) => {
          if (kind === "basic") onAuth({ kind: "basic", username: "" });
          else if (kind === "bearer") onAuth({ kind: "bearer" });
          else if (kind === "apikey") onAuth({ kind: "apikey", in: "header", name: "" });
          else if (kind === "inherit" || kind === "disabled" || kind === "none") onAuth({ kind });
        }}
      />
      {auth.kind === "inherit" && <div className="flex flex-col gap-2">
        <Typography.Text strong><KeyOutlined/> {source}</Typography.Text>
        <Typography.Text type="secondary">{t("zdx.text.api.inheritHint")}</Typography.Text>
      </div>}
      {auth.kind === "disabled" && <Typography.Text type="secondary">{t("zdx.text.api.noAuthHint")}</Typography.Text>}
      {auth.kind === "basic" && (
        <Input aria-label={t("zdx.label.api.username")} placeholder={t("zdx.label.api.username")} value={auth.username} onChange={(event) => onAuth({ ...auth, username: event.target.value })} />
      )}
      {auth.kind === "apikey" && (
        <Flex gap={8}>
          <Select
            aria-label={t("zdx.label.api.location")}
            value={auth.in}
            style={{ width: 140 }}
            options={[
              { value: "header", label: t("zdx.label.api.header") },
              { value: "query", label: t("zdx.label.api.queryParam") },
            ]}
            onChange={(location) => onAuth({ ...auth, in: location })}
          />
          <Input aria-label={t("zdx.label.api.keyName")} placeholder={t("zdx.label.api.keyName")} value={auth.name} onChange={(event) => onAuth({ ...auth, name: event.target.value })} />
        </Flex>
      )}
      {auth.kind === "bearer" ? (
        <BearerInput secret={secret} onSecret={onSecret} />
      ) : (auth.kind === "basic" || auth.kind === "apikey") && (
        <Input.Password
          aria-label={t("zdx.label.api.secret")}
          placeholder={t("zdx.label.api.secret")}
          value={secret}
          onChange={(event) => onSecret(event.target.value)}
        />
      )}
      {(auth.kind === "basic" || auth.kind === "apikey" || auth.kind === "bearer") && <Typography.Text type="secondary">{t("zdx.text.api.authSecretHint")}</Typography.Text>}
    </div>
  );
}

function SocketForm({
  mode,
  request,
  authSecret,
  sending,
  canFrame,
  onChange,
  onSecret,
  onSend,
  onCancel,
  onFrame,
}: {
  mode: "websocket" | "socketio";
  request: NonNullable<Draft["document"]["http"]>;
  authSecret: string;
  sending: boolean;
  canFrame: boolean;
  onChange: (request: NonNullable<Draft["document"]["http"]>) => void;
  onSecret: (secret: string) => void;
  onSend: () => void;
  onCancel: () => void;
  onFrame: (text: string) => void;
}) {
  const { t } = useTranslation();
  const [eventName, setEventName] = useState("message");
  const [text, setText] = useState("");

  function submit() {
    const value = text;
    if (!value || !canFrame) return;
    onFrame(mode === "socketio" ? JSON.stringify({ event: eventName.trim() || "message", data: value }) : value);
    setText("");
  }

  return (
    <>
      <Flex gap={8} align="center" className="shrink-0">
        <VariableInput
          aria-label={t("zdx.label.api.url")}
          placeholder={mode === "socketio" ? t("zdx.placeholder.api.socketio") : t("zdx.placeholder.api.websocket")}
          value={request.url}
          className="min-w-0 flex-1"
          onPressEnter={onSend}
          onValue={url => onChange({ ...request, url })}
        />
        <Tooltip title={sending ? t("zdx.label.api.cancel") : t("zdx.label.api.connect")}>
          <Button type="primary" aria-label={t("zdx.label.api.connect")} icon={<SendOutlined />} loading={sending} onClick={() => { if (!sending) onSend(); }} />
        </Tooltip>
        {sending && (
          <Tooltip title={t("zdx.label.api.cancel")}>
            <Button aria-label={t("zdx.label.api.cancel")} icon={<StopOutlined />} onClick={onCancel} />
          </Tooltip>
        )}
      </Flex>
      <div className="min-h-0 flex-1 overflow-hidden">
        <RequestSections
          items={[
            {
              key: "headers",
              label: <RequestTab label={t("zdx.label.api.tabHeader")} count={enabledFieldCount(request.headers)} />,
              children: <ParamTable compact title={t("zdx.label.api.commonHeader")} rows={request.headers} onChange={(headers) => onChange({ ...request, headers })} />,
            },
            {
              key: "query",
              label: <RequestTab label={t("zdx.label.api.tabQuery")} count={enabledFieldCount(request.query)} />,
              children: <ParamTable compact title={t("zdx.label.api.tabQuery")} rows={request.query} onChange={(query) => onChange({ ...request, query })} />,
            },
            {
              key: "auth",
              label: t("zdx.label.api.auth"),
              children: <AuthEditor auth={request.auth} secret={authSecret} onAuth={(auth) => onChange({ ...request, auth })} onSecret={onSecret} />,
            },
            {
              key: "cookie",
              label: <RequestTab label={t("zdx.label.api.cookies")} count={enabledFieldCount(request.cookies)} />,
              children: <ParamTable compact title={t("zdx.label.api.cookies")} rows={request.cookies} onChange={(cookies) => onChange({ ...request, cookies })} />,
            },
            {
              key: "settings",
              label: t("zdx.label.api.requestSettings"),
              children: <RequestSettings request={request} onChange={onChange} redirects={false} />,
            },
          ]}
        />
      </div>
      {sending && (
        <Flex gap={8} align="center" className="shrink-0">
          {mode === "socketio" && (
            <Input
              aria-label={t("zdx.placeholder.api.socketEvent")}
              placeholder={t("zdx.placeholder.api.socketEvent")}
              value={eventName}
              style={{ width: 140 }}
              onChange={(event) => setEventName(event.target.value)}
            />
          )}
          <Input
            aria-label={t("zdx.placeholder.api.socketMessage")}
            placeholder={t("zdx.placeholder.api.socketMessage")}
            value={text}
            maxLength={65536}
            onChange={(event) => setText(event.target.value)}
            onPressEnter={submit}
          />
          <Tooltip title={t("zdx.label.api.send")}>
            <Button aria-label={t("zdx.label.api.send")} type="primary" icon={<SendOutlined />} disabled={!canFrame || text.length === 0} onClick={submit} />
          </Tooltip>
        </Flex>
      )}
    </>
  );
}

function RequestSettings({
  request,
  onChange,
  redirects = true,
}: {
  request: NonNullable<Draft["document"]["http"]>;
  onChange: (request: NonNullable<Draft["document"]["http"]>) => void;
  redirects?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <Timeout value={request.timeoutSeconds} onChange={(timeoutSeconds) => onChange({ ...request, timeoutSeconds })} />
      {redirects && (
        <Checkbox checked={request.followRedirects} onChange={(event) => onChange({ ...request, followRedirects: event.target.checked })}>
          {t("zdx.label.api.followRedirects")}
        </Checkbox>
      )}
      <Checkbox checked={request.insecureTls} onChange={(event) => onChange({ ...request, insecureTls: event.target.checked })}>
        {t("zdx.label.api.insecureTls")}
      </Checkbox>
      {request.insecureTls && <Alert type="warning" showIcon message={t("zdx.text.api.insecureTls")} />}
    </div>
  );
}

function ApiDoc({
  request,
  onChange,
}: {
  request: NonNullable<Draft["document"]["http"]>;
  onChange: (request: NonNullable<Draft["document"]["http"]>) => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [preview, setPreview] = useState(false);
  const example = request.example;
  const json = Boolean(example && (example.contentType.includes("json") || example.body.trim().startsWith("{") || example.body.trim().startsWith("[")));
  return (
    <div className="flex max-w-3xl flex-col gap-3">
      <Flex gap={8} align="center">
        <span>{t("zdx.label.api.status")}</span>
        <Segmented
          value={request.status}
          options={API_STATUSES.map((status) => ({ value: status, label: t(`zdx.label.api.statusValue.${status}`) }))}
          onChange={(status) => {
            if (status === "developing" || status === "done" || status === "deprecated") onChange({ ...request, status });
          }}
        />
      </Flex>
      <div className="flex min-w-0 flex-col gap-2">
        <Flex align="center" justify="space-between" wrap gap={8}>
          <Typography.Text strong>{t("zdx.label.api.markdownDescription")}</Typography.Text>
          <Segmented
            size="small"
            aria-label={t("zdx.label.api.descriptionMode")}
            value={preview ? "preview" : "edit"}
            options={[
              { value: "edit", label: t("zdx.label.api.editDescription") },
              { value: "preview", label: t("zdx.label.api.previewDescription") },
            ]}
            onChange={(value) => setPreview(value === "preview")}
          />
        </Flex>
        {preview ? (
          <div className="min-h-36 rounded-md px-3 py-2" style={{ border: `1px solid ${token.colorBorder}`, background: token.colorBgContainer }}>
            {request.description.trim()
              ? <DescriptionPreview source={request.description} />
              : <Typography.Text type="secondary">{t("zdx.text.api.emptyDescription")}</Typography.Text>}
          </div>
        ) : (
          <Input.TextArea
            aria-label={t("zdx.label.api.description")}
            autoSize={{ minRows: 7, maxRows: 20 }}
            style={{ fontFamily: "ui-monospace, monospace", lineHeight: 1.6 }}
            value={request.description}
            placeholder={t("zdx.placeholder.api.apiDescription")}
            onChange={(event) => onChange({ ...request, description: event.target.value })}
          />
        )}
      </div>
      <Typography.Text>{t("zdx.label.api.example")}</Typography.Text>
      {example ? (
        <div className="flex flex-col gap-2">
          <Flex gap={8} align="center">
            {example.status > 0 && <Tag>{example.status}</Tag>}
            {example.contentType && <Typography.Text type="secondary">{example.contentType}</Typography.Text>}
            <Tooltip title={t("zdx.label.api.clearExample")}>
              <Button aria-label={t("zdx.label.api.clearExample")} icon={<ClearOutlined />} onClick={() => onChange({ ...request, example: null })} />
            </Tooltip>
          </Flex>
          {json ? (
            <JsonEditor value={example.body} label={t("zdx.label.api.example")} readOnly height="220px" />
          ) : (
            <Input.TextArea aria-label={t("zdx.label.api.example")} rows={8} readOnly value={example.body} />
          )}
        </div>
      ) : (
        <Typography.Text type="secondary">{t("zdx.text.api.noExample")}</Typography.Text>
      )}
    </div>
  );
}

function Timeout({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const { t } = useTranslation();
  return (
    <Flex gap={8} align="center">
      <span>{t("zdx.label.api.timeout")}</span>
      <InputNumber aria-label={t("zdx.label.api.timeout")} min={1} max={600} value={value} onChange={(next) => onChange(typeof next === "number" ? next : value)} />
    </Flex>
  );
}
