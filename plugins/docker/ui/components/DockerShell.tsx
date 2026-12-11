import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import xtermCss from "@xterm/xterm/css/xterm.css?inline";
import { Channel } from "@tauri-apps/api/core";

import { Alert } from "@/components/ui/alert";
import { Dialog } from "@/components/ui/dialog";
import { DockerRequestError, dockerExecClose, dockerExecOpen, dockerExecResize, dockerExecWrite, type DockerExecEvent } from "@plugins/docker/ui/api";
import { useSettingsStore } from "@/stores/settings";
import { isDarkTheme } from "@/utils/theme";
import { dockerErrorText } from "@plugins/docker/ui/message";
import { TERMINAL_FONT, terminalBytes, terminalTheme } from "@plugins/docker/ui/terminal";

const SHELLS = [
  { command: "/bin/sh", label: "sh" },
  { command: "/bin/bash", label: "bash" },
  { command: "/bin/ash", label: "ash" },
  { command: "/bin/zsh", label: "zsh" },
] as const;

const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
const subscribeScheme = (onChange: () => void) => {
  colorScheme.addEventListener("change", onChange);
  return () => colorScheme.removeEventListener("change", onChange);
};

export default function DockerShell({
  endpointId,
  container,
  onClose,
}: {
  endpointId: number;
  container: { id: string; name: string } | null;
  onClose: () => void;
}) {
  if (typeof document !== "undefined" && !document.querySelector("style[data-pixo-xterm]")) {
    const style = document.createElement("style");
    style.dataset.pixoXterm = "";
    style.textContent = xtermCss;
    document.head.appendChild(style);
  }
  const { t } = useTranslation();
  const mode = useSettingsStore((state) => state.mode);
  const systemDark = useSyncExternalStore(subscribeScheme, () => colorScheme.matches);
  const dark = isDarkTheme(mode, systemDark);
  const [error, setError] = useState("");
  const [command, setCommand] = useState<(typeof SHELLS)[number]["command"]>("/bin/sh");
  const host = useRef<HTMLDivElement>(null);
  const session = useRef(0);

  useEffect(() => {
    setCommand("/bin/sh");
    setError("");
  }, [container?.id]);

  useEffect(() => {
    const node = host.current;
    if (!container || !node) return;
    const term = new Terminal({
      cursorBlink: true,
      fontSize: 14,
      fontFamily: TERMINAL_FONT,
      theme: terminalTheme(dark),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(node);
    fit.fit();
    const output = new Channel<unknown>((message) => {
      const bytes = terminalBytes(message);
      if (bytes && bytes.byteLength > 0) term.write(bytes);
    });
    const events = new Channel<DockerExecEvent>();
    events.onmessage = (event) => {
      if (event.type === "closed" && event.code !== "disconnected") {
        setError(dockerErrorText(t, { code: event.code, params: event.params ?? {} }));
      }
    };
    let closed = false;
    term.onData((data) => {
      const id = session.current;
      if (!id) return;
      void dockerExecWrite(id, Array.from(new TextEncoder().encode(data))).catch(() => undefined);
    });
    term.onResize(({ cols, rows }) => {
      const id = session.current;
      if (id) void dockerExecResize(id, cols, rows).catch(() => undefined);
    });
    void dockerExecOpen(endpointId, container.id, term.cols || 80, term.rows || 24, command, output, events).then((id) => {
      if (closed) {
        void dockerExecClose(id).catch(() => undefined);
        return;
      }
      session.current = id;
      fit.fit();
      void dockerExecResize(id, term.cols, term.rows).catch(() => undefined);
      term.focus();
    }).catch((caught: unknown) => {
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
    });
    const observer = new ResizeObserver(() => {
      fit.fit();
    });
    observer.observe(node);
    return () => {
      closed = true;
      observer.disconnect();
      const id = session.current;
      session.current = 0;
      if (id) void dockerExecClose(id).catch(() => undefined);
      term.dispose();
    };
  }, [command, container, dark, endpointId, t]);

  return (
    <Dialog
      wide
      open={container !== null}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title={container ? t("zdx.text.docker.shellTitle", { name: container.name }) : t("zdx.label.docker.shell")}
    >
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">{t("zdx.text.docker.shellHint")}</p>
        <div className="inline-flex w-fit rounded-md border border-input p-0.5" role="radiogroup" aria-label={t("zdx.label.docker.shell")}>
          {SHELLS.map((shell) => (
            <button
              key={shell.command}
              type="button"
              role="radio"
              aria-checked={command === shell.command}
              className={command === shell.command ? "h-7 rounded-sm bg-primary px-2.5 text-xs font-medium text-primary-foreground" : "h-7 rounded-sm px-2.5 text-xs text-muted-foreground hover:text-foreground"}
              onClick={() => {
                setError("");
                setCommand(shell.command);
              }}
            >
              {shell.label}
            </button>
          ))}
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        <div ref={host} className="h-96 overflow-hidden rounded-md" />
      </div>
    </Dialog>
  );
}
