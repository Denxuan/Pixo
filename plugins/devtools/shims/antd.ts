import { externals } from "./externals";

function pick<K extends keyof typeof import("antd")>(key: K) {
  return externals().antd[key];
}

export const Alert = pick("Alert");
export const Button = pick("Button");
export const Checkbox = pick("Checkbox");
export const Input = pick("Input");
export const InputNumber = pick("InputNumber");
export const Modal = pick("Modal");
export const Segmented = pick("Segmented");
export const Select = pick("Select");
export const Switch = pick("Switch");
export const Tag = pick("Tag");
export const Tooltip = pick("Tooltip");
export const Typography = pick("Typography");
export const theme = pick("theme");
export const QRCode = pick("QRCode");
