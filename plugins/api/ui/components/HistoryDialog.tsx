import { apiHistory, apiHistoryBody, apiHistoryClear, apiHistoryDelete, toApiError } from "@plugins/api/ui/api";
import { prettyBody } from "@plugins/api/ui/response";
import { compareBodies, historyRequest } from "@plugins/api/ui/history";
import { apiErrorText } from "@plugins/api/ui/message";
import type { HistoryItem } from "@plugins/api/ui/types";

export default function HistoryDialog({onClose,onRestore}: {onClose:()=>void;onRestore:(item:HistoryItem)=>void}) {
  const { t,i18n } = useTranslation();
  const {token} = antdTheme.useToken();
  const [rows,setRows] = useState<HistoryItem[]>([]);
  const [filter,setFilter] = useState("");
  const [id,setId] = useState(0);
  const [compare,setCompare] = useState(0);
  const [error,setError] = useState("");
  const [bodies,setBodies] = useState<Awaited<ReturnType<typeof apiHistoryBody>>[]>([]);
  const report = (e:unknown) => setError(apiErrorText(t,toApiError(e)));
  async function refresh() {
    const data = await apiHistory();
    setRows(data);
    setId(data[0]?.id ?? 0);
    setCompare(0);
  }
  useEffect(()=>{void refresh().catch(report);},[]);
  useEffect(()=>{
    let live = true;
    setBodies([]);
    setError("");
    if (id) void Promise.all([id,compare].filter(Boolean).map(apiHistoryBody)).then(values=>{
      if (live) setBodies(values);
    }).catch(e=>{if (live) report(e);});
    return ()=>{ live=false; };
  },[id,compare]);
  const selected = rows.find(row=>row.id===id);
  const opened = selected && historyRequest(selected);
  const label = (row: HistoryItem) => new Date(row.at).toLocaleString(i18n.language) + " · " + row.title;
  const diff = useMemo(()=>bodies[0] && bodies[1] && !bodies.some(body=>body?.truncated)
    ? compareBodies(bodies[0].text,bodies[1].text) : null,[bodies]);
  const filtered = rows.filter(row=>[row.title,row.protocol,row.summary.status,row.summary.finalUrl].join(" ").toLowerCase().includes(filter.toLowerCase()));
  return <Modal open width={920} title={t("zdx.label.api.history")} footer={null} onCancel={onClose}>
    {error && <Alert type="error" message={error}/>}
    <div className="flex gap-3" style={{height:"min(65vh,560px)"}}>
      <div className="flex w-56 shrink-0 flex-col gap-2">
        <Input allowClear placeholder={t("zdx.placeholder.api.history")} aria-label={t("zdx.label.api.filter")} value={filter} onChange={e=>setFilter(e.target.value)}/>
        <div className="min-h-0 flex-1 overflow-auto">
          {filtered.map(row=><button type="button" key={row.id} className="flex w-full cursor-pointer flex-col gap-1 rounded border-0 p-2 text-left"
            style={{background:id===row.id?token.colorPrimaryBg:"transparent",color:token.colorText}} aria-pressed={id===row.id}
            onClick={()=>{setId(row.id);setCompare(0);}}>
            <span className="w-full truncate"><Tag color={row.error || Number(row.summary.status)>=400?"error":"default"}>{String(row.summary.status ?? row.protocol)}</Tag>{row.title}</span>
            <span style={{color:token.colorTextSecondary}}>{new Date(row.at).toLocaleString(i18n.language)}</span>
          </button>)}
        </div>
        <Popconfirm title={t("zdx.text.api.clearHistoryConfirm")} onConfirm={()=>apiHistoryClear().then(refresh).catch(report)}>
          <Button danger disabled={!rows.length}>{t("zdx.label.api.clearHistory")}</Button>
        </Popconfirm>
      </div>
      {selected ? <div className="min-w-0 flex-1 overflow-auto">
        <Flex gap={8} align="center" wrap className="mb-3">
          <Typography.Text strong ellipsis className="min-w-0 flex-1">{selected.title}</Typography.Text>
          <Button type="primary" disabled={!opened} onClick={()=>onRestore(selected)}>{t("zdx.label.api.restoreHistory")}</Button>
          <Popconfirm title={t("zdx.text.api.deleteHistoryConfirm")} onConfirm={()=>apiHistoryDelete(id).then(refresh).catch(report)}>
            <Button danger>{t("zdx.label.api.delete")}</Button>
          </Popconfirm>
        </Flex>
        <div className="mb-3 flex items-center gap-2 rounded-md p-2" style={{background:token.colorFillQuaternary}}>
          <Tag>{opened?.http?.method || selected.protocol}</Tag>
          <code className="min-w-0 break-all">{opened?.http?.url || opened?.grpc?.address}</code>
        </div>
        <Typography.Paragraph type="secondary">{t("zdx.text.api.restoreHint")}</Typography.Paragraph>
        <details><summary>{t("zdx.label.api.actualRequest")}</summary><pre className="whitespace-pre-wrap break-all">{JSON.stringify(selected.request,null,2)}</pre></details>
        <details><summary>{t("zdx.label.api.response")}</summary><pre className="whitespace-pre-wrap break-all">{JSON.stringify(selected.summary,null,2)}</pre></details>
        <Select className="my-2 w-full" aria-label={t("zdx.label.api.compare")} value={compare} onChange={setCompare}
          options={[{value:0,label:t("zdx.label.api.compare")},...rows.filter(row=>row.id!==id).map(row=>({value:row.id,label:label(row)}))]}/>
        {bodies.some(b=>b?.truncated) && <Alert type="warning" message={t("zdx.text.api.historyLimit")}/>}
        {!bodies.length ? null : compare ? diff ? <>
          {!diff.length && <Typography.Text>{t("zdx.text.api.equalBodies")}</Typography.Text>}
          {diff.slice(0,100).map(row=><div className="my-2 break-all" key={row.path}>
            <code>{row.path}</code>
            <div style={{background:token.colorErrorBg}}>{row.before}</div>
            <div style={{background:token.colorSuccessBg}}>{row.after}</div>
          </div>)}
          {diff.length>100 && <Typography.Text>{t("zdx.text.api.diffLimit")}</Typography.Text>}
        </> : <Typography.Text>{t("zdx.text.api.noComparison")}</Typography.Text>
          : <pre className="whitespace-pre-wrap break-all rounded-md p-3" style={{background:token.colorFillQuaternary}}>{bodies[0]?.text ? prettyBody(bodies[0].text,"json") : t("zdx.text.api.noHistoryBody")}</pre>}
      </div> : <Empty description={t("zdx.text.api.emptyHistory")}/>}
    </div>
  </Modal>;
}
