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
  { id: "formats", icon: SwapOutlined, labelKey: "zdx.label.devtools.tool.formats", textKey: "zdx.text.devtools.tool.formats" },
  { id: "model", icon: CodeOutlined, labelKey: "zdx.label.devtools.tool.model", textKey: "zdx.text.devtools.tool.model" },
  { id: "sql", icon: CodeOutlined, labelKey: "zdx.label.devtools.tool.sql", textKey: "zdx.text.devtools.tool.sql" },
  { id: "path", icon: CodeOutlined, labelKey: "zdx.label.devtools.tool.path", textKey: "zdx.text.devtools.tool.path" },
  { id: "diff", icon: DiffOutlined, labelKey: "zdx.label.devtools.tool.diff", textKey: "zdx.text.devtools.tool.diff" },
  { id: "text", icon: CodeOutlined, labelKey: "zdx.label.devtools.tool.text", textKey: "zdx.text.devtools.tool.text" },
  { id: "codec", icon: SwapOutlined, labelKey: "zdx.label.devtools.tool.codec", textKey: "zdx.text.devtools.tool.codec" },
  { id: "radix", icon: NumberOutlined, labelKey: "zdx.label.devtools.tool.radix", textKey: "zdx.text.devtools.tool.radix" },
  { id: "storage", icon: SwapOutlined, labelKey: "zdx.label.devtools.tool.storage", textKey: "zdx.text.devtools.tool.storage" },
  { id: "cidr", icon: NumberOutlined, labelKey: "zdx.label.devtools.tool.cidr", textKey: "zdx.text.devtools.tool.cidr" },
  { id: "dates", icon: ClockCircleOutlined, labelKey: "zdx.label.devtools.tool.dates", textKey: "zdx.text.devtools.tool.dates" },
  { id: "lookup", icon: CodeOutlined, labelKey: "zdx.label.devtools.tool.lookup", textKey: "zdx.text.devtools.tool.lookup" },
  { id: "file", icon: SafetyOutlined, labelKey: "zdx.label.devtools.tool.file", textKey: "zdx.text.devtools.tool.file" },
  { id: "certificate", icon: SafetyCertificateOutlined, labelKey: "zdx.label.devtools.tool.certificate", textKey: "zdx.text.devtools.tool.certificate" },
  { id: "qr", icon: NumberOutlined, labelKey: "zdx.label.devtools.tool.qr", textKey: "zdx.text.devtools.tool.qr" },
] as const;

export type ToolId = (typeof TOOLS)[number]["id"];

export const toolGroups: { id: string; accent: string; tools: ToolId[] }[] = [
  {id:"generate", accent:"#2983d2", tools:["timestamp","cron","uuid","password"]},
  {id:"convert", accent:"#159679", tools:["json","regex","base64","jwt"]},
  {id:"data", accent:"#147da3", tools:["formats","model","sql","path","diff","text","codec"]},
  {id:"utils", accent:"#b37224", tools:["radix","storage","cidr","dates","lookup","qr"]},
  {id:"security", accent:"#9868dc", tools:["cipher","hmac","rsa","bcrypt","file","certificate"]},
];
