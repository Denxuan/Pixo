import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";

import type { InstalledPlugin } from "@/api/plugins";
import Page from "@/components/Page";
import PluginBoundary from "@/components/PluginBoundary";
import { loadPluginSurface } from "@/plugins/surface";

export default function InstalledPluginPage({ plugin }: { plugin: InstalledPlugin }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const translate = useRef(t);
  translate.current = t;
  const pluginRef = useRef(plugin);
  pluginRef.current = plugin;
  const [phase, setPhase] = useState<"loading" | "missing" | "failed" | "ready">("loading");
  const [node, setNode] = useState<ReactNode>(null);

  useEffect(() => {
    let alive = true;
    setPhase("loading");
    setNode(null);
    void loadPluginSurface(pluginRef.current, {
      navigate,
      i18n,
      t: (key, options) => (options ? translate.current(key, options) : translate.current(key)),
    }).then((result) => {
      if (!alive) return;
      if (result.status === "missing") {
        setPhase("missing");
        return;
      }
      const PageComponent = result.surface?.Page;
      if (result.status !== "ready" || !PageComponent) {
        setPhase("failed");
        return;
      }
      setNode(<PageComponent />);
      setPhase("ready");
    });
    return () => {
      alive = false;
    };
  }, [plugin.id, i18n, navigate]);

  if (phase === "loading") {
    return (
      <Page title={plugin.name} description={plugin.description}>
        <Spin />
      </Page>
    );
  }
  if (phase === "failed") {
    return (
      <Page title={plugin.name} description={plugin.description}>
        <Alert type="error" showIcon message={t("zdx.text.system.plugin.uiFailed")} />
      </Page>
    );
  }
  if (phase === "missing") {
    return (
      <Page title={plugin.name} description={plugin.description}>
        <Alert type="info" showIcon message={t("zdx.text.system.plugin.loaded")} />
      </Page>
    );
  }
  return (
    <PluginBoundary resetKey={plugin.id} fallback={
      <Page title={plugin.name} description={plugin.description}>
        <Alert type="error" showIcon message={t("zdx.text.system.plugin.uiFailed")} />
      </Page>
    }>
      {node}
    </PluginBoundary>
  );
}
