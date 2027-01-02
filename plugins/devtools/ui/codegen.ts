export const targets = ["Java","TypeScript","Go","Rust"];

export function words(text: string) {
  return text.replace(/([A-Z]+)([A-Z][a-z])/g,"$1 $2").replace(/([a-z0-9])([A-Z])/g,"$1 $2").split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(x => x.toLowerCase());
}
function cap(word: string) { return word.charAt(0).toUpperCase() + word.slice(1); }
export function camel(text: string) {
  return words(text).map((w,i) => i ? cap(w) : w).join("");
}

export function model(input: string, language: string, root: string) {
  const lang = targets.indexOf(language);
  const choose = (...values: string[]) => values[lang];
  const reserved = /^(class|default|new|int|public|private|protected|static|final|enum|interface|package|import|this|void|return|boolean|long|double|float|char|short|byte|if|for|while|try|catch|switch|case|break|extends|implements|super|instanceof|abstract|do|else|finally|native|throw|throws|synchronized|transient|volatile|assert|continue|const|goto|strictfp|true|false|null|type|self|match|fn|ref|let|use|mod|move|struct|impl|as|in|where|mut|trait|async|await|dyn|loop|pub|crate|unsafe|extern|box|yield)$/;
  if (lang < 0 || !/^[A-Z][a-zA-Z0-9_]*$/.test(root) || root === "Self") throw Error();
  const data: unknown = JSON.parse(input);
  const blocks: string[] = [];
  const types = new Set<string>();
  const any = choose("Object","unknown","any","serde_json::Value");
  function infer(value: unknown, hint: string, depth: number): string {
    if (depth > 32 || types.size > 300) throw Error();
    if (value == null) return any;
    if (typeof value === "string") return choose("String","string","string","String");
    if (typeof value === "boolean") return choose("Boolean","boolean","bool","bool");
    if (typeof value === "number") return Number.isSafeInteger(value)
      ? choose("Long","number","int64","i64") : choose("Double","number","float64","f64");
    if (Array.isArray(value)) {
      const item = infer(value[0],hint + "Item",depth + 1);
      return choose("java.util.List<" + item + ">",item + "[]","[]" + item,"Vec<" + item + ">");
    }
    let name = hint;
    for (let i = 2; types.has(name); i++) name = hint + i;
    types.add(name);
    const fields = new Set<string>();
    const body = Object.entries(value).map(([key,v]) => {
      let id = choose(camel(key),key,cap(camel(key)),words(key).join("_"));
      if (lang !== 1) {
        id = id.replace(/[^a-zA-Z0-9_]/g,"_");
        if (!/^[a-zA-Z]/.test(id)) id = (lang === 2 ? "Field" : "field") + id;
        if (reserved.test(id)) id += "_";
        const base = id;
        for (let n = 2; fields.has(id); n++) id = base + n;
        fields.add(id);
      }
      const type = infer(v,cap(camel(key)).replace(/[^a-zA-Z0-9]/g,"").replace(/^(?=\d)/,"Field") || "Field",depth+1);
      const quoted = JSON.stringify(key);
      const tag = JSON.stringify("json:" + quoted);
      return choose(
        (id === key ? "" : "    @com.fasterxml.jackson.annotation.JsonProperty(" + quoted + ")\n") + "    public " + type + " " + id + ";",
        "  " + quoted + ": " + type + ";",
        "    " + id + " " + type + " " + tag,
        (id === key ? "" : "    #[serde(rename = " + quoted + ")]\n") + "    pub " + id + ": " + type + ","
      );
    }).join("\n");
    const head = choose("class " + name,"export interface " + name,"type " + name + " struct","#[derive(serde::Serialize, serde::Deserialize)]\npub struct " + name);
    blocks.unshift(head + " {\n" + body + "\n}");
    return name;
  }
  const sample = Array.isArray(data) ? data[0] : data;
  if (!sample || typeof sample !== "object" || Array.isArray(sample)) throw Error();
  infer(sample,root,0);
  return blocks.join("\n\n");
}
