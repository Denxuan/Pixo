import type { ReactNode } from "react";

import type { InstalledPlugin } from "@/api/plugins";
import Page from "@/components/Page";
import PluginBoundary from "@/components/PluginBoundary";
import { invalidatePluginSurfaces, loadPluginSurface } from "@/plugins/surface";

export default function InstalledPluginPage({ plugin }: { plugin: InstalledPlugin }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const translate = useRef(t);
  translate.current = t;
  const pluginRef = useRef(plugin);
  pluginRef.current = plugin;
  const [phase, setPhase] = useState<"loading" | "missing" | "failed" | "timeout" | "ready">("loading");
  const [attempt, setAttempt] = useState(0);
  const [node, setNode] = useState<ReactNode>(null);

  useEffect(() => {
    let alive = true;
    setPhase("loading");
    setNode(null);
    void loadPluginSurface(pluginRef.current, {
      navigate: path => navigateRef.current(path),
      i18n,
      t: (key, options) => (options ? translate.current(key, options) : translate.current(key)),
    }).then((result) => {
      if (!alive) return;
      if (result.status === "missing" || result.status === "timeout") {
        setPhase(result.status);
        return;
      }
      const PageComponent = result.surface?.Page;
      if (result.status !== "ready" || !PageComponent) {
        setPhase("failed");
        return;
      }
      setNode(<PageComponent />);
      setPhase("ready");
    }).catch(() => { if (alive) setPhase("failed"); });
    return () => {
      alive = false;
    };
  }, [plugin.id, plugin.version, plugin.workspaceRevision, i18n, attempt]);

  if (phase === "loading") {
    return (
      <Page title={plugin.name} description={plugin.description}>
        <Spin />
      </Page>
    );
  }
  function retry() {
    invalidatePluginSurfaces(plugin.id);
    setPhase("loading");
    setAttempt(n => n + 1);
  }
  const failure = (
    <Page title={plugin.name} description={plugin.description}>
      <Alert type="error" showIcon message={phase === "timeout" ? t("zdx.text.system.plugin.uiTimeout") : t("zdx.text.system.plugin.uiFailed")}
        action={<Button onClick={retry}>{t("zdx.label.plugin.retry")}</Button>} />
    </Page>
  );
  if (phase === "failed" || phase === "timeout") return failure;
  if (phase === "missing") {
    return (
      <Page title={plugin.name} description={plugin.description}>
        <Alert type="info" showIcon message={t("zdx.text.system.plugin.loaded")} />
      </Page>
    );
  }
  return (
    <PluginBoundary resetKey={plugin.id + attempt} fallback={failure}>
      {node}
    </PluginBoundary>
  );
}
