import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { DockerRequestError } from "@plugins/docker/ui/api";
import type { DockerHostKeyEvent, DockerPromptEvent } from "@plugins/docker/ui/types";
import { dockerErrorText } from "@plugins/docker/ui/message";

export type DockerDecision = {
  sessionId: number;
  hostName: string;
  event: DockerHostKeyEvent | DockerPromptEvent;
};

function promptHeading(t: (key: string, options?: Record<string, unknown>) => string, prompt: DockerPromptEvent | null, hostName?: string) {
  const name = prompt?.hostName || hostName || "";
  if (!prompt || prompt.kind === "password") return t("zdx.text.docker.passwordPrompt", { name });
  if (prompt.kind === "passphrase") return t("zdx.text.docker.passphrasePrompt", { name });
  return prompt.label || prompt.title || t("zdx.text.docker.keyboardPrompt", { name });
}

export default function ConnectPrompt({
  decision,
  onDone,
  onHostKey,
  onAnswer,
}: {
  decision: DockerDecision | null;
  onDone: () => void;
  onHostKey: (sessionId: number, accept: boolean) => Promise<void>;
  onAnswer: (sessionId: number, promptId: number, secret: string, remember: boolean, cancel: boolean) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [secret, setSecret] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const hostkey = decision?.event.type === "hostkey" ? decision.event : null;
  const prompt = decision?.event.type === "prompt" ? decision.event : null;

  useEffect(() => {
    setSecret("");
    setRemember(decision?.event.type === "prompt" ? Boolean(decision.event.remember) : false);
    setError("");
  }, [decision]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
      onDone();
    } catch (caught) {
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    } finally {
      setBusy(false);
    }
  }

  function submitPrompt() {
    if (!decision || !prompt) return;
    void run(() => onAnswer(decision.sessionId, prompt.promptId, secret, remember, false));
  }

  return (
    <>
      <Dialog
        open={hostkey !== null}
        dismissable={false}
        onOpenChange={() => undefined}
        title={t("zdx.text.docker.hostkeyTitle", { name: decision?.hostName ?? "" })}
        footer={(
          <>
            {hostkey?.status !== "changed" && (
              <Button variant="outline" loading={busy} onClick={() => {
                if (!decision || !hostkey) return;
                if (hostkey.status !== "unknown") {
                  onDone();
                  return;
                }
                void run(() => onHostKey(decision.sessionId, false));
              }}>{t("zdx.label.docker.cancel")}</Button>
            )}
            <Button loading={busy} onClick={() => {
              if (!decision || hostkey?.status !== "unknown") {
                onDone();
                return;
              }
              void run(() => onHostKey(decision.sessionId, true));
            }}>{hostkey?.status === "unknown" ? t("zdx.label.docker.trust") : t("zdx.label.docker.confirm")}</Button>
          </>
        )}
      >
        {hostkey && (
          <div className="flex flex-col gap-2 text-sm">
            <div>{hostkey.status === "unknown" ? t("zdx.text.docker.hostkeyUnknown") : hostkey.revoked ? t("zdx.text.docker.hostkeyRevoked") : t("zdx.text.docker.hostkeyChanged")}</div>
            <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{hostkey.algorithm}</code>
            <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{hostkey.fingerprint}</code>
            {hostkey.previous && hostkey.previous !== hostkey.fingerprint && <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{hostkey.previous}</code>}
            {hostkey.source === "user" && <div>{t("zdx.text.docker.hostkeyUserFile")}</div>}
            {error && <Alert tone="error">{error}</Alert>}
          </div>
        )}
      </Dialog>
      <Dialog
        open={prompt !== null}
        dismissable={false}
        onOpenChange={() => undefined}
        title={promptHeading(t, prompt, decision?.hostName)}
        footer={(
          <>
            <Button variant="outline" loading={busy} onClick={() => {
              if (!decision || !prompt) return;
              void run(() => onAnswer(decision.sessionId, prompt.promptId, "", false, true));
            }}>{t("zdx.label.docker.cancel")}</Button>
            <Button loading={busy} onClick={submitPrompt}>{t("zdx.label.docker.confirm")}</Button>
          </>
        )}
      >
        <div className="flex flex-col gap-3 text-sm">
          {prompt?.title && prompt.title !== prompt.label && <div>{prompt.title}</div>}
          {prompt?.instructions && <div>{prompt.instructions}</div>}
          <Input
            autoFocus
            type={prompt?.echo ? "text" : "password"}
            aria-label={prompt?.label || t("zdx.label.docker.secret")}
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
            onCopy={prompt?.echo ? undefined : (event) => event.preventDefault()}
            onCut={prompt?.echo ? undefined : (event) => event.preventDefault()}
            onKeyDown={(event) => {
              if (event.key === "Enter") submitPrompt();
            }}
          />
          {prompt?.canRemember && (
            <Checkbox checked={remember} label={t(prompt.kind === "passphrase" ? "zdx.label.docker.rememberPassphrase" : "zdx.label.docker.rememberPassword")} onCheckedChange={setRemember} />
          )}
          {prompt?.canRemember && <p className="text-xs text-muted-foreground">{t("zdx.text.docker.rememberHint")}</p>}
          {error && <Alert tone="error">{error}</Alert>}
        </div>
      </Dialog>
    </>
  );
}
