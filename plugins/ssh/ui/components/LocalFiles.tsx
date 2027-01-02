import { localList, sshPickDownloadDir, sshReleaseUpload, toSshError, type SshUploadPick } from "@plugins/ssh/ui/api";
import { sshErrorText } from "@plugins/ssh/ui/lib/sshMessage";

export type LocalFolder = {pick:SshUploadPick; parts:string[]};

export default function LocalFiles({sessionId,folder, change, upload, download, tick, ready}:{
  sessionId:number;
  folder:LocalFolder | null;
  change:(next:LocalFolder | null) => void;
  upload:(names:string[]) => void;
  download:(path:string) => void;
  tick:number;
  ready:boolean;
}) {
  const {t} = useTranslation();
  const {token} = antdTheme.useToken();
  const [entries,setEntries] = useState<{name:string;dir:boolean}[]>([]);
  const [selected,setSelected] = useState<string[]>([]);
  const [error,setError] = useState("");
  const [refresh,setRefresh] = useState(0);
  useEffect(() => {
    if (!folder) return;
    let stale = false;
    setError("");
    setEntries([]);
    setSelected([]);
    void localList(folder.pick.token,folder.parts).then(rows => {
      if (!stale) setEntries(rows.sort((a,b) => Number(b.dir)-Number(a.dir) || a.name.localeCompare(b.name)));
    }).catch(reason => {
      if (!stale) setError(sshErrorText(t,toSshError(reason)));
    });
    return () => {stale=true;};
  },[folder,refresh,tick,t]);

  async function choose() {
    try {
      const pick = await sshPickDownloadDir(t("zdx.label.ssh.localRoot"));
      if (pick) change({pick,parts:[]});
    } catch (reason) {setError(sshErrorText(t,toSshError(reason)));}
  }
  const handle = folder?.pick.token;
  useEffect(() => () => {if (handle) void sshReleaseUpload(handle);}, [handle]);
  return <section className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3"
    onDragOver={event => {if(folder && event.dataTransfer.types.includes("application/x-pixo-remote-"+sessionId)) event.preventDefault();}}
    onDrop={event => {
      event.preventDefault();
      const path=event.dataTransfer.getData("application/x-pixo-remote-"+sessionId);
      if (folder && path) download(path);
    }}>
    <div className="flex flex-wrap items-center gap-2">
      <Button size="small" onClick={() => void choose()}>{t("zdx.label.ssh.localRoot")}</Button>
      <Button size="small" icon={<ReloadOutlined />} aria-label={t("zdx.label.ssh.refreshFiles")} onClick={() => setRefresh(n=>n+1)} />
      <Button size="small" type="primary" disabled={!selected.length || !ready} onClick={() => upload(selected)}>{t("zdx.label.ssh.upload")}</Button>
    </div>
    {error && <Alert type="error" message={error} />}
    {folder && <>
      <div className="flex flex-wrap">{[folder.pick.names[0],...folder.parts].map((part,i) =>
        <Button type="text" size="small" key={i} onClick={() => change({...folder,parts:folder.parts.slice(0,i)})}>{part} /</Button>)}</div>
      {entries.map(entry => <div key={entry.name} className="flex items-center gap-2"
        draggable onDragStart={event => event.dataTransfer.setData("application/x-pixo-local-"+sessionId,entry.name)}>
        <Checkbox aria-label={entry.name} checked={selected.includes(entry.name)}
          onChange={event => setSelected(event.target.checked ? [...selected,entry.name] : selected.filter(name=>name!==entry.name))} />
        <Button type="text" className="min-w-0 flex-1" style={{justifyContent:"start",color:entry.dir ? token.colorPrimary : token.colorText}}
          icon={entry.dir ? <FolderOutlined /> : <FileOutlined />}
          onClick={() => entry.dir ? change({...folder, parts:[...folder.parts,entry.name]}) :
            setSelected(selected.includes(entry.name) ? selected.filter(name=>name!==entry.name) : [...selected,entry.name])}>
          <span className="truncate">{entry.name}</span>
        </Button>
      </div>)}
    </>}
  </section>;
}
