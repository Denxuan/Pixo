import { CheckOutlined, CloseOutlined } from "@ant-design/icons";

import {
  apiEnvironmentActivate,
  apiEnvironmentDelete,
  apiEnvironmentSave,
  apiGlobals,
  apiGlobalsSave,
  apiVariableDelete,
  apiVariableSave,
  toApiError,
} from "@plugins/api/ui/api";
import { NameDialog } from "@plugins/api/ui/components/Dialogs";
import { ParamTable } from "@plugins/api/ui/components/FieldList";
import { apiErrorText } from "@plugins/api/ui/message";
import type { Auth, Environment, Globals, JarCookie, Variable } from "@plugins/api/ui/types";

type Page =
  | { kind: "cookies" }
  | { kind: "params" }
  | { kind: "variables" }
  | { kind: "environment"; id: number };

type EnvDraft = { id: number; name: string; baseUrl: string; variables: Variable[] };

export function EnvironmentDialog({
  open,
  environments,
  activeId,
  onClose,
  onChanged,
  onError,
}: {
  open: boolean;
  environments: Environment[];
  activeId: number | null;
  onClose: () => void;
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const onErrorRef = useRef(onError);
  const tRef = useRef(t);
  onErrorRef.current = onError;
  tRef.current = t;
  const [page, setPage] = useState<Page>({ kind: "params" });
  const [globals, setGlobals] = useState<Globals | null>(null);
  const [failed, setFailed] = useState(false);
  const [globalVars, setGlobalVars] = useState<Variable[]>([]);
  const [savedGlobalVars, setSavedGlobalVars] = useState<Variable[]>([]);
  const [envEdit, setEnvEdit] = useState<EnvDraft | null>(null);
  const [savedEnvVars, setSavedEnvVars] = useState<Variable[]>([]);
  const [naming, setNaming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [seen, setSeen] = useState(false);

  if (open && !seen) {
    setSeen(true);
    setPage({ kind: "params" });
    setGlobals(null);
    setFailed(false);
    setGlobalVars([]);
    setSavedGlobalVars([]);
    setEnvEdit(null);
    setNaming(false);
  }
  if (!open && seen) setSeen(false);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void apiGlobals()
      .then((value) => {
        if (!live) return;
        const next = normalizeGlobals(value);
        setGlobals(next);
        setGlobalVars(next.variables.map((item) => ({ ...item })));
        setSavedGlobalVars(next.variables.map((item) => ({ ...item })));
      })
      .catch((caught) => {
        if (!live) return;
        setFailed(true);
        onErrorRef.current(apiErrorText(tRef.current, toApiError(caught)));
      });
    return () => {
      live = false;
    };
  }, [open]);

  function patch(next: Partial<Globals>) {
    setGlobals((current) => (current ? { ...current, ...next } : current));
  }

  function selectEnvironment(environment: Environment) {
    setPage({ kind: "environment", id: environment.id });
    if (envEdit?.id === environment.id) return;
    setEnvEdit({
      id: environment.id,
      name: environment.name,
      baseUrl: environment.baseUrl ?? "",
      variables: environment.variables.map((item) => ({ ...item })),
    });
    setSavedEnvVars(environment.variables.map((item) => ({ ...item })));
  }

  async function run(action: () => Promise<unknown>) {
    try {
      await action();
      onChanged();
    } catch (caught) {
      onError(apiErrorText(t, toApiError(caught)));
    }
  }

  async function save(close: boolean) {
    setSaving(true);
    try {
      if (globals) await apiGlobalsSave(globals);
      const nextGlobal = await persistVariables("global", 0, globalVars, savedGlobalVars);
      setSavedGlobalVars(nextGlobal);
      if (envEdit && (page.kind === "environment" || envEdit.name.trim())) {
        await apiEnvironmentSave(envEdit.id, envEdit.name.trim(), envEdit.baseUrl.trim());
        const nextEnv = await persistVariables("environment", envEdit.id, envEdit.variables, savedEnvVars);
        setSavedEnvVars(nextEnv);
        setEnvEdit({ ...envEdit, name: envEdit.name.trim(), baseUrl: envEdit.baseUrl.trim() });
      }
      onChanged();
      if (close) onClose();
    } catch (caught) {
      onError(apiErrorText(t, toApiError(caught)));
    } finally {
      setSaving(false);
    }
  }

  const title = page.kind === "cookies"
    ? t("zdx.label.api.cookieManager")
    : page.kind === "variables"
      ? t("zdx.label.api.globalVariables")
      : page.kind === "environment"
        ? envEdit?.name || t("zdx.label.api.environment")
        : t("zdx.label.api.globalParams");
  const canSave = page.kind === "environment" ? envEdit != null : globals != null;

  return (
    <Modal
      open={open}
      title={null}
      closable={false}
      width={960}
      centered
      styles={{
        header: { display: "none" },
        body: { padding: 0, overflow: "hidden" },
        container: { padding: 0, overflow: "hidden" },
        wrapper: { overflow: "hidden" },
      }}
      onCancel={onClose}
      footer={null}
    >
      <div className="flex min-h-0 overflow-hidden" style={{ height: "min(560px, calc(100vh - 64px))" }}>
        <div className="flex min-h-0 w-52 shrink-0 flex-col overflow-hidden" style={{ borderRight: `1px solid ${token.colorBorderSecondary}` }}>
          <div className="min-h-0 flex-1 overflow-auto py-2">
            <div className="px-3 pb-1 pt-2">
              <Typography.Text type="secondary">{t("zdx.label.api.globalSection")}</Typography.Text>
            </div>
            <NavButton selected={page.kind === "cookies"} label={t("zdx.label.api.cookieManager")} onClick={() => setPage({ kind: "cookies" })} />
            <NavButton selected={page.kind === "params"} label={t("zdx.label.api.globalParams")} onClick={() => setPage({ kind: "params" })} />
            <NavButton selected={page.kind === "variables"} label={t("zdx.label.api.globalVariables")} onClick={() => setPage({ kind: "variables" })} />
            <div className="px-3 pb-1 pt-3">
              <Typography.Text type="secondary">{t("zdx.label.api.environmentSection")}</Typography.Text>
            </div>
            {environments.map((environment) => (
              <NavButton
                key={environment.id}
                selected={page.kind === "environment" && page.id === environment.id}
                label={environment.name}
                mark={environment.id === activeId ? t("zdx.label.api.active") : undefined}
                onClick={() => selectEnvironment(environment)}
              />
            ))}
          </div>
          <div className="p-2">
            <Button block type="dashed" icon={<PlusOutlined />} onClick={() => setNaming(true)}>{t("zdx.label.api.newEnvironment")}</Button>
          </div>
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <Flex align="center" justify="space-between" className="shrink-0 px-4 py-3" style={{ borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
            <Typography.Text strong>{title}</Typography.Text>
            <Button type="text" aria-label={t("zdx.label.api.close")} icon={<CloseOutlined />} onClick={onClose} />
          </Flex>
          <div className="min-h-0 flex-1 overflow-auto p-4">
            {page.kind === "environment" && envEdit ? (
              <EnvironmentEditor
                draft={envEdit}
                active={envEdit.id === activeId}
                onChange={setEnvEdit}
                onActivate={() => void run(() => apiEnvironmentActivate(envEdit.id))}
                onClear={() => void run(() => apiEnvironmentActivate(null))}
                onDelete={() => void run(async () => {
                  await apiEnvironmentDelete(envEdit.id);
                  setPage({ kind: "params" });
                  setEnvEdit(null);
                })}
              />
            ) : globals ? (
              page.kind === "cookies" ? (
                <div className="flex flex-col gap-3">
                  <Alert type="info" showIcon message={t("zdx.text.api.cookieJarHint")} />
                  <JarTable rows={globals.jar} onChange={(jar) => patch({ jar })} />
                </div>
              ) : page.kind === "variables" ? (
                <VariableEditor rows={globalVars} onChange={setGlobalVars} />
              ) : (
                <div className="flex flex-col gap-3">
                  <Alert type="info" showIcon message={t("zdx.text.api.globalParamsHint")} />
                  <Tabs
                    size="small"
                    defaultActiveKey="headers"
                    items={[
                      { key: "headers", label: t("zdx.label.api.tabHeader"), children: <ParamTable title={t("zdx.label.api.systemHeader")} rows={globals.headers} onChange={(headers) => patch({ headers })} /> },
                      { key: "body", label: t("zdx.label.api.tabBody"), children: <ParamTable title={t("zdx.label.api.systemBody")} rows={globals.body} onChange={(body) => patch({ body })} /> },
                      { key: "query", label: t("zdx.label.api.tabQuery"), children: <ParamTable title={t("zdx.label.api.systemQuery")} rows={globals.query} onChange={(query) => patch({ query })} /> },
                      { key: "auth", label: t("zdx.label.api.auth"), children: <AuthFields auth={globals.auth} secret={globals.authSecret} onAuth={(auth) => patch({ auth })} onSecret={(authSecret) => patch({ authSecret })} /> },
                      { key: "cookies", label: t("zdx.label.api.cookies"), children: <ParamTable title={t("zdx.label.api.systemCookie")} rows={globals.cookies} onChange={(cookies) => patch({ cookies })} /> },
                    ]}
                  />
                </div>
              )
            ) : (
              <div className="flex h-full items-center justify-center">
                {failed ? <Button onClick={() => {
                  setFailed(false);
                  void apiGlobals().then((value) => {
                    const next = normalizeGlobals(value);
                    setGlobals(next);
                    setGlobalVars(next.variables.map((item) => ({ ...item })));
                    setSavedGlobalVars(next.variables.map((item) => ({ ...item })));
                  }).catch((caught) => {
                    setFailed(true);
                    onError(apiErrorText(t, toApiError(caught)));
                  });
                }}>{t("zdx.label.api.retry")}</Button> : <Spin />}
              </div>
            )}
          </div>
          <Flex justify="flex-end" gap={8} className="shrink-0 px-4 py-3" style={{ borderTop: `1px solid ${token.colorBorderSecondary}` }}>
            <Button disabled={saving || !canSave} onClick={() => void save(true)}>{t("zdx.label.api.saveAndClose")}</Button>
            <Button type="primary" loading={saving} disabled={!canSave} onClick={() => void save(false)}>{t("zdx.label.api.save")}</Button>
          </Flex>
        </div>
      </div>
      <NameDialog
        open={naming}
        title={t("zdx.label.api.newEnvironment")}
        initial=""
        onCancel={() => setNaming(false)}
        onSubmit={(name) => {
          setNaming(false);
          void run(async () => {
            const created = await apiEnvironmentSave(null, name);
            setEnvEdit({ id: created.id, name, baseUrl: "", variables: [] });
            setSavedEnvVars([]);
            setPage({ kind: "environment", id: created.id });
          });
        }}
      />
    </Modal>
  );
}

function NavButton({ selected, label, mark, onClick }: { selected: boolean; label: string; mark?: string; onClick: () => void }) {
  const { token } = antdTheme.useToken();
  return (
    <button
      type="button"
      className="mx-2 flex items-center gap-2 px-2 py-1 text-left"
      aria-current={selected ? "page" : undefined}
      style={{
        width: "calc(100% - 16px)",
        background: selected ? token.colorPrimaryBg : "transparent",
        color: selected ? token.colorPrimary : token.colorText,
        border: 0,
        borderRadius: token.borderRadius,
        cursor: "pointer",
        font: "inherit",
        textAlign: "left",
      }}
      onClick={onClick}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {mark ? <span className="shrink-0">{mark}</span> : null}
    </button>
  );
}

function EnvironmentEditor({
  draft,
  active,
  onChange,
  onActivate,
  onClear,
  onDelete,
}: {
  draft: EnvDraft;
  active: boolean;
  onChange: (draft: EnvDraft) => void;
  onActivate: () => void;
  onClear: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-3">
      <Input aria-label={t("zdx.label.api.name")} value={draft.name} onChange={(event) => onChange({ ...draft, name: event.target.value })} />
      <Input aria-label={t("zdx.label.api.baseUrl")} placeholder={t("zdx.placeholder.api.baseUrl")} value={draft.baseUrl} onChange={(event) => onChange({ ...draft, baseUrl: event.target.value })} />
      <Typography.Text type="secondary">{t("zdx.text.api.baseUrlHint")}</Typography.Text>
      <Flex gap={8}>
        {active ? (
          <Button icon={<StopOutlined />} onClick={onClear}>{t("zdx.label.api.noEnvironment")}</Button>
        ) : (
          <Button icon={<CheckOutlined />} onClick={onActivate}>{t("zdx.label.api.activate")}</Button>
        )}
        <Popconfirm title={t("zdx.text.api.confirmDelete")} okText={t("zdx.label.api.delete")} cancelText={t("zdx.label.api.cancel")} onConfirm={onDelete}>
          <Button danger icon={<DeleteOutlined />}>{t("zdx.label.api.delete")}</Button>
        </Popconfirm>
      </Flex>
      <Typography.Text>{t("zdx.label.api.variables")}</Typography.Text>
      <VariableEditor rows={draft.variables} onChange={(variables) => onChange({ ...draft, variables })} />
    </div>
  );
}

function VariableEditor({ rows, onChange }: { rows: Variable[]; onChange: (rows: Variable[]) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-2">
      {rows.map((row, index) => (
        <div key={index} className="grid items-center gap-2" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.4fr) auto auto" }}>
          <Input aria-label={t("zdx.label.api.name")} placeholder={t("zdx.label.api.name")} value={row.name} onChange={(event) => onChange(rows.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} />
          <Input.Password aria-label={t("zdx.label.api.value")} placeholder={t("zdx.label.api.value")} value={row.value} visibilityToggle={!row.secret} onChange={(event) => onChange(rows.map((item, itemIndex) => itemIndex === index ? { ...item, value: event.target.value } : item))} />
          <Checkbox className="whitespace-nowrap" checked={row.secret} onChange={(event) => onChange(rows.map((item, itemIndex) => itemIndex === index ? { ...item, secret: event.target.checked } : item))}>{t("zdx.label.api.secretVar")}</Checkbox>
          <Tooltip title={t("zdx.label.api.delete")}>
            <Button aria-label={t("zdx.label.api.delete")} icon={<DeleteOutlined />} onClick={() => onChange(rows.filter((_, itemIndex) => itemIndex !== index))} />
          </Tooltip>
        </div>
      ))}
      <Tooltip title={t("zdx.label.api.add")}>
        <Button type="dashed" aria-label={t("zdx.label.api.add")} icon={<PlusOutlined />} onClick={() => onChange([...rows, { name: "", secret: false, value: "" }])} />
      </Tooltip>
    </div>
  );
}

function JarTable({ rows, onChange }: { rows: JarCookie[]; onChange: (rows: JarCookie[]) => void }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const columns = "36px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 0.8fr)";
  function update(index: number, patch: Partial<JarCookie>) {
    onChange(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  }
  return (
    <div style={{ border: `1px solid ${token.colorBorderSecondary}`, borderRadius: token.borderRadius }}>
      <div className="grid items-center" style={{ gridTemplateColumns: columns, borderBottom: `1px solid ${token.colorBorderSecondary}`, minHeight: 36 }}>
        <span />
        <Typography.Text type="secondary">{t("zdx.label.api.paramName")}</Typography.Text>
        <Typography.Text type="secondary">{t("zdx.label.api.paramValue")}</Typography.Text>
        <Typography.Text type="secondary">{t("zdx.label.api.domain")}</Typography.Text>
        <Typography.Text type="secondary">{t("zdx.label.api.cookiePath")}</Typography.Text>
      </div>
      {rows.map((row, index) => (
        <div key={index} className="group relative grid items-center" style={{ gridTemplateColumns: columns, minHeight: 36, borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
          <span className="flex justify-center">
            <Checkbox aria-label={t("zdx.label.api.rowEnabled")} checked={row.enabled} onChange={(event) => update(index, { enabled: event.target.checked })} />
          </span>
          <Input aria-label={t("zdx.label.api.paramName")} variant="borderless" value={row.name} placeholder={t("zdx.label.api.paramName")} onChange={(event) => update(index, { name: event.target.value })} />
          <Input aria-label={t("zdx.label.api.paramValue")} variant="borderless" value={row.value} placeholder={t("zdx.label.api.paramValue")} onChange={(event) => update(index, { value: event.target.value })} />
          <Input aria-label={t("zdx.label.api.domain")} variant="borderless" value={row.domain} placeholder={t("zdx.label.api.domain")} onChange={(event) => update(index, { domain: event.target.value })} />
          <Input aria-label={t("zdx.label.api.cookiePath")} variant="borderless" value={row.path} placeholder={t("zdx.label.api.cookiePath")} style={{ paddingRight: 28 }} onChange={(event) => update(index, { path: event.target.value })} />
          <Tooltip title={t("zdx.label.api.delete")}>
            <Button
              aria-label={t("zdx.label.api.delete")}
              type="text"
              size="small"
              icon={<DeleteOutlined />}
              className="opacity-0 group-hover:opacity-100"
              style={{ position: "absolute", right: 4, top: 4 }}
              onClick={() => onChange(rows.filter((_, rowIndex) => rowIndex !== index))}
            />
          </Tooltip>
        </div>
      ))}
      <Tooltip title={t("zdx.label.api.add")}>
        <Button type="text" block aria-label={t("zdx.label.api.add")} icon={<PlusOutlined />} onClick={() => onChange([...rows, { enabled: true, name: "", value: "", domain: "", path: "" }])} />
      </Tooltip>
    </div>
  );
}

function AuthFields({ auth, secret, onAuth, onSecret }: { auth: Auth; secret: string; onAuth: (auth: Auth) => void; onSecret: (secret: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex max-w-xl flex-col gap-3">
      <Segmented
        value={auth.kind}
        options={[
          { value: "none", label: t("zdx.label.api.authNone") },
          { value: "basic", label: t("zdx.label.api.basic") },
          { value: "bearer", label: t("zdx.label.api.bearer") },
          { value: "apikey", label: t("zdx.label.api.apikey") },
        ]}
        onChange={(kind) => {
          if (kind === "basic") onAuth({ kind: "basic", username: "" });
          else if (kind === "bearer") onAuth({ kind: "bearer" });
          else if (kind === "apikey") onAuth({ kind: "apikey", in: "header", name: "" });
          else onAuth({ kind: "none" });
        }}
      />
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
            onChange={(location) => onAuth({ ...auth, in: location === "query" ? "query" : "header" })}
          />
          <Input aria-label={t("zdx.label.api.keyName")} placeholder={t("zdx.label.api.keyName")} value={auth.name} onChange={(event) => onAuth({ ...auth, name: event.target.value })} />
        </Flex>
      )}
      {auth.kind !== "none" && (
        <Input.Password aria-label={t("zdx.label.api.secret")} placeholder={t("zdx.label.api.secret")} value={secret} onChange={(event) => onSecret(event.target.value)} />
      )}
      {auth.kind !== "none" && <Typography.Text type="secondary">{t("zdx.text.api.authSecretHint")}</Typography.Text>}
    </div>
  );
}

function normalizeGlobals(value: Globals): Globals {
  return {
    headers: value.headers ?? [],
    query: value.query ?? [],
    body: value.body ?? [],
    cookies: value.cookies ?? [],
    auth: value.auth ?? { kind: "none" },
    authSecret: value.authSecret ?? "",
    preScript: value.preScript ?? "",
    postScript: value.postScript ?? "",
    jar: value.jar ?? [],
    variables: value.variables ?? [],
  };
}

async function persistVariables(scope: "global" | "environment", ownerId: number, rows: Variable[], previous: Variable[]) {
  const kept = new Map<string, Variable>();
  for (const row of rows) {
    const name = row.name.trim();
    if (!name) continue;
    kept.set(name, { name, secret: row.secret, value: row.value });
  }
  for (const row of kept.values()) {
    const prior = previous.find((item) => item.name === row.name);
    if (prior && prior.value === row.value && prior.secret === row.secret) continue;
    await apiVariableSave(scope, ownerId, row.name, row.value, row.secret);
  }
  for (const row of previous) {
    if (!kept.has(row.name)) await apiVariableDelete(scope, ownerId, row.name);
  }
  return [...kept.values()];
}
