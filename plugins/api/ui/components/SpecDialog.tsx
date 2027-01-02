import { apiSpecImport, apiSpecRead, toApiError } from "@plugins/api/ui/api";
import { apiErrorText } from "@plugins/api/ui/message";
import { methodColor } from "@plugins/api/ui/method";
import { parseSpec } from "@plugins/api/ui/spec";
import type { ApiSettings, Collection } from "@plugins/api/ui/types";

export default function SpecDialog({collections, defaults, editing, onClose, onImported}: {
  collections: Collection[]; defaults: ApiSettings; editing: Set<number>; onClose: () => void; onImported: (message:string) => void;
}) {
  const {t} = useTranslation();
  const [url,setUrl] = useState("");
  const [target,setTarget] = useState(0);
  const [preview,setPreview] = useState<ReturnType<typeof parseSpec>>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const {token} = antdTheme.useToken();
  const [filter,setFilter] = useState("");
  const [excluded,setExcluded] = useState(new Set<number>());
  const [inherit,setInherit] = useState(false);
  const blocked = editing.has(target);
  const items = preview?.items ?? [];
  const matches = items.map((item,index)=>({item,index})).filter(({item}) =>
    [item.folder,item.name,item.document.http?.method,item.document.http?.url].join(" ").toLowerCase().includes(filter.trim().toLowerCase()));
  const selected = matches.filter(({index})=>!excluded.has(index));
  function toggle(indices: number[], include: boolean) {
    const next = new Set(excluded);
    for (const index of indices) {
      if (include) next.delete(index); else next.add(index);
    }
    setExcluded(next);
  }
  async function load(source: string) {
    setBusy(true);
    setError("");
    setFilter("");
    setInherit(false);
    setExcluded(new Set());
    setPreview(undefined);
    try {
      const text = await apiSpecRead(source,t("zdx.label.api.specFile"));
      if (text != null) {
        try { setPreview(parseSpec(text,source,defaults)); }
        catch { setError(t("zdx.text.api.specInvalid")); }
      }
    } catch(e) { setError(apiErrorText(t,toApiError(e))); }
    finally { setBusy(false); }
  }
  return <Modal open width={680} title={t("zdx.label.api.spec")} onCancel={() => { if (!busy) onClose(); }}
    okText={t("zdx.label.api.import")} cancelText={t("zdx.label.api.cancel")}
    okButtonProps={{disabled: !preview || busy || blocked || (!target && !preview.name.trim()) || excluded.size === items.length}}
    onOk={async () => {
      if (!preview || blocked || busy) return;
      setBusy(true);
      try {
        const chosen = items.filter((_,i)=>!excluded.has(i)).map(item=>{
          const http = item.document.http;
          if (!http || !inherit) return item;
          return {...item,document:{...item.document,http:{...http,auth:{kind:"inherit" as const}}}};
        });
        const counts = await apiSpecImport(target || null, preview.name.trim(), chosen);
        onImported(t("zdx.text.api.specDone",counts));
      } catch(e) { setError(apiErrorText(t,toApiError(e))); }
      finally { setBusy(false); }
    }}>
    <div className="flex flex-col gap-3">
      <Flex gap={8}>
        <Input aria-label={t("zdx.label.api.specUrl")} placeholder={t("zdx.placeholder.api.specUrl")} value={url} disabled={busy}
          onChange={e=>{setUrl(e.target.value);setPreview(undefined);}}/>
        <Button disabled={!/^https?:\/\//i.test(url.trim())} loading={busy} onClick={()=>void load(url.trim())}>{t("zdx.label.api.readSpec")}</Button>
        <Button disabled={busy} onClick={()=>void load("")}>{t("zdx.label.api.specFile")}</Button>
      </Flex>
      <Typography.Text type="secondary">{t("zdx.text.api.specHint")}</Typography.Text>
      {preview && <>
        <Select aria-label={t("zdx.label.api.collection")} value={target} onChange={setTarget}
          options={[{value:0,label:t("zdx.label.api.newCollection")},...collections.map(c=>({value:c.id,label:c.name}))]}/>
        {!target && <Input aria-label={t("zdx.label.api.name")} value={preview.name} onChange={e=>setPreview({...preview,name:e.target.value})}/>}
        {blocked && <Alert type="warning" message={t("zdx.text.api.specEditing")}/>}
        <Checkbox checked={inherit} onChange={e=>setInherit(e.target.checked)}>{t("zdx.label.api.specInherit")}</Checkbox>
        <Flex gap={8} align="center">
          <Checkbox checked={matches.length>0 && selected.length===matches.length} disabled={!matches.length}
            indeterminate={selected.length>0 && selected.length<matches.length}
            onChange={e=>toggle(matches.map(row=>row.index),e.target.checked)}>{t("zdx.label.api.specSelect")}</Checkbox>
          <Input className="min-w-0 flex-1" allowClear prefix={<SearchOutlined/>} placeholder={t("zdx.placeholder.api.specFilter")}
            aria-label={t("zdx.label.api.filter")} value={filter} onChange={e=>setFilter(e.target.value)}/>
          <Typography.Text strong>{t("zdx.text.api.specCount",{count:items.length-excluded.size})}</Typography.Text>
        </Flex>
        <div className="max-h-64 overflow-auto">
          {!matches.length && <Typography.Text type="secondary">{t("zdx.text.api.noMatches")}</Typography.Text>}
          {matches.map(({item,index})=><div key={index} className="flex items-center gap-2 py-2" style={{borderBottom:"1px solid "+token.colorBorderSecondary}}>
            <Checkbox checked={!excluded.has(index)} aria-label={item.name} onChange={e=>toggle([index],e.target.checked)}/>
            <code className="w-14 shrink-0 font-semibold" style={{color:methodColor(item.document.http?.method ?? "",token.colorText)}}>{item.document.http?.method}</code>
            <div className="w-40 shrink-0 truncate" title={item.name}>{item.name}
              {item.folder && <div className="truncate text-xs" style={{color:token.colorTextSecondary}}>{item.folder}</div>}
            </div>
            <code className="break-all">{item.document.http?.url}</code>
          </div>)}
        </div>
      </>}
      {error && <Alert type="error" message={error}/>}
    </div>
  </Modal>;
}
