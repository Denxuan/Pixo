import { externals } from "./externals";

function pick<K extends keyof typeof import("antd")>(key: K) {
  return externals().antd[key];
}

export const Alert = pick("Alert");
export const AutoComplete = pick("AutoComplete");
export const Button = pick("Button");
export const Checkbox = pick("Checkbox");
export const Drawer = pick("Drawer");
export const Dropdown = pick("Dropdown");
export const Empty = pick("Empty");
export const Flex = pick("Flex");
export const Form = pick("Form");
export const Input = pick("Input");
export const InputNumber = pick("InputNumber");
export const Modal = pick("Modal");
export const Progress = pick("Progress");
export const Radio = pick("Radio");
export const Segmented = pick("Segmented");
export const Select = pick("Select");
export const Space = pick("Space");
export const Spin = pick("Spin");
export const Switch = pick("Switch");
export const Table = pick("Table");
export const Tabs = pick("Tabs");
export const Tag = pick("Tag");
export const Tooltip = pick("Tooltip");
export const Typography = pick("Typography");
export const theme = pick("theme");
