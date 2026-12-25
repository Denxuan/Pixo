import { externals } from "./externals";

function pick<K extends keyof typeof import("antd")>(key: K) {
  return externals().antd[key];
}

export const Alert = pick("Alert");
export const Button = pick("Button");
export const Card = pick("Card");
export const Checkbox = pick("Checkbox");
export const Dropdown = pick("Dropdown");
export const Empty = pick("Empty");
export const Flex = pick("Flex");
export const Input = pick("Input");
export const InputNumber = pick("InputNumber");
export const Modal = pick("Modal");
export const Popconfirm = pick("Popconfirm");
export const Popover = pick("Popover");
export const Radio = pick("Radio");
export const Segmented = pick("Segmented");
export const Select = pick("Select");
export const Space = pick("Space");
export const Spin = pick("Spin");
export const Splitter = pick("Splitter");
export const Switch = pick("Switch");
export const Table = pick("Table");
export const Tabs = pick("Tabs");
export const Tag = pick("Tag");
export const Tooltip = pick("Tooltip");
export const Typography = pick("Typography");
export const theme = pick("theme");
