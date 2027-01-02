// Keep user-supplied patterns off the UI thread. Only data crosses the worker boundary.
const script = `
self.onmessage = ({data}) => {
  const {source, pattern, replacement} = data;
  try {
    const result = source.replace(new RegExp(pattern, "gu"), replacement);
    self.postMessage(result.length <= 2000000 ? {result} : {error:"limit"});
  } catch {
    self.postMessage({error:"invalid"});
  }
};`;

export async function replaceText(source: string, pattern: string, replacement: string): Promise<string> {
  if (!pattern) throw Error("invalid");
  if (source.length > 100000 || pattern.length > 1000 || replacement.length > 2000) throw Error("limit");
  const url = URL.createObjectURL(new Blob([script], { type: "text/javascript" }));
  let worker: Worker | undefined;
  let timer: number | undefined;
  try {
    const current = worker = new Worker(url);
    return await new Promise<string>((resolve, reject) => {
      timer = window.setTimeout(() => reject(Error("timeout")), 1500);
      current.onmessage = ({data}) => data.error ? reject(Error(data.error)) : resolve(data.result);
      current.onerror = () => reject(Error("invalid"));
      current.postMessage({ source, pattern, replacement });
    });
  } finally {
    window.clearTimeout(timer);
    worker?.terminate();
    URL.revokeObjectURL(url);
  }
}
