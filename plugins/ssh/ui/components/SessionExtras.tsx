import { Code2, Waypoints } from "lucide-react";

import { SshRequestError, sshDeleteSnippet, sshForwardClose, sshForwardOpen, sshForwards, sshSaveSnippet, sshSnippets } from "@/api/ssh";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip } from "@/components/ui/tooltip";
import type { SshForward, SshSnippet } from "@/types/ssh";
import { sshErrorText } from "@/utils/sshMessage";

export default function SessionExtras({
  sessionId,
  ready,
  onSend,
}: {
  sessionId: number;
  ready: boolean;
  onSend: (body: string) => void;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<"forward" | "snippet" | null>(null);
  const [forwards, setForwards] = useState<SshForward[]>([]);
  const [snippets, setSnippets] = useState<SshSnippet[]>([]);
  const [kind, setKind] = useState<"local" | "remote" | "dynamic">("local");
  const [listenPort, setListenPort] = useState<number | null>(8080);
  const [targetHost, setTargetHost] = useState("127.0.0.1");
  const [targetPort, setTargetPort] = useState<number | null>(80);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState("");

  const loadForwards = useCallback(async () => {
    if (!sessionId) {
      setForwards([]);
      return;
    }
    try {
      setForwards(await sshForwards(sessionId));
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }, [sessionId, t]);

  const loadSnippets = useCallback(async () => {
    try {
      setSnippets(await sshSnippets());
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }, [t]);

  useEffect(() => {
    if (mode === "forward") void loadForwards();
    if (mode === "snippet") void loadSnippets();
  }, [loadForwards, loadSnippets, mode]);

  async function addForward() {
    if (!sessionId || !listenPort) return;
    if (kind !== "dynamic" && (!targetPort || targetHost.trim().length === 0)) return;
    setError("");
    try {
      await sshForwardOpen(sessionId, kind, listenPort, kind === "dynamic" ? "" : targetHost.trim(), kind === "dynamic" ? 0 : targetPort ?? 0);
      await loadForwards();
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  async function stopForward(id: number) {
    setError("");
    try {
      await sshForwardClose(sessionId, id);
      await loadForwards();
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  async function saveSnippet() {
    setError("");
    try {
      await sshSaveSnippet({ title, body });
      setTitle("");
      setBody("");
      await loadSnippets();
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  async function removeSnippet(id: number) {
    setError("");
    try {
      await sshDeleteSnippet(id);
      await loadSnippets();
    } catch (caught) {
      if (caught instanceof SshRequestError) setError(sshErrorText(t, caught));
    }
  }

  return (
    <>
      <Tooltip label={t("zdx.label.ssh.forwards")}>
        <Button size="icon-sm" variant="outline" aria-label={t("zdx.label.ssh.forwards")} disabled={!ready} onClick={() => { setError(""); setMode("forward"); }}><Waypoints /></Button>
      </Tooltip>
      <Tooltip label={t("zdx.label.ssh.snippets")}>
        <Button size="icon-sm" variant="outline" aria-label={t("zdx.label.ssh.snippets")} onClick={() => { setError(""); setMode("snippet"); }}><Code2 /></Button>
      </Tooltip>
      <Sheet
        open={mode !== null}
        onOpenChange={(next) => { if (!next) setMode(null); }}
        title={t(mode === "snippet" ? "zdx.label.ssh.snippets" : "zdx.label.ssh.forwards")}
      >
        {error && <Alert tone="error" className="mb-3">{error}</Alert>}
        {mode === "forward" && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">{t("zdx.text.ssh.forwardHelp")}</p>
            <div className="inline-flex w-fit rounded-md border border-input p-0.5" role="radiogroup" aria-label={t("zdx.label.ssh.forwards")}>
              {(["local", "remote", "dynamic"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={kind === value}
                  className={kind === value ? "h-7 rounded-sm bg-primary px-2.5 text-xs font-medium text-primary-foreground" : "h-7 rounded-sm px-2.5 text-xs text-muted-foreground hover:text-foreground"}
                  onClick={() => setKind(value)}
                >
                  {t(value === "local" ? "zdx.label.ssh.forwardLocal" : value === "remote" ? "zdx.label.ssh.forwardRemote" : "zdx.label.ssh.forwardDynamic")}
                </button>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              {t(kind === "remote" ? "zdx.text.ssh.forwardRemoteHelp" : kind === "dynamic" ? "zdx.text.ssh.forwardDynamicHelp" : "zdx.text.ssh.forwardLocalHelp")}
            </p>
            <label className="flex flex-col gap-1 text-sm">
              <span>{t(kind === "remote" ? "zdx.label.ssh.remotePort" : "zdx.label.ssh.localPort")}</span>
              <Input
                type="number"
                aria-label={t(kind === "remote" ? "zdx.label.ssh.remotePort" : "zdx.label.ssh.localPort")}
                min={1}
                max={65535}
                value={listenPort ?? ""}
                placeholder={t(kind === "remote" ? "zdx.placeholder.ssh.remotePort" : "zdx.placeholder.ssh.localPort")}
                onChange={(event) => setListenPort(event.target.value === "" ? null : Number(event.target.value))}
              />
            </label>
            {kind !== "dynamic" && (
              <>
                <label className="flex flex-col gap-1 text-sm">
                  <span>{t(kind === "remote" ? "zdx.label.ssh.localForwardHost" : "zdx.label.ssh.remoteHost")}</span>
                  <Input
                    aria-label={t(kind === "remote" ? "zdx.label.ssh.localForwardHost" : "zdx.label.ssh.remoteHost")}
                    value={targetHost}
                    placeholder={t(kind === "remote" ? "zdx.placeholder.ssh.localForwardHost" : "zdx.placeholder.ssh.remoteHost")}
                    onChange={(event) => setTargetHost(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>{t(kind === "remote" ? "zdx.label.ssh.localPort" : "zdx.label.ssh.remotePort")}</span>
                  <Input
                    type="number"
                    aria-label={t(kind === "remote" ? "zdx.label.ssh.localPort" : "zdx.label.ssh.remotePort")}
                    min={1}
                    max={65535}
                    value={targetPort ?? ""}
                    placeholder={t(kind === "remote" ? "zdx.placeholder.ssh.localPort" : "zdx.placeholder.ssh.remotePort")}
                    onChange={(event) => setTargetPort(event.target.value === "" ? null : Number(event.target.value))}
                  />
                </label>
              </>
            )}
            <Button disabled={!ready || !listenPort || (kind !== "dynamic" && (!targetPort || targetHost.trim().length === 0))} onClick={() => void addForward()}>{t("zdx.label.ssh.forwardAdd")}</Button>
            {forwards.length === 0 && <p className="text-sm text-muted-foreground">{t("zdx.text.ssh.forwardEmpty")}</p>}
            {forwards.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 border-t border-border py-2 text-sm">
                <span className="min-w-0 truncate">{forwardLabel(t, item)}</span>
                <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void stopForward(item.id)}>{t("zdx.label.ssh.forwardClose")}</Button>
              </div>
            ))}
          </div>
        )}
        {mode === "snippet" && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">{t("zdx.text.ssh.snippetHelp")}</p>
            <label className="flex flex-col gap-1 text-sm">
              <span>{t("zdx.label.ssh.snippetTitle")}</span>
              <Input aria-label={t("zdx.label.ssh.snippetTitle")} value={title} placeholder={t("zdx.placeholder.ssh.snippetTitle")} onChange={(event) => setTitle(event.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>{t("zdx.label.ssh.snippetBody")}</span>
              <Textarea aria-label={t("zdx.label.ssh.snippetBody")} value={body} placeholder={t("zdx.placeholder.ssh.snippetBody")} rows={4} onChange={(event) => setBody(event.target.value)} />
            </label>
            <Button disabled={title.trim().length === 0 || body.trim().length === 0} onClick={() => void saveSnippet()}>{t("zdx.label.ssh.snippetAdd")}</Button>
            {snippets.length === 0 && <p className="text-sm text-muted-foreground">{t("zdx.text.ssh.snippetEmpty")}</p>}
            {snippets.map((item) => (
              <div key={item.id} className="flex flex-col gap-1 border-t border-border py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{item.title}</span>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" disabled={!ready} onClick={() => onSend(item.body)}>{t("zdx.label.ssh.snippetSend")}</Button>
                    <Button variant="ghost" size="sm" className="text-destructive" onClick={() => void removeSnippet(item.id)}>{t("zdx.label.ssh.snippetDelete")}</Button>
                  </div>
                </div>
                <p className="whitespace-pre-wrap text-xs text-muted-foreground">{item.body}</p>
              </div>
            ))}
          </div>
        )}
      </Sheet>
    </>
  );
}

function forwardLabel(t: (key: string, options?: Record<string, unknown>) => string, item: SshForward) {
  if (item.kind === "dynamic") return t("zdx.text.ssh.forwardDynamicRow", { port: item.listenPort });
  if (item.kind === "remote") return t("zdx.text.ssh.forwardRemoteRow", { listen: item.listenPort, host: item.targetHost, port: item.targetPort });
  return t("zdx.text.ssh.forwardLocalRow", { listen: item.listenPort, host: item.targetHost, port: item.targetPort });
}
