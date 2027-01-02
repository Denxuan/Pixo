import { apiScopeAuth, toApiError } from "@plugins/api/ui/api";
import { apiErrorText } from "@plugins/api/ui/message";
import { validVariable } from "@plugins/api/ui/workflow";
import type { Auth, Collection } from "@plugins/api/ui/types";

export default function ScopeAuthDialog({ collection, folderId, onClose, onSaved }: {
  collection: Collection; folderId: number | null; onClose: () => void; onSaved: () => void;
}) {
  const { t } = useTranslation();
  const previous = collection.scopeAuth?.[folderId ?? 0];
  const [auth, setAuth] = useState<Auth>(previous?.auth ?? {kind:"inherit"});
  const [variable, setVariable] = useState(previous?.variable || "token");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const needs = auth.kind === "basic" || auth.kind === "bearer" || auth.kind === "apikey";
  const name = collection.folders.find(folder => folder.id === folderId)?.name ?? collection.name;
  return <Modal open title={t("zdx.label.api.scopeTitle", {name})} onCancel={onClose} confirmLoading={busy}
    okText={t("zdx.label.api.save")} cancelText={t("zdx.label.api.cancel")}
    okButtonProps={{disabled:(needs && !validVariable.test(variable)) || (auth.kind === "apikey" && !auth.name.trim())}}
    onOk={async () => {
      setBusy(true);
      try { await apiScopeAuth(collection.id, folderId, {auth,variable:needs ? variable : ""}); onSaved(); }
      catch (e) { setError(apiErrorText(t,toApiError(e))); }
      finally { setBusy(false); }
    }}>
    <div className="flex flex-col gap-3">
      <Select aria-label={t("zdx.label.api.auth")} value={auth.kind}
        options={["inherit","disabled","bearer","basic","apikey"].map(value => ({value,label:t("zdx.label.api."+(value === "disabled" ? "authNone" : value))}))}
        onChange={kind => {
          if (kind === "basic") setAuth({kind, username:""});
          else if (kind === "apikey") setAuth({kind,in:"header",name:"X-API-Key"});
          else if (kind === "inherit" || kind === "disabled" || kind === "bearer") setAuth({kind});
        }}/>
      {auth.kind === "basic" && <Input aria-label={t("zdx.label.api.username")} placeholder={t("zdx.label.api.username")} value={auth.username} onChange={e=>setAuth({...auth,username:e.target.value})}/>}
      {auth.kind === "apikey" && <Flex gap={8}>
        <Select aria-label={t("zdx.label.api.location")} value={auth.in} options={["header","query"].map(value=>({value,label:t("zdx.label.api."+value)}))}
          onChange={value=>setAuth({...auth,in:value})}/>
        <Input aria-label={t("zdx.label.api.keyName")} value={auth.name} onChange={e=>setAuth({...auth,name:e.target.value})}/>
      </Flex>}
      {needs && <label>{t("zdx.label.api.variableName")}<Input value={variable} status={validVariable.test(variable)?undefined:"error"} onChange={e=>setVariable(e.target.value)}/></label>}
      <Typography.Text type="secondary">{t("zdx.text.api.scopeHint")}</Typography.Text>
      {error && <Alert type="error" message={error}/>}
    </div>
  </Modal>;
}
