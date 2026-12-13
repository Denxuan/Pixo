import { ClockCircleOutlined, CodeOutlined, DiffOutlined, KeyOutlined, LockOutlined, NumberOutlined, SafetyCertificateOutlined, ScheduleOutlined } from "@ant-design/icons";

export const TOOLS = [
  { id: "timestamp", icon: ClockCircleOutlined, labelKey: "zdx.label.devtools.tool.timestamp", textKey: "zdx.text.devtools.tool.timestamp" },
  { id: "cron", icon: ScheduleOutlined, labelKey: "zdx.label.devtools.tool.cron", textKey: "zdx.text.devtools.tool.cron" },
  { id: "uuid", icon: NumberOutlined, labelKey: "zdx.label.devtools.tool.uuid", textKey: "zdx.text.devtools.tool.uuid" },
  { id: "password", icon: LockOutlined, labelKey: "zdx.label.devtools.tool.password", textKey: "zdx.text.devtools.tool.password" },
  { id: "hmac", icon: KeyOutlined, labelKey: "zdx.label.devtools.tool.hmac", textKey: "zdx.text.devtools.tool.hmac" },
  { id: "jwt", icon: SafetyCertificateOutlined, labelKey: "zdx.label.devtools.tool.jwt", textKey: "zdx.text.devtools.tool.jwt" },
  { id: "regex", icon: CodeOutlined, labelKey: "zdx.label.devtools.tool.regex", textKey: "zdx.text.devtools.tool.regex" },
  { id: "json", icon: DiffOutlined, labelKey: "zdx.label.devtools.tool.json", textKey: "zdx.text.devtools.tool.json" },
] as const;

export type ToolId = (typeof TOOLS)[number]["id"];
