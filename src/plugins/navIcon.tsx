import { Coffee, Container, LayoutGrid, Server, type LucideIcon } from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  AppstoreOutlined: LayoutGrid,
  CloudServerOutlined: Server,
  CoffeeOutlined: Coffee,
  DockerOutlined: Container,
};

export function isPluginIconName(name: string) {
  if (typeof name !== "string" || !/^[A-Z][A-Za-z0-9]{1,63}$/.test(name)) return false;
  return ["Outlined", "Filled", "TwoTone"].some((suffix) => name.length > suffix.length && name.endsWith(suffix));
}

export default function PluginNavIcon({ name }: { name: string }) {
  const Icon = isPluginIconName(name) ? ICONS[name] ?? LayoutGrid : LayoutGrid;
  return <Icon className="h-4 w-4" />;
}
