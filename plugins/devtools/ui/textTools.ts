import { camel, words } from "./codegen";

export function formatSql(input: string) {
  // Only adjust whitespace around top-level clauses. Keep values, comments and identifiers intact.
  const tokens = input.match(/--[^\n]*(?:\n|$)|#[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/|'(?:''|\\[\s\S]|[^'\\])*'|"(?:""|\\[\s\S]|[^"\\])*"|`(?:``|[^`])*`|\$\$[\s\S]*?\$\$|[\w$]+|\s+|./g) ?? [];
  let depth = 0, result = "", gap = "", clause = "", previous = "";
  for (const token of tokens) {
    if (/^\s/.test(token)) { if (!gap) gap = " "; continue; }
    const word = token.toUpperCase();
    if (/^['"`]$/.test(token) || (token === ")" && --depth < 0)) throw Error();
    const join = /^(LEFT|RIGHT|FULL|INNER|CROSS|OUTER|NATURAL)$/.test(previous);
    if (depth === 0 && /^(SELECT|FROM|WHERE|HAVING|GROUP|ORDER|LIMIT|OFFSET|RETURNING|VALUES|UPDATE|INSERT|DELETE|SET|JOIN|LEFT|RIGHT|INNER|FULL|CROSS|UNION|WITH|AND|OR)$/.test(word)
       && !(word === "JOIN" && join) && previous !== ".") {
      if (word !== "AND" && word !== "OR") clause = word;
      gap = word === "AND" || word === "OR" ? "\n  " : "\n";
    }
    if (token === "(") depth++;
    result += (result && !result.endsWith("\n") ? gap : "") + token;
    gap = !depth && token === "," ? (clause === "SELECT" || clause === "SET" ? "\n  " : " ") : token === ";" ? "\n" : "";
    previous = word;
  }
  if (depth) throw Error();
  return result.trim();
}

export function lineDiff(left: string,right: string) {
  const a = left.split(/\r?\n/), b = right.split(/\r?\n/);
  if ((a.length+1)*(b.length+1) > 4000000 || a.length+b.length>20000) throw Error("limit");
  const grid = Array.from({length:a.length+1},() => new Uint16Array(b.length+1));
  for (let i=a.length-1;i>=0;i--) for (let j=b.length-1;j>=0;j--)
    grid[i][j] = a[i] === b[j] ? 1+grid[i+1][j+1] : Math.max(grid[i+1][j],grid[i][j+1]);
  let i=0,j=0;
  const out:string[] = [];
  while (i<a.length || j<b.length) {
    if (a[i] === b[j]) { out.push("  "+a[i++]); j++; }
    else if (j===b.length || (i<a.length && grid[i+1][j]>=grid[i][j+1])) out.push("- "+a[i++]);
    else out.push("+ "+b[j++]);
  }
  return out.join("\n");
}

export const textModes = ["dedup","sort","clean","upper","lower","camel","snake","affix","replace","lf","crlf"];
export const codecs = ["encode","decode","unicode","unUnicode","escape","unescape"];
export function edit(text:string,mode:string,a:string,b:string):string {
  const lines=text.split(/\r\n?|\n/);
  switch(mode){
    case "dedup": return [...new Set(lines)].join("\n");
    case "sort": return lines.sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).join("\n");
    case "clean": return lines.filter(l=>l.trim()).join("\n");
    case "upper": return text.toUpperCase();
    case "lower": return text.toLowerCase();
    case "camel": return lines.map(camel).join("\n");
    case "snake": return lines.map(l=>words(l).join("_")).join("\n");
    case "affix": return lines.map(l=>a+l+b).join("\n");
    case "lf": return lines.join("\n");
    case "crlf": return lines.join("\r\n");
    case "encode": return encodeURIComponent(text);
    case "decode": return decodeURIComponent(text);
    case "unicode": return text.split("").map(c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0")).join("");
    case "unUnicode": return text.replace(/\\u([0-9a-f]{4})/gi,(_,v)=>String.fromCharCode(parseInt(v,16)));
    case "escape": return JSON.stringify(text).slice(1,-1);
    case "unescape": return JSON.parse('"'+text+'"');
    default: throw Error();
  }
}
