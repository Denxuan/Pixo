import PluginBoundary from "@/components/PluginBoundary";
import AppShell from "@/layout/AppShell";

function GuardedShell() {
  const { t } = useTranslation();
  return (
    <PluginBoundary resetKey="shell" fallback={
      <div className="flex h-full items-center justify-center p-6">
        <Alert type="error" showIcon message={t("zdx.text.system.plugin.uiFailed")} />
      </div>
    }>
      <AppShell />
    </PluginBoundary>
  );
}

export default function AppRouter() {
  return (
    <HashRouter>
      <Routes>
        <Route path="*" element={<GuardedShell />} />
      </Routes>
    </HashRouter>
  );
}
