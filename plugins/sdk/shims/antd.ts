import { externals } from "./externals";

function pick<K extends keyof typeof import("antd")>(key: K) {
  return externals().antd[key];
}

export const Alert = pick("Alert");
export const Button = pick("Button");
export const Dropdown = pick("Dropdown");
export const Flex = pick("Flex");
export const Input = pick("Input");
export const Drawer = pick("Drawer");
export const Modal = pick("Modal");
export const Segmented = pick("Segmented");
export const Spin = pick("Spin");
export const Table = pick("Table");
export const Tag = pick("Tag");
export const Typography = pick("Typography");
export const theme = pick("theme");
export const Checkbox = pick("Checkbox");
export const Empty = pick("Empty");
