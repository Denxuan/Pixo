import { scanQr } from "@plugins/devtools/ui/api";
import Panel from "@plugins/devtools/ui/components/Panel";
import CopyButton from "@plugins/devtools/ui/components/CopyButton";
import { hex } from "@plugins/devtools/ui/certificate";

type Detector = new (options:{formats:string[]}) => {detect:(image:ImageBitmap)=>Promise<Array<{rawValue:string}>>};
async function readQr(file:File){
  const Detector=(globalThis as {BarcodeDetector?:Detector}).BarcodeDetector;
  if (Detector && typeof createImageBitmap !== "undefined") {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const hits = await new Detector({formats:["qr_code"]}).detect(bitmap);
        if (hits.length) return hits.map(h => h.rawValue).join("\n");
        throw Error("noQr");
      } finally { bitmap.close(); }
    } catch (e) {
      if (e instanceof Error && e.message === "noQr") throw e;
      // WebViews can expose BarcodeDetector without the QR format.
    }
  }
  const image = await new Promise<string>((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(Error("invalid"));
    reader.readAsDataURL(file);
  });
  const messages = await scanQr(image).catch((error: unknown) => {
    throw Error(error && typeof error === "object" && "code" in error ? String(error.code) : "invalid");
  });
  if (!messages.length) throw Error("noQr");
  return messages.join("\n");
}
export default function FileTools({qr=false}:{qr?:boolean}){
  const {t}=useTranslation();
  const [text,setText]=useState("");
  const [output,setOutput]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [expected,setExpected]=useState("");
  const [digests,setDigests]=useState<string[]>([]);
  const label=(key:string)=>t("zdx.label.devtools.extra."+key);
  async function load(file:File){
    setBusy(true);setOutput("");setError("");setDigests([]);
    try{
      if(file.size>(qr?12:64)*1024*1024) throw Error("limit");
      if(qr){setText(await readQr(file));return;}
      const data=await file.arrayBuffer();
      const lines=[file.name];
      const values:string[]=[];
      for (const alg of ["SHA-256","SHA-384","SHA-512"]) {
        const value = hex(new Uint8Array(await crypto.subtle.digest(alg,data)));
        values.push(value);
        lines.push(alg+"  "+value);
      }
      setDigests(values);
      const bytes=new Uint8Array(data);
      let encoding=bytes[0]===255&&bytes[1]===254?"UTF-16LE":bytes[0]===254&&bytes[1]===255?"UTF-16BE":"UTF-8";
      if(encoding==="UTF-8") try{ new TextDecoder("utf-8",{fatal:true}).decode(bytes); }catch{ encoding=label("unknown"); }
      lines.push(t("zdx.text.devtools.extra.encoding",{encoding}));
      setOutput(lines.join("\n"));
    }catch(e){
      setError(e instanceof Error && ["limit","unsupported","noQr","scanFailed"].includes(e.message)?e.message:"invalid");
    }finally{setBusy(false);}
  }
  const digest=expected.trim().toLowerCase();
  const matches = digests.includes(digest);
  return <Panel><div className="flex flex-col gap-3">
    <label>{label(qr?"scan":"file")} <input type="file" disabled={busy} accept={qr?"image/*":undefined}
      onChange={e=>{const file=e.target.files?.[0];if(file) void load(file);e.target.value="";}} /></label>
    {error && <Alert type="warning" message={t("zdx.text.devtools.extra."+error)} />}
    {qr ? <>
      <Input.TextArea rows={5} aria-label={label("source")} value={text} onChange={e=>setText(e.target.value)} />
      {text && <div className="flex flex-wrap items-start gap-3">
        {new TextEncoder().encode(text).length<=2000 ? <QRCode value={text} size={240} errorLevel="L" bgColor="#fff" color="#111"/> :
          <Alert type="warning" message={t("zdx.text.devtools.extra.limit")} />}
        <CopyButton text={text} />
      </div>}
    </> : output && <>
      <pre className="whitespace-pre-wrap break-all">{output}</pre>
      <CopyButton text={output}/>
      <Input allowClear aria-label={label("verify")} placeholder={t("zdx.placeholder.devtools.verify")} value={expected} onChange={e=>setExpected(e.target.value)}/>
      {digest && <Alert type={matches?"success":"warning"} message={label(matches?"match":"mismatch")}/>}
    </>}
  </div></Panel>;
}
