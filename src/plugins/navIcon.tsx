import type { ComponentType } from "react";
import * as AntIcons from "@ant-design/icons";

const ICONS = AntIcons as unknown as Record<string, unknown>;

export function isPluginIconName(name: string) {
  if (typeof name !== "string" || !/^[A-Z][A-Za-z0-9]{1,63}$/.test(name)) return false;
  return ["Outlined", "Filled", "TwoTone"].some((suffix) => name.length > suffix.length && name.endsWith(suffix));
}

function iconComponent(name: string): ComponentType | null {
  if (!isPluginIconName(name)) return null;
  const icon = ICONS[name];
  if (typeof icon === "function") return icon as ComponentType;
  if (icon && typeof icon === "object" && "$$typeof" in icon) return icon as ComponentType;
  return null;
}

export default function PluginNavIcon({ name }: { name: string }) {
  const Icon = iconComponent(name);
  if (!Icon) return <AppstoreOutlined />;
  return <Icon />;
}
