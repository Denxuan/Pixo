// A bounded DER reader for the metadata fields of one X.509 certificate.
type Node = { tag:number; bytes:Uint8Array };
function children(bytes:Uint8Array) {
  const result:Node[]=[];
  let pos=0;
  while(pos<bytes.length){
    if(pos+2>bytes.length||result.length>256) throw Error();
    const tag=bytes[pos++];
    let n=bytes[pos++];
    if(n>=128){
      const count=n-128;
      if(!count||count>4||pos+count>bytes.length) throw Error();
      n=0;
      for(let i=0;i<count;i++) n=n*256+bytes[pos++];
    }
    if(pos+n>bytes.length) throw Error();
    result.push({tag,bytes:bytes.subarray(pos,pos+n)});
    pos+=n;
  }
  return result;
}
export function hex(bytes:Uint8Array){
  return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
}
function name(node:Node){
  const labels:Record<string,string>={"550403":"CN","550406":"C","550407":"L","550408":"ST","55040a":"O","55040b":"OU"};
  return children(node.bytes).flatMap(set=>children(set.bytes).map(seq=>{
    const [key,v]=children(seq.bytes);
    return (labels[hex(key.bytes)]??hex(key.bytes))+"="+new TextDecoder(v.tag===30?"utf-16be":"utf-8").decode(v.bytes);
  })).join(", ");
}
function time(node:Node){
  const raw=new TextDecoder().decode(node.bytes);
  const full=node.tag===23?(Number(raw.slice(0,2))<50?"20":"19")+raw:raw;
  if(!/^\d{14}Z$/.test(full)) throw Error();
  return new Date(full.replace(/(....)(..)(..)(..)(..)(..)Z/,"$1-$2-$3T$4:$5:$6Z")).toISOString();
}
export async function certificate(input:string){
  const match=/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(input);
  if(!match||match[1].length>200000) throw Error();
  const der=Uint8Array.from(atob(match[1].replace(/\s+/g,"")),c=>c.charCodeAt(0));
  const [root]=children(der);
  const [tbs,algorithm,signature]=children(root.bytes);
  if(root.tag!==48||tbs.tag!==48||algorithm.tag!==48||signature.tag!==3) throw Error();
  const fields=children(tbs.bytes);
  if(fields[0].tag===160) fields.shift();
  const [serial,,issuer,validity,subject]=fields;
  const [from,to]=children(validity.bytes);
  return {subject:name(subject),issuer:name(issuer),serial:hex(serial.bytes),from:time(from),to:time(to),
    fingerprint:hex(new Uint8Array(await crypto.subtle.digest("SHA-256",der)))};
}
