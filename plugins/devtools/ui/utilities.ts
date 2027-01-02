export function radix(value:string,base:string) {
  const s=value.trim().replace(/^-/, "").toLowerCase();
  if (!s || s.length>4096 || !/^[0-9a-f]+$/.test(s) || [...s].some(c=>parseInt(c,16)>=Number(base))) throw Error();
  const n = BigInt(({2:"0b",8:"0o",10:"",16:"0x"} as Record<string,string>)[base]+s)*(value.trim().startsWith("-")?-1n:1n);
  return [2,8,10,16].map(b=>b+" → "+n.toString(b)).join("\n");
}
export const sizes=["B","KB","MB","GB","TB","KiB","MiB","GiB","TiB"];
export function size(text:string,unit:string) {
  const scale=[1,1e3,1e6,1e9,1e12,1024,1024**2,1024**3,1024**4];
  const bytes=Number(text)*scale[sizes.indexOf(unit)];
  if(!text.trim()||!Number.isFinite(bytes)||bytes<0) throw Error();
  return sizes.map((u,i)=>Number((bytes/scale[i]).toPrecision(13))+" "+u).join("\n");
}
export function cidr(text:string) {
  const match=/^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\/(\d{1,2})$/.exec(text.trim());
  if(!match) throw Error();
  const parts=match[1].split(".").map(Number), prefix=Number(match[2]);
  if(parts.some(x=>x>255)||prefix>32) throw Error();
  const ip=parts.reduce((n,b)=>n*256+b,0);
  const total=2**(32-prefix), start=Math.floor(ip/total)*total;
  const format=(n:number)=>[24,16,8,0].map(b=>n>>>b&255).join(".");
  return {network:format(start)+"/"+prefix, mask:format(2**32-total), first:format(start), last:format(start+total-1), total};
}
export function dateCalc(text:string,mode:string,arg:string,locale:string) {
  const time=Date.parse(text);
  if(!Number.isFinite(time)) throw Error();
  if(mode==="interval"){
    const delta=(Date.parse(arg)-time)/1000;
    if(!Number.isFinite(delta)) throw Error();
    return [delta+" s",delta/3600+" h",delta/86400+" d"].join("\n");
  }
  const d=new Date(time+(mode==="hours"?Number(arg)*3600000:0));
  if(mode==="hours"&&!arg.trim()) throw Error();
  return d.toISOString()+"\n"+new Intl.DateTimeFormat(locale,{dateStyle:"full",timeStyle:"long",timeZone:mode==="zone"?arg:undefined}).format(d);
}

const statuses = `100 Continue
101 Switching Protocols
103 Early Hints
200 OK
201 Created
202 Accepted
203 Non-Authoritative Information
204 No Content
205 Reset Content
206 Partial Content
207 Multi-Status
208 Already Reported
226 IM Used
300 Multiple Choices
301 Moved Permanently
302 Found
303 See Other
304 Not Modified
307 Temporary Redirect
308 Permanent Redirect
400 Bad Request
401 Unauthorized
402 Payment Required
403 Forbidden
404 Not Found
405 Method Not Allowed
406 Not Acceptable
407 Proxy Authentication Required
408 Request Timeout
409 Conflict
410 Gone
411 Length Required
412 Precondition Failed
413 Content Too Large
414 URI Too Long
415 Unsupported Media Type
416 Range Not Satisfiable
417 Expectation Failed
418 I'm a teapot
421 Misdirected Request
422 Unprocessable Content
423 Locked
424 Failed Dependency
425 Too Early
426 Upgrade Required
428 Precondition Required
429 Too Many Requests
431 Request Header Fields Too Large
451 Unavailable For Legal Reasons
500 Internal Server Error
501 Not Implemented
502 Bad Gateway
503 Service Unavailable
504 Gateway Timeout
505 HTTP Version Not Supported
506 Variant Also Negotiates
507 Insufficient Storage
508 Loop Detected
510 Not Extended
511 Network Authentication Required`;
const mime = `.html .htm text/html
.txt text/plain
.css text/css
.csv text/csv
.md text/markdown
.js .mjs text/javascript
.json .map application/json
.xml application/xml
.yaml .yml application/yaml
.pdf application/pdf
.zip application/zip
.gz application/gzip
.tar application/x-tar
.7z application/x-7z-compressed
.bin application/octet-stream
.wasm application/wasm
.doc application/msword
.docx application/vnd.openxmlformats-officedocument.wordprocessingml.document
.xls application/vnd.ms-excel
.xlsx application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
.pptx application/vnd.openxmlformats-officedocument.presentationml.presentation
.png image/png
.jpg .jpeg image/jpeg
.webp image/webp
.gif image/gif
.avif image/avif
.svg image/svg+xml
.ico image/vnd.microsoft.icon
.mp3 audio/mpeg
.wav audio/wav
.ogg audio/ogg
.mp4 video/mp4
.mov video/quicktime
.webm video/webm
.ttf font/ttf
.woff font/woff
.woff2 font/woff2
application/x-www-form-urlencoded
multipart/form-data
text/event-stream
application/grpc`;
export function lookup(mode:string,q:string){
  return (mode==="HTTP"?statuses:mime).split("\n").filter(l=>l.toLowerCase().includes(q.trim().toLowerCase())).join("\n");
}
