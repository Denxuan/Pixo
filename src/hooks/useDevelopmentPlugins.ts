import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useNavigate } from "react-router";
import { development, type DevelopmentRow } from "@/api/pluginDevelopment";
import { isDesktop } from "@/utils/desktop";

const checking = new Set<number>();

export function useDevelopmentPlugins() {
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const route = useRef(navigate);
  route.current = navigate;
  useEffect(() => {
    if (!import.meta.env.DEV || !isDesktop() || getCurrentWindow().label !== "main") return;
    let active = true;
    let sequence = 0;
    async function refresh() {
      const ticket = ++sequence;
      const rows = await development<Pick<DevelopmentRow, "revision" | "id">[]>("pending");
      if (!active || ticket !== sequence) return;
      for (const revision of checking) {
        if (!rows.some(row => row.revision === revision)) checking.delete(revision);
      }
      for (const { id, revision } of rows) {
        if (checking.has(revision)) continue;
        checking.add(revision);
        void check(id, revision).catch(console.error);
      }
    }
    async function check(id: string, revision: number) {
      const { prepareCandidate, discardCandidate } = await import("@/plugins/surface");
      try {
        const { source } = await development<{ source: string }>("candidate", id, revision);
        await prepareCandidate(id, revision, source, {
          navigate: path => route.current(path), i18n,
          t: (key, options) => i18n.t(key, options ?? {}),
        });
        await development("accept", id, revision);
      } catch (error) {
        discardCandidate(revision);
        console.error("Plugin registration failed", id, error);
        await development("reject", id, revision);
      }
    }
    const listeners = [
      listen("plugin://development", () => void refresh().catch(console.error)),
      listen<number>("plugin://discard", ({ payload }) => {
        void import("@/plugins/surface").then(mod => mod.discardCandidate(payload));
      }),
    ];
    void Promise.all(listeners).then(refresh).catch(console.error);
    return () => {
      active = false;
      for (const stop of listeners) void stop.then(fn => fn());
    };
  }, [i18n]);
}
