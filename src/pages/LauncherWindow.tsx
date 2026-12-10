import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { MemoryRouter } from "react-router";

import { clipboardStatus, dismissLauncher, launcherOpen } from "@/api/clipboard";
import { screenshotGetSettings } from "@/api/screenshot";
import Launcher from "@/components/Launcher";
import { useHostOs } from "@/hooks/useHostOs";
import { pluginsFor } from "@/plugins/registry";
import type { ClipboardStatus } from "@/types/clipboard";
import { isDesktop } from "@/utils/desktop";
import { isApplePlatform } from "@/utils/shortcut";

export default function LauncherWindow() {
  const hostOs = useHostOs();
  const [clipboardOn, setClipboardOn] = useState<boolean | null>(null);
  const [screenshotOn, setScreenshotOn] = useState<boolean | null>(null);
  const [pluginOn, setPluginOn] = useState<Record<string, boolean | null>>({});
  const plugins = useMemo(
    () => pluginsFor(hostOs).map((plugin) => ({ plugin, enabled: pluginOn[plugin.id] ?? null })),
    [hostOs, pluginOn],
  );

  useEffect(() => {
    const nodes = [document.documentElement, document.body, document.getElementById("root")].filter((node): node is HTMLElement => node instanceof HTMLElement);
    const previous = nodes.map((node) => node.style.background);
    for (const node of nodes) node.style.background = "transparent";
    return () => {
      nodes.forEach((node, position) => {
        node.style.background = previous[position] ?? "";
      });
    };
  }, []);

  useEffect(() => {
    if (!isDesktop()) return;
    let disposed = false;
    const stops: Array<() => void> = [];
    void clipboardStatus().then((status) => {
      if (!disposed) setClipboardOn(status.enabled);
    }).catch(() => undefined);
    void screenshotGetSettings().then((settings) => {
      if (!disposed) setScreenshotOn(settings.enabled);
    }).catch(() => undefined);
    for (const plugin of pluginsFor(hostOs)) {
      void plugin.status().then((status) => {
        if (!disposed) setPluginOn((current) => ({ ...current, [plugin.id]: status.enabled }));
      }).catch(() => undefined);
      void listen<boolean>(plugin.enabledEvent, (event) => {
        setPluginOn((current) => ({ ...current, [plugin.id]: event.payload }));
      }).then((unlisten) => {
        if (disposed) unlisten();
        else stops.push(unlisten);
      });
    }
    void listen<ClipboardStatus>("clipboard://status", (event) => {
      setClipboardOn(event.payload.enabled);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stops.push(unlisten);
    });
    void listen<boolean>("screenshot://enabled", (event) => {
      setScreenshotOn(event.payload);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stops.push(unlisten);
    });
    return () => {
      disposed = true;
      for (const stop of stops) stop();
    };
  }, [hostOs]);

  useEffect(() => {
    if (!isDesktop() || isApplePlatform()) return;
    let armed = false;
    const timer = window.setTimeout(() => {
      armed = true;
    }, 300);
    let stop: (() => void) | undefined;
    let disposed = false;
    void getCurrentWindow().onFocusChanged(({ payload }) => {
      if (armed && !payload) void dismissLauncher();
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      stop?.();
    };
  }, []);

  return (
    <MemoryRouter>
      <Launcher
        open
        detached
        clipboardOn={clipboardOn}
        screenshotOn={screenshotOn}
        plugins={plugins}
        yieldPaste
        openMain={(path, state) => {
          const hostId = state && "hostId" in state ? Number((state as { hostId?: unknown }).hostId) : undefined;
          void launcherOpen(path, hostId !== undefined && Number.isFinite(hostId) ? hostId : undefined);
        }}
        onClose={() => {
          void dismissLauncher();
        }}
      />
    </MemoryRouter>
  );
}
