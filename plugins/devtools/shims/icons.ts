import { externals } from "./externals";

function icon(name: keyof typeof import("@ant-design/icons")) {
  return externals().icons[name];
}

export const ArrowLeftOutlined = icon("ArrowLeftOutlined");
export const CheckOutlined = icon("CheckOutlined");
export const ClockCircleOutlined = icon("ClockCircleOutlined");
export const CodeOutlined = icon("CodeOutlined");
export const CopyOutlined = icon("CopyOutlined");
export const DiffOutlined = icon("DiffOutlined");
export const KeyOutlined = icon("KeyOutlined");
export const LockOutlined = icon("LockOutlined");
export const NumberOutlined = icon("NumberOutlined");
export const PoweroffOutlined = icon("PoweroffOutlined");
export const SafetyCertificateOutlined = icon("SafetyCertificateOutlined");
export const ScheduleOutlined = icon("ScheduleOutlined");
