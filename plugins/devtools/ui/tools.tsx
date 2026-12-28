import { ClockCircleOutlined, CodeOutlined, DiffOutlined, KeyOutlined, LockOutlined, NumberOutlined, SafetyCertificateOutlined, SafetyOutlined, ScheduleOutlined, SecurityScanOutlined, SwapOutlined, UnlockOutlined } from "@ant-design/icons";

export const TOOLS = [
  { id: "timestamp", icon: ClockCircleOutlined, labelKey: "zdx.label.devtools.tool.timestamp", textKey: "zdx.text.devtools.tool.timestamp" },
  { id: "cron", icon: ScheduleOutlined, labelKey: "zdx.label.devtools.tool.cron", textKey: "zdx.text.devtools.tool.cron" },
  { id: "uuid", icon: NumberOutlined, labelKey: "zdx.label.devtools.tool.uuid", textKey: "zdx.text.devtools.tool.uuid" },
  { id: "password", icon: LockOutlined, labelKey: "zdx.label.devtools.tool.password", textKey: "zdx.text.devtools.tool.password" },
  { id: "hmac", icon: KeyOutlined, labelKey: "zdx.label.devtools.tool.hmac", textKey: "zdx.text.devtools.tool.hmac" },
  { id: "jwt", icon: SafetyCertificateOutlined, labelKey: "zdx.label.devtools.tool.jwt", textKey: "zdx.text.devtools.tool.jwt" },
  { id: "base64", icon: SwapOutlined, labelKey: "zdx.label.devtools.tool.base64", textKey: "zdx.text.devtools.tool.base64" },
  { id: "cipher", icon: UnlockOutlined, labelKey: "zdx.label.devtools.tool.cipher", textKey: "zdx.text.devtools.tool.cipher" },
  { id: "bcrypt", icon: SafetyOutlined, labelKey: "zdx.label.devtools.tool.bcrypt", textKey: "zdx.text.devtools.tool.bcrypt" },
  { id: "rsa", icon: SecurityScanOutlined, labelKey: "zdx.label.devtools.tool.rsa", textKey: "zdx.text.devtools.tool.rsa" },
  { id: "regex", icon: CodeOutlined, labelKey: "zdx.label.devtools.tool.regex", textKey: "zdx.text.devtools.tool.regex" },
  { id: "json", icon: DiffOutlined, labelKey: "zdx.label.devtools.tool.json", textKey: "zdx.text.devtools.tool.json" },
] as const;

export type ToolId = (typeof TOOLS)[number]["id"];

export const toolGroups: { id: string; accent: string; tools: ToolId[] }[] = [
  {id:"generate", accent:"#2983d2", tools:["timestamp","cron","uuid","password"]},
  {id:"convert", accent:"#159679", tools:["json","regex","base64","jwt"]},
  {id:"security", accent:"#9868dc", tools:["cipher","hmac","rsa","bcrypt"]},
];
