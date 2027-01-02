import type { InstalledPlugin } from "@/api/plugins";
import { pluginCall } from "@/api/plugins";

// No source interpolation, same-origin access, host SDK or global message
// listener in the parent. The port is created for one document only.
const documentSource = `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'">
<div id="root"></div>
<script>
addEventListener("message", async event => {
  if (event.source !== parent || !event.ports[0]) return;
  const port = event.ports[0];
  const pending = new Map();
  let next = 0;
  port.onmessage = ({data}) => {
    const entry = pending.get(data.id);
    if (!entry) return;
    pending.delete(data.id);
    if (data.error) entry.reject(data.error);
    else entry.resolve(data.value);
  };
  const call = (command, payload) => new Promise((resolve,reject) => {
    const id = ++next;
    pending.set(id,{resolve,reject});
    port.postMessage({id,command,payload});
  });
  const url = URL.createObjectURL(new Blob([event.data.source], {type:"text/javascript"}));
  try {
    const mod = await import(url);
    await mod.mount(document.getElementById("root"), {call, language:event.data.language});
    port.postMessage({ready:true});
  } catch {
    port.postMessage({failed:true});
  } finally {
    URL.revokeObjectURL(url);
  }
}, {once:true});
</script>`;

export function localCommand(pluginId: string, command: unknown) {
  return typeof command === "string" && command.startsWith(pluginId + ".") &&
    /^[a-z][a-z0-9_]{0,63}$/.test(command.slice(pluginId.length + 1));
}

export function isolatedPage(plugin: InstalledPlugin, source: string) {
  return function IsolatedPlugin() {
    const { t, i18n } = useTranslation();
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const close = useRef<() => void>(() => {});
    useEffect(() => () => close.current(), []);
    function connect(frame: HTMLIFrameElement) {
      close.current();
      if (frame.dataset.connected) {
        setFailed(true);
        return;
      }
      frame.dataset.connected = "1";
      const { port1, port2 } = new MessageChannel();
      let active = true;
      let running = 0;
      const fail = () => { close.current(); setFailed(true); };
      const timer = setTimeout(fail, 15000);
      close.current = () => {
        active = false;
        clearTimeout(timer);
        port1.close();
      };
      port1.onmessage = async ({ data }) => {
        if (!active || !data || typeof data !== "object") return;
        if (data.ready === true) { clearTimeout(timer); return; }
        if (data.failed === true) { fail(); return; }
        const { id, command, payload } = data;
        if (!Number.isSafeInteger(id)) return;
        if (!localCommand(plugin.id, command) || running >= 8) {
          port1.postMessage({ id, error: { code: running >= 8 ? "queue_full" : "invalid_input" } });
          return;
        }
        running++;
        try {
          const value = await pluginCall(plugin.id, command, payload);
          if (active) port1.postMessage({ id, value });
        } catch (error) {
          const code = error && typeof error === "object" && "code" in error ? error.code : "execution_failed";
          if (active) port1.postMessage({ id, error: { code } });
        } finally {
          running--;
        }
      };
      frame.contentWindow?.postMessage({ source, language: i18n.language }, "*", [port2]);
    }
    if (failed) return <Alert type="error" message={t("zdx.text.system.plugin.uiFailed")}
      action={<Button onClick={() => { setFailed(false); setAttempt(n => n + 1); }}>{t("zdx.label.plugin.retry")}</Button>} />;
    return <iframe key={attempt} title={plugin.name} sandbox="allow-scripts" referrerPolicy="no-referrer"
      className="h-full w-full border-0" srcDoc={documentSource} onLoad={event => connect(event.currentTarget)} />;
  };
}
