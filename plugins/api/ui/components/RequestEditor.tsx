import FieldList from "@plugins/api/ui/components/FieldList";
import JsonEditor from "@plugins/api/ui/components/JsonEditor";
import { blankField, blankGrpc, blankHttp, folderPath } from "@plugins/api/ui/model";
import type { Auth, Body, Collection, Draft, Part, ProtoMethod, ProtoSet } from "@plugins/api/ui/types";
import { HTTP_METHODS } from "@plugins/api/ui/types";

export default function RequestEditor({
  draft,
  collections,
  protoSets,
  methods,
  sending,
  onDraft,
  onSave,
  onSend,
  onCancel,
  onImportProto,
  onDeleteProto,
}: {
  draft: Draft;
  collections: Collection[];
  protoSets: ProtoSet[];
  methods: ProtoMethod[];
  sending: boolean;
  onDraft: (draft: Draft) => void;
  onSave: () => void;
  onSend: () => void;
  onCancel: () => void;
  onImportProto: () => void;
  onDeleteProto: (id: number) => void;
}) {
  const { t } = useTranslation();
  const http = draft.document.http ?? blankHttp({ timeoutSeconds: 30, followRedirects: true });
  const grpc = draft.document.grpc ?? blankGrpc({ timeoutSeconds: http.timeoutSeconds });
  const collection = collections.find((item) => item.id === draft.collectionId) ?? null;
  const customMethod = !HTTP_METHODS.includes(http.method as (typeof HTTP_METHODS)[number]);
  const services = [...new Set(methods.map((method) => method.service))];
  const serviceMethods = methods.filter((method) => method.service === grpc.service);

  function patchHttp(next: typeof http) {
    onDraft({ ...draft, document: { ...draft.document, protocol: "http", http: next, grpc: draft.document.grpc } });
  }

  function patchGrpc(next: typeof grpc) {
    onDraft({ ...draft, document: { ...draft.document, protocol: "grpc", http: draft.document.http, grpc: next } });
  }

  function setProtocol(protocol: string | number) {
    if (protocol !== "http" && protocol !== "grpc") return;
    onDraft({
      ...draft,
      document: {
        protocol,
        http: draft.document.http ?? blankHttp({ timeoutSeconds: grpc.timeoutSeconds, followRedirects: true }),
        grpc: draft.document.grpc ?? blankGrpc({ timeoutSeconds: http.timeoutSeconds }),
      },
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto">
      <Flex gap={8} wrap>
        <Input
          aria-label={t("zdx.label.api.name")}
          placeholder={t("zdx.placeholder.api.name")}
          value={draft.name}
          onChange={(event) => onDraft({ ...draft, name: event.target.value })}
          style={{ width: 220 }}
        />
        <Select
          aria-label={t("zdx.label.api.collection")}
          value={draft.collectionId ?? undefined}
          placeholder={t("zdx.label.api.collection")}
          style={{ minWidth: 160 }}
          options={collections.map((item) => ({ value: item.id, label: item.name }))}
          onChange={(collectionId) => onDraft({ ...draft, collectionId, folderId: null })}
        />
        <Select
          aria-label={t("zdx.label.api.folder")}
          value={draft.folderId ?? 0}
          style={{ minWidth: 160 }}
          options={[
            { value: 0, label: t("zdx.label.api.folderRoot") },
            ...(collection?.folders ?? []).map((folder) => ({ value: folder.id, label: folderPath(collection?.folders ?? [], folder.id) })),
          ]}
          onChange={(folderId) => onDraft({ ...draft, folderId: folderId === 0 ? null : folderId })}
        />
        <Segmented
          value={draft.document.protocol}
          options={[
            { value: "http", label: t("zdx.label.api.protocolHttp") },
            { value: "grpc", label: t("zdx.label.api.protocolGrpc") },
          ]}
          onChange={setProtocol}
        />
      </Flex>

      {draft.document.protocol === "http" ? (
        <HttpForm
          request={http}
          authSecret={draft.authSecret}
          customMethod={customMethod}
          sending={sending}
          onChange={patchHttp}
          onSecret={(authSecret) => onDraft({ ...draft, authSecret })}
          onSave={onSave}
          onSend={onSend}
          onCancel={onCancel}
        />
      ) : (
        <GrpcForm
          request={grpc}
          authSecret={draft.authSecret}
          protoSets={protoSets}
          services={services}
          methods={serviceMethods}
          sending={sending}
          onChange={patchGrpc}
          onSecret={(authSecret) => onDraft({ ...draft, authSecret })}
          onSave={onSave}
          onSend={onSend}
          onCancel={onCancel}
          onImportProto={onImportProto}
          onDeleteProto={onDeleteProto}
        />
      )}
    </div>
  );
}

function HttpForm({
  request,
  authSecret,
  customMethod,
  sending,
  onChange,
  onSecret,
  onSave,
  onSend,
  onCancel,
}: {
  request: NonNullable<Draft["document"]["http"]>;
  authSecret: string;
  customMethod: boolean;
  sending: boolean;
  onChange: (request: NonNullable<Draft["document"]["http"]>) => void;
  onSecret: (secret: string) => void;
  onSave: () => void;
  onSend: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Flex gap={8}>
        <Select
          aria-label={t("zdx.label.api.method")}
          value={customMethod ? "__custom" : request.method}
          style={{ width: 130 }}
          options={[
            ...HTTP_METHODS.map((method) => ({ value: method, label: method })),
            { value: "__custom", label: t("zdx.label.api.customMethod") },
          ]}
          onChange={(method) => onChange({ ...request, method: method === "__custom" ? "" : method })}
        />
        {customMethod && (
          <Input
            aria-label={t("zdx.label.api.customMethod")}
            placeholder={t("zdx.placeholder.api.method")}
            value={request.method}
            style={{ width: 120 }}
            onChange={(event) => onChange({ ...request, method: event.target.value })}
          />
        )}
        <Input
          aria-label={t("zdx.label.api.url")}
          placeholder={t("zdx.placeholder.api.url")}
          value={request.url}
          onChange={(event) => onChange({ ...request, url: event.target.value })}
        />
        <Button type="primary" icon={<SendOutlined />} loading={sending} onClick={onSend}>{t("zdx.label.api.send")}</Button>
        <Button icon={<StopOutlined />} disabled={!sending} onClick={onCancel}>{t("zdx.label.api.cancel")}</Button>
        <Button onClick={onSave}>{t("zdx.label.api.save")}</Button>
      </Flex>
      <Tabs
        items={[
          {
            key: "query",
            label: t("zdx.label.api.query"),
            children: <FieldList rows={request.query} nameLabel={t("zdx.label.api.name")} valueLabel={t("zdx.label.api.value")} onChange={(query) => onChange({ ...request, query })} />,
          },
          {
            key: "headers",
            label: t("zdx.label.api.headers"),
            children: <FieldList rows={request.headers} nameLabel={t("zdx.label.api.name")} valueLabel={t("zdx.label.api.value")} onChange={(headers) => onChange({ ...request, headers })} />,
          },
          {
            key: "body",
            label: t("zdx.label.api.body"),
            children: <BodyEditor body={request.body} onChange={(body) => onChange({ ...request, body })} />,
          },
          {
            key: "auth",
            label: t("zdx.label.api.auth"),
            children: <AuthEditor auth={request.auth} secret={authSecret} onAuth={(auth) => onChange({ ...request, auth })} onSecret={onSecret} />,
          },
          {
            key: "settings",
            label: t("zdx.label.api.requestSettings"),
            children: <RequestSettings request={request} onChange={onChange} />,
          },
        ]}
      />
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
  onSave,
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
  onSave: () => void;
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
      <Flex gap={8} wrap>
        <Input
          aria-label={t("zdx.label.api.address")}
          placeholder={t("zdx.placeholder.api.address")}
          value={request.address}
          style={{ width: 240 }}
          onChange={(event) => onChange({ ...request, address: event.target.value })}
        />
        <Button type="primary" icon={<SendOutlined />} loading={sending} disabled={blocked} onClick={onSend}>{t("zdx.label.api.send")}</Button>
        <Button icon={<StopOutlined />} disabled={!sending} onClick={onCancel}>{t("zdx.label.api.cancel")}</Button>
        <Button onClick={onSave}>{t("zdx.label.api.save")}</Button>
      </Flex>
      <Flex gap={8} wrap align="center">
        <Switch checked={request.tls} onChange={(tls) => onChange({ ...request, tls })} />
        <span>{t("zdx.label.api.tls")}</span>
        <Select
          aria-label={t("zdx.label.api.proto")}
          value={request.protoSetId || undefined}
          placeholder={t("zdx.label.api.proto")}
          style={{ minWidth: 180 }}
          options={protoSets.map((set) => ({ value: set.id, label: set.name }))}
          onChange={(protoSetId) => onChange({ ...request, protoSetId, service: "", method: "" })}
        />
        <Button icon={<FolderOpenOutlined />} onClick={onImportProto}>{t("zdx.label.api.importProto")}</Button>
        <Button icon={<DeleteOutlined />} disabled={!request.protoSetId} onClick={() => onDeleteProto(request.protoSetId)}>{t("zdx.label.api.deleteProto")}</Button>
      </Flex>
      <Flex gap={8} wrap>
        <Select
          aria-label={t("zdx.label.api.service")}
          value={request.service || undefined}
          placeholder={t("zdx.label.api.service")}
          style={{ minWidth: 220 }}
          options={services.map((service) => ({ value: service, label: service }))}
          onChange={(service) => onChange({ ...request, service, method: "" })}
        />
        <Select
          aria-label={t("zdx.label.api.methodName")}
          value={request.method || undefined}
          placeholder={t("zdx.label.api.methodName")}
          style={{ minWidth: 180 }}
          options={methods.map((method) => ({ value: method.method, label: `${method.method} · ${t(`zdx.label.api.kind.${method.kind}`)}` }))}
          onChange={(method) => onChange({ ...request, method })}
        />
      </Flex>
      {blocked && <Alert type="warning" showIcon message={t("zdx.text.api.grpcBlocked")} />}
      <Tabs
        items={[
          {
            key: "json",
            label: t("zdx.label.api.json"),
            children: <JsonEditor value={request.json} label={t("zdx.label.api.json")} onChange={(json) => onChange({ ...request, json })} />,
          },
          {
            key: "metadata",
            label: t("zdx.label.api.metadata"),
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
    </>
  );
}

function BodyEditor({ body, onChange }: { body: Body; onChange: (body: Body) => void }) {
  const { t } = useTranslation();
  const text = body.kind === "json" || body.kind === "text" ? body.text : "";
  return (
    <div className="flex flex-col gap-3">
      <Segmented
        value={body.kind}
        options={[
          { value: "none", label: t("zdx.label.api.bodyNone") },
          { value: "json", label: t("zdx.label.api.bodyJson") },
          { value: "text", label: t("zdx.label.api.bodyText") },
          { value: "form", label: t("zdx.label.api.bodyForm") },
          { value: "multipart", label: t("zdx.label.api.bodyMultipart") },
          { value: "file", label: t("zdx.label.api.bodyFile") },
        ]}
        onChange={(kind) => onChange(nextBody(String(kind), text))}
      />
      {body.kind === "json" && <JsonEditor value={body.text} label={t("zdx.label.api.body")} onChange={(value) => onChange({ kind: "json", text: value })} />}
      {body.kind === "text" && (
        <>
          <Input aria-label={t("zdx.label.api.contentType")} value={body.contentType} placeholder={t("zdx.placeholder.api.contentType")} onChange={(event) => onChange({ ...body, contentType: event.target.value })} />
          <Input.TextArea aria-label={t("zdx.label.api.body")} rows={8} value={body.text} onChange={(event) => onChange({ ...body, text: event.target.value })} />
        </>
      )}
      {body.kind === "form" && <FieldList rows={body.fields} nameLabel={t("zdx.label.api.name")} valueLabel={t("zdx.label.api.value")} onChange={(fields) => onChange({ kind: "form", fields })} />}
      {body.kind === "multipart" && <PartList parts={body.fields} onChange={(fields) => onChange({ kind: "multipart", fields })} />}
      {body.kind === "file" && (
        <Flex gap={8} vertical>
          <Input aria-label={t("zdx.label.api.filePath")} placeholder={t("zdx.placeholder.api.filePath")} value={body.path} onChange={(event) => onChange({ ...body, path: event.target.value })} />
          <Input aria-label={t("zdx.label.api.contentType")} placeholder={t("zdx.placeholder.api.contentType")} value={body.contentType} onChange={(event) => onChange({ ...body, contentType: event.target.value })} />
        </Flex>
      )}
    </div>
  );
}

function nextBody(kind: string, text: string): Body {
  if (kind === "json") return { kind: "json", text: text || "{\n}\n" };
  if (kind === "text") return { kind: "text", contentType: "text/plain", text };
  if (kind === "form") return { kind: "form", fields: [blankField()] };
  if (kind === "multipart") return { kind: "multipart", fields: [{ kind: "text", enabled: true, name: "", value: "" }] };
  if (kind === "file") return { kind: "file", path: "", contentType: "" };
  return { kind: "none" };
}

function PartList({ parts, onChange }: { parts: Part[]; onChange: (parts: Part[]) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2">
      {parts.map((part, index) => (
        <Flex gap={8} key={index} align="center">
          <Checkbox checked={part.enabled} aria-label={t("zdx.label.api.rowEnabled")} onChange={(event) => onChange(parts.map((item, itemIndex) => itemIndex === index ? { ...item, enabled: event.target.checked } : item))} />
          <Select
            aria-label={t("zdx.label.api.partKind")}
            value={part.kind}
            style={{ width: 110 }}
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
            <Input aria-label={t("zdx.label.api.filePath")} placeholder={t("zdx.placeholder.api.filePath")} value={part.path} onChange={(event) => onChange(parts.map((item, itemIndex) => itemIndex === index && item.kind === "file" ? { ...item, path: event.target.value } : item))} />
          )}
          <Button aria-label={t("zdx.label.api.delete")} icon={<DeleteOutlined />} onClick={() => onChange(parts.filter((_, itemIndex) => itemIndex !== index))} />
        </Flex>
      ))}
      <Button icon={<PlusOutlined />} onClick={() => onChange([...parts, { kind: "text", enabled: true, name: "", value: "" }])}>{t("zdx.label.api.add")}</Button>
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
  return (
    <div className="flex max-w-xl flex-col gap-3">
      <Radio.Group
        value={auth.kind}
        onChange={(event) => {
          const kind = event.target.value;
          if (kind === "basic") onAuth({ kind: "basic", username: "" });
          else if (kind === "bearer") onAuth({ kind: "bearer" });
          else if (kind === "apikey") onAuth({ kind: "apikey", in: "header", name: "" });
          else onAuth({ kind: "none" });
        }}
      >
        <Radio value="none">{t("zdx.label.api.authNone")}</Radio>
        <Radio value="basic">{t("zdx.label.api.basic")}</Radio>
        <Radio value="bearer">{t("zdx.label.api.bearer")}</Radio>
        <Radio value="apikey">{t("zdx.label.api.apikey")}</Radio>
      </Radio.Group>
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
      {auth.kind !== "none" && (
        <Input.Password
          aria-label={t("zdx.label.api.secret")}
          placeholder={t("zdx.label.api.secret")}
          value={secret}
          onChange={(event) => onSecret(event.target.value)}
        />
      )}
      {auth.kind !== "none" && <Typography.Text type="secondary">{t("zdx.text.api.authSecretHint")}</Typography.Text>}
    </div>
  );
}

function RequestSettings({
  request,
  onChange,
}: {
  request: NonNullable<Draft["document"]["http"]>;
  onChange: (request: NonNullable<Draft["document"]["http"]>) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <Timeout value={request.timeoutSeconds} onChange={(timeoutSeconds) => onChange({ ...request, timeoutSeconds })} />
      <Checkbox checked={request.followRedirects} onChange={(event) => onChange({ ...request, followRedirects: event.target.checked })}>
        {t("zdx.label.api.followRedirects")}
      </Checkbox>
      <Checkbox checked={request.insecureTls} onChange={(event) => onChange({ ...request, insecureTls: event.target.checked })}>
        {t("zdx.label.api.insecureTls")}
      </Checkbox>
      {request.insecureTls && <Alert type="warning" showIcon message={t("zdx.text.api.insecureTls")} />}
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
