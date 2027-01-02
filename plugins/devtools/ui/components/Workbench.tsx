import Panel from "@plugins/devtools/ui/components/Panel";
import Field from "@plugins/devtools/ui/components/Field";
import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import { formats, convert, jsonPath } from "@plugins/devtools/ui/formats";
import { model, targets } from "@plugins/devtools/ui/codegen";
import { formatSql, edit, lineDiff, textModes, codecs } from "@plugins/devtools/ui/textTools";
import { cidr, size, sizes, radix, dateCalc, lookup } from "@plugins/devtools/ui/utilities";
import { certificate } from "@plugins/devtools/ui/certificate";
import { replaceText } from "@plugins/devtools/ui/replace";
import { mono } from "@plugins/devtools/ui/mono";

const modes = {
  formats, model:targets, sql:[], path:[], diff:[], text:textModes, codec:codecs,
  radix:["2","8","10","16"], storage:sizes, cidr:[], dates:["zone","hours","interval"],
  lookup:["HTTP","MIME"], certificate:[],
};
type Kind=keyof typeof modes;
const examples:Partial<Record<Kind,string>>={
  formats:'{"server":{"port":8080},"enabled":true}', model:'{"user_id":42,"name":"Pixo","roles":["admin"]}',
  sql:"select id, name, created_at from users where active = true and id > 10 order by id desc limit 20;",
  path:'{"items":[{"id":1},{"id":2}]}',diff:"alpha\nbeta",text:"user_id\nuser_id\ncreated_at",
  codec:"Pixo & 开发",radix:"255",storage:"1024",cidr:"10.0.0.90/24",dates:"2026-01-01T00:00:00Z",lookup:"404"
};
const parameters:Record<string,string>={zone:"Asia/Shanghai",hours:"24",interval:"2026-01-02T00:00:00Z",model:"Root",path:"$.items[*].id"};
export default function Workbench({kind}:{kind:Kind}){
  const {t,i18n}=useTranslation();
  const label=(key:string)=>t("zdx.label.devtools.extra."+key);
  const options:readonly string[]=modes[kind];
  const initial=kind==="radix"?"10":options[0]??"";
  const [mode,setMode]=useState<string>(initial);
  const [to,setTo]=useState<string>("YAML");
  const [input,setInput]=useState("");
  const [a,setA]=useState(parameters[kind]??parameters[initial]??"");
  const [b,setB]=useState("");
  const [output,setOutput]=useState("");
  const [error,setError]=useState("");
  const version=useRef(0);
  function reset(){version.current++;setOutput("");setError("");}
  function fields(values:Record<string,string|number>){
    return Object.entries(values).map(([k,v])=>label(k)+"  "+v).join("\n");
  }
  async function run(){
    reset();
    const current=version.current;
    try{
      if(!input && kind!=="diff") throw Error();
      if(input.length+b.length>1000000) throw Error("limit");
      let value:string;
      switch(kind){
        case "formats": value=convert(input,mode,to);break;
        case "model": value=model(input,mode,a);break;
        case "sql": value=formatSql(input);break;
        case "path": value=jsonPath(input,a.trim());break;
        case "diff": value=lineDiff(input,b);break;
        case "text": case "codec": value=mode==="replace" ? await replaceText(input,a,b) : edit(input,mode,a,b);break;
        case "radix": value=radix(input,mode);break;
        case "storage": value=size(input,mode);break;
        case "cidr": value=fields(cidr(input));break;
        case "dates": value=dateCalc(input,mode,a,i18n.language);break;
        case "certificate": value=fields(await certificate(input));break;
        case "lookup": return;
      }
      if(current===version.current) setOutput(value);
    }catch(e){
      if(current===version.current) setError(e instanceof Error && ["limit","timeout"].includes(e.message)?e.message:"invalid");
    }
  }
  const localized=["dates","text","codec"].includes(kind);
  const two=mode==="affix"||mode==="replace";
  const arg=kind==="model"||kind==="path"?kind:kind==="dates"?mode:two?mode+"A":"";
  const short=["radix","storage","dates","cidr","lookup"].includes(kind);
  const result=kind==="lookup"?lookup(mode,input):output;
  return <div className="flex flex-col gap-3 pb-4">
    <Panel><div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        {options.length>0 && <Field label={label(kind==="formats"?"fromFormat":"mode")}>
          <Select style={{minWidth:150}} value={mode} options={options.map(value=>({value,label:localized?label(value):value}))}
            onChange={v=>{reset();setMode(v);if(kind==="dates")setA(parameters[v]);}}/>
        </Field>}
        {kind==="formats" && <>
          <Button aria-label={label("swap")} onClick={()=>{if(output)setInput(output);reset();setMode(to);setTo(mode);}}>⇄</Button>
          <Field label={label("toFormat")}><Select style={{minWidth:140}} value={to} options={formats.map(value=>({value}))}
            onChange={v=>{reset();setTo(v);}}/></Field>
        </>}
        {arg && <Field label={label(arg)}><Input value={a} onChange={e=>{reset();setA(e.target.value);}}/></Field>}
        {two && <Field label={label(mode+"B")}><Input value={b} onChange={e=>{reset();setB(e.target.value);}}/></Field>}
        {examples[kind] && <Button onClick={()=>{reset();setInput(examples[kind]??"");setMode(initial);setTo("YAML");
          setA(parameters[kind]??parameters[initial]??"");setB(kind==="diff"?"alpha\ngamma":"");}}>{label("sample")}</Button>}
        <Button onClick={()=>{reset();setInput("");setB("");}}>{label("clear")}</Button>
      </div>
      <div className={kind==="diff"?"grid grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))] gap-3":"flex flex-col"}>
        <Field label={label(kind==="diff"?"before":"source")}>
          <Input.TextArea value={input} rows={short?2:10} style={mono} spellCheck={false}
            onChange={e=>{reset();setInput(e.target.value);}}
            onKeyDown={e=>{if(e.key==="Enter"&&(e.metaKey||e.ctrlKey)){e.preventDefault();void run();}}}/>
        </Field>
        {kind==="diff" && <Field label={label("after")}><Input.TextArea value={b} rows={10} style={mono} spellCheck={false}
          onChange={e=>{reset();setB(e.target.value);}}/></Field>}
      </div>
      {kind!=="lookup" && <div><Button type="primary" onClick={()=>void run()}>{label("run")}</Button></div>}
      {error && <Alert type="warning" showIcon message={t("zdx.text.devtools.extra."+error)}/>}
    </div></Panel>
    {(result||kind==="lookup") && <Panel>
      <div className="mb-2 flex items-center justify-between gap-2">
        <Typography.Text strong>{label("result")}</Typography.Text>
        {result && <CopyButton text={result}/>}
      </div>
      {kind==="diff"?<pre className="m-0 overflow-auto" style={mono}>{result.split("\n").map((line,i)=>
        <div key={i} style={{background:line.startsWith("+")?"#16a34a24":line.startsWith("-")?"#dc262624":undefined}}>{line}</div>)}</pre>:
        <Input.TextArea aria-label={label("result")} value={result} readOnly style={mono} autoSize={{minRows:3,maxRows:24}}/>}
    </Panel>}
  </div>;
}
