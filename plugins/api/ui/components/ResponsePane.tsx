import type { ReactNode } from "react";
import { ClearOutlined, CopyOutlined, DownloadOutlined, GlobalOutlined, SearchOutlined } from "@ant-design/icons";

import JsonEditor from "@plugins/api/ui/components/JsonEditor";
import { methodColor } from "@plugins/api/ui/method";
import { normalizeDocument } from "@plugins/api/ui/model";
import {
  charsetOf,
  charsetOptions,
  countMatches,
  decodeBody,
  formatSize,
  headerValue,
  prettyBody,
  requestBodyText,
  responseCookies,
  responseKind,
  type ResponseCookie,
  type ResponseFormat,
} from "@plugins/api/ui/response";
import type { Document, ExchangeResult, Field, ResponseExample } from "@plugins/api/ui/types";

export type ResponseView = {
  result: ExchangeResult | null;
  bodyText: string;
  bodyBytes?: Uint8Array;
  messages: unknown[];
  error: string;
  liveStatus: string;
  sent?: Document | null;
};

type ResponseTab = "live" | "headers" | "cookie" | "example" | "request" | "console";
type BodyMode = "pretty" | "raw" | "preview" | "visual";

const FORMATS: ResponseFormat[] = ["json", "html", "xml", "text"];

export default function ResponsePane({
  view,
  sending,
  document,
  onSaveBody,
  onSaveExample,
  onClearExample,
}: {
  view: ResponseView;
  sending: boolean;
  document: Document | null;
  onSaveBody: () => void;
  onSaveExample?: () => void;
  onClearExample?: () => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const [tab, setTab] = useState<ResponseTab>("live");
  const [mode, setMode] = useState<BodyMode>("pretty");
  const [format, setFormat] = useState<ResponseFormat | "">("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const [assertionsOpen, setAssertionsOpen] = useState(false);
  const result = view.result;
  const grpc = document?.protocol === "grpc" || result?.protocol === "grpc";
  const stream = document?.protocol === "sse" || document?.protocol === "websocket" || document?.protocol === "socketio" || result?.protocol === "sse" || result?.protocol === "websocket" || result?.protocol === "socketio";
  const contentTypeForCharset = result?.contentType || headerValue(result?.headers, "content-type");
  const detectedCharset = charsetOf(contentTypeForCharset);
  const [charset, setCharset] = useState(detectedCharset);
  const responseToken = `${result?.historyId ?? ""}:${sending ? "1" : "0"}:${contentTypeForCharset}`;
  const seenToken = useRef(responseToken);
  if (seenToken.current !== responseToken) {
    seenToken.current = responseToken;
    setCharset(detectedCharset);
  }
  const textBody = view.bodyBytes && view.bodyBytes.length > 0
    ? decodeBody(view.bodyBytes, charset)
    : view.bodyText || result?.bodyPreview || "";
  const raw = grpc
    ? JSON.stringify(view.messages.length > 0 ? view.messages : result?.preview ?? [], null, 2)
    : textBody;
  const headers = result?.headers ?? [];
  const contentType = result?.contentType || headerValue(headers, "content-type");
  const detected = grpc ? "json" : responseKind(contentType, result?.bodyKind, raw);
  const kind = format || detected;
  const pretty = prettyBody(raw, kind);
  const shown = mode === "raw" ? raw : pretty;
  const cookies = responseCookies(headers);
  const example = document?.protocol === "http" ? document.http?.example ?? null : null;
  const sent = useMemo(() => {
    const embedded = result?.request ? normalizeDocument(result.request, { timeoutSeconds: 30, followRedirects: true }) : null;
    return embedded ?? view.sent ?? document;
  }, [document, result?.request, view.sent]);
  const hasResult = Boolean(result || view.liveStatus || view.error || sending || raw);
  const status = typeof result?.status === "number" ? result.status : typeof result?.grpcStatus === "number" ? result.grpcStatus : null;
  const keptOnDisk = !raw && (result?.bodyKind === "json" || result?.bodyKind === "text") && typeof result?.historyId === "number";

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const tabs: { key: ResponseTab; label: string; dot?: string }[] = [
    { key: "live", label: t("zdx.label.api.liveResponse") },
    { key: "headers", label: `${t("zdx.label.api.responseHeaders")} (${headers.length})` },
    { key: "cookie", label: cookies.length > 0 ? `${t("zdx.label.api.cookies")} (${cookies.length})` : t("zdx.label.api.cookies") },
    { key: "example", label: t("zdx.label.api.example") },
    { key: "request", label: t("zdx.label.api.actualRequest"), dot: result ? token.colorSuccess : undefined },
    { key: "console", label: t("zdx.label.api.console"), dot: view.error ? token.colorError : undefined },
  ];

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col px-2">
        <div role="tablist" className="flex shrink-0 items-center gap-3 overflow-x-auto pt-1">
          {tabs.map((item) => {
            const selected = tab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={selected}
                className="cursor-pointer whitespace-nowrap bg-transparent px-1 pb-1"
                style={{
                  border: "none",
                  borderBottom: `2px solid ${selected ? token.colorPrimary : "transparent"}`,
                  color: selected ? token.colorPrimary : token.colorText,
                }}
                onClick={() => setTab(item.key)}
              >
                {item.label}
                {item.dot && <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full" style={{ background: item.dot }} />}
              </button>
            );
          })}
          <span className="min-w-2 flex-1" />
          <StatusCluster
            protocol={result?.protocol}
            status={status}
            reason={result?.reason || result?.grpcMessage || ""}
            timeMs={result?.timeMs}
            size={result?.size}
            messages={result?.messages}
            finalUrl={result?.finalUrl}
            historyId={result?.historyId}
            sending={sending}
            liveStatus={view.liveStatus}
            onSaveBody={onSaveBody}
          />
        </div>
        <div className="flex min-h-0 flex-1 flex-col" style={{ borderTop: `1px solid ${token.colorBorderSecondary}` }}>
          {view.error && tab !== "console" && <Alert className="mt-2 shrink-0" type="error" showIcon message={view.error} />}
          {result?.truncated && <Alert className="mt-2 shrink-0" type="warning" showIcon message={t("zdx.text.api.truncated")} />}
          {tab === "live" && stream && <StreamConsole messages={view.messages} sending={sending} />}
          {tab === "live" && !stream && (
            <LiveBody
              raw={raw}
              shown={shown}
              kind={kind}
              mode={mode}
              query={query}
              searchOpen={searchOpen}
              copied={copied}
              charset={charset}
              charsetChoices={charsetOptions(charset)}
              onCharset={setCharset}
              binary={kind === "binary"}
              charsetDisabled={kind === "binary" || grpc}
              keptOnDisk={keptOnDisk}
              hasResult={hasResult}
              canSaveExample={Boolean(onSaveExample && raw)}
              onMode={setMode}
              onFormat={(next) => setFormat(next)}
              onSearchOpen={setSearchOpen}
              onQuery={setQuery}
              onCopy={() => {
                void navigator.clipboard.writeText(shown).then(() => setCopied(true)).catch(() => undefined);
              }}
              onSaveExample={onSaveExample}
            />
          )}
          {tab === "headers" && <HeaderList headers={headers} />}
          {tab === "cookie" && <CookieList cookies={cookies} />}
          {tab === "example" && <ExampleView example={example} onClear={onClearExample} />}
          {tab === "request" && <ActualRequest document={sent} finalUrl={result?.finalUrl} />}
          {tab === "console" && <ConsoleView view={view} redirects={result?.redirects} />}
        </div>
      </div>
      <Assertions open={assertionsOpen} onToggle={() => setAssertionsOpen((open) => !open)} />
    </div>
  );
}

function StreamConsole({ messages, sending }: { messages: unknown[]; sending: boolean }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const frames = messages.flatMap((item) => {
    const frame = asFrame(item);
    return frame ? [frame] : [];
  });
  const [cleared, setCleared] = useState(0);
  const [needle, setNeedle] = useState("");
  const [filter, setFilter] = useState("all");
  const previousCount = useRef(frames.length);
  if (frames.length < previousCount.current && cleared !== 0) {
    previousCount.current = frames.length;
    setCleared(0);
  } else {
    previousCount.current = frames.length;
  }
  const cutoff = cleared > frames.length ? 0 : cleared;
  const query = needle.trim().toLowerCase();
  const visible = frames.slice(cutoff).filter((frame) => {
    if (filter === "in" && frame.direction !== "in") return false;
    if (filter === "out" && frame.direction !== "out") return false;
    if (!query) return true;
    const text = frame.binary ? String(frame.size) : `${frame.event} ${frame.data}`;
    return text.toLowerCase().includes(query);
  });
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 py-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Input
          allowClear
          aria-label={t("zdx.placeholder.api.searchMessages")}
          placeholder={t("zdx.placeholder.api.searchMessages")}
          prefix={<SearchOutlined />}
          value={needle}
          onChange={(event) => setNeedle(event.target.value)}
          style={{ width: 220 }}
        />
        <Select
          aria-label={t("zdx.label.api.allMessages")}
          value={filter}
          style={{ width: 140 }}
          options={[
            { value: "all", label: t("zdx.label.api.allMessages") },
            { value: "in", label: t("zdx.label.api.incoming") },
            { value: "out", label: t("zdx.label.api.outgoing") },
          ]}
          onChange={setFilter}
        />
        <Button icon={<ClearOutlined />} onClick={() => setCleared(frames.length)}>
          {t("zdx.label.api.clearMessages")}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {visible.length === 0 ? (
          <Typography.Text type="secondary">{sending ? t("zdx.text.api.streamWaiting") : t("zdx.text.api.emptyResponse")}</Typography.Text>
        ) : (
          visible.map((frame, index) => (
            <div key={`${cutoff}-${index}`} className="flex gap-2 py-1" style={{ borderBottom: `1px solid ${token.colorBorderSecondary}` }}>
              <span className="w-12 shrink-0" style={{ color: frame.direction === "out" ? "#faad14" : "#1677ff" }}>
                {frame.direction === "out" ? t("zdx.label.api.outgoing") : t("zdx.label.api.incoming")}
              </span>
              {frame.event && frame.event !== "message" ? <span className="shrink-0">{frame.event}</span> : null}
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                {frame.binary ? t("zdx.text.api.binaryFrame", { size: frame.size }) : frame.data}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function asFrame(value: unknown): { direction: "in" | "out"; event: string; data: string; id: string; binary: boolean; size: number } | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.data !== "string" && record.binary !== true) return null;
  return {
    direction: record.direction === "out" ? "out" : "in",
    event: typeof record.event === "string" ? record.event : "",
    data: typeof record.data === "string" ? record.data : "",
    id: typeof record.id === "string" ? record.id : "",
    binary: record.binary === true,
    size: typeof record.size === "number" ? record.size : 0,
  };
}

function StatusCluster({
  protocol,
  status,
  reason,
  timeMs,
  size,
  messages,
  finalUrl,
  historyId,
  sending,
  liveStatus,
  onSaveBody,
}: {
  protocol?: string;
  status: number | null;
  reason: string;
  timeMs?: number;
  size?: number;
  messages?: number;
  finalUrl?: string;
  historyId?: number;
  sending: boolean;
  liveStatus: string;
  onSaveBody: () => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const sized = typeof size === "number" ? formatSize(size) : null;
  return (
    <Flex align="center" gap={8} className="shrink-0">
      {status != null && <Tag color={statusTone(status, protocol)} title={reason || undefined}>{status}</Tag>}
      {status == null && liveStatus && <Typography.Text type="secondary">{liveStatus}</Typography.Text>}
      {typeof timeMs === "number" && (
        <>
          <Typography.Text type="secondary">·</Typography.Text>
          <Typography.Text type="secondary">{t("zdx.text.api.timeCompact", { time: timeMs })}</Typography.Text>
        </>
      )}
      {sized && (
        <>
          <Typography.Text type="secondary">·</Typography.Text>
          <Typography.Text type="secondary">{t("zdx.text.api.sizeCompact", sized)}</Typography.Text>
        </>
      )}
      {sized == null && typeof messages === "number" && (
        <>
          <Typography.Text type="secondary">·</Typography.Text>
          <Typography.Text type="secondary">{t("zdx.text.api.messageCount", { count: messages })}</Typography.Text>
        </>
      )}
      {finalUrl && (
        <Tooltip title={finalUrl}>
          <Button size="small" type="text" aria-label={t("zdx.label.api.finalUrl")} icon={<GlobalOutlined />} />
        </Tooltip>
      )}
      {typeof historyId === "number" && (
        <Tooltip title={t("zdx.label.api.saveBody")}>
          <Button size="small" type="text" aria-label={t("zdx.label.api.saveBody")} icon={<DownloadOutlined />} style={{ color: token.colorSuccess }} onClick={onSaveBody} />
        </Tooltip>
      )}
      {sending && <Spin size="small" />}
    </Flex>
  );
}

function LiveBody({
  raw,
  shown,
  kind,
  mode,
  query,
  searchOpen,
  copied,
  charset,
  charsetChoices,
  onCharset,
  binary,
  charsetDisabled,
  keptOnDisk,
  hasResult,
  canSaveExample,
  onMode,
  onFormat,
  onSearchOpen,
  onQuery,
  onCopy,
  onSaveExample,
}: {
  raw: string;
  shown: string;
  kind: ResponseFormat;
  mode: BodyMode;
  query: string;
  searchOpen: boolean;
  copied: boolean;
  charset: string;
  charsetChoices: string[];
  onCharset: (charset: string) => void;
  binary: boolean;
  charsetDisabled: boolean;
  keptOnDisk: boolean;
  hasResult: boolean;
  canSaveExample: boolean;
  onMode: (mode: BodyMode) => void;
  onFormat: (format: ResponseFormat) => void;
  onSearchOpen: (open: boolean) => void;
  onQuery: (query: string) => void;
  onCopy: () => void;
  onSaveExample?: () => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const matches = countMatches(shown, query);
  const searching = searchOpen && query.trim().length > 0 && shown.length <= 120000;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 py-2">
      <Flex align="center" gap={8} wrap className="shrink-0">
        <Segmented
          size="small"
          value={mode}
          options={[
            { value: "pretty", label: t("zdx.label.api.pretty") },
            { value: "raw", label: t("zdx.label.api.raw") },
            { value: "preview", label: t("zdx.label.api.preview") },
            { value: "visual", label: t("zdx.label.api.visual") },
          ]}
          onChange={(value) => {
            if (value === "pretty" || value === "raw" || value === "preview" || value === "visual") onMode(value);
          }}
        />
        <Select
          size="small"
          aria-label={t("zdx.label.api.bodyFormat")}
          value={kind === "binary" ? "text" : kind}
          disabled={binary}
          style={{ width: 96 }}
          options={FORMATS.map((item) => ({ value: item, label: t(`zdx.label.api.format.${item}`) }))}
          onChange={onFormat}
        />
        <Select
          size="small"
          aria-label={t("zdx.label.api.charset")}
          value={charset}
          disabled={charsetDisabled}
          style={{ width: 136 }}
          options={charsetChoices.map((item) => ({ value: item, label: item }))}
          onChange={onCharset}
        />
        <Tooltip title={copied ? t("zdx.text.api.copied") : t("zdx.label.api.copyResponse")}>
          <Button size="small" type="text" aria-label={t("zdx.label.api.copyResponse")} icon={<CopyOutlined />} disabled={!shown} onClick={onCopy} />
        </Tooltip>
        <Tooltip title={t("zdx.label.api.find")}>
          <Button size="small" type={searchOpen ? "primary" : "text"} aria-label={t("zdx.label.api.find")} icon={<SearchOutlined />} onClick={() => onSearchOpen(!searchOpen)} />
        </Tooltip>
        {searchOpen && (
          <Input
            size="small"
            allowClear
            aria-label={t("zdx.label.api.find")}
            value={query}
            style={{ width: 160 }}
            onChange={(event) => onQuery(event.target.value)}
          />
        )}
        {searchOpen && query.trim() && <Typography.Text type="secondary">{t("zdx.text.api.matchCount", { count: matches })}</Typography.Text>}
        <span className="flex-1" />
        {canSaveExample && (
          <Button size="small" type="text" style={{ color: token.colorWarning }} onClick={onSaveExample}>
            {t("zdx.label.api.saveAsExample")}
          </Button>
        )}
      </Flex>
      <div className="relative min-h-0 flex-1">
        <div className="overflow-hidden" style={{ position: "absolute", inset: 0 }}>
        <BodyView
          raw={raw}
          shown={shown}
          kind={kind}
          mode={mode}
          query={query}
          searching={searching}
          binary={binary}
          keptOnDisk={keptOnDisk}
          hasResult={hasResult}
        />
        </div>
      </div>
    </div>
  );
}

function BodyView({
  raw,
  shown,
  kind,
  mode,
  query,
  searching,
  binary,
  keptOnDisk,
  hasResult,
}: {
  raw: string;
  shown: string;
  kind: ResponseFormat;
  mode: BodyMode;
  query: string;
  searching: boolean;
  binary: boolean;
  keptOnDisk: boolean;
  hasResult: boolean;
}) {
  const { t } = useTranslation();
  if (binary) return <Typography.Text type="secondary">{t("zdx.text.api.binaryBody")}</Typography.Text>;
  if (!raw) {
    if (keptOnDisk) return <div className="flex h-full items-center justify-center"><Typography.Text type="secondary">{t("zdx.text.api.historyBodyKept")}</Typography.Text></div>;
    if (!hasResult) return <div className="flex h-full items-center justify-center"><Typography.Text type="secondary">{t("zdx.text.api.emptyResponse")}</Typography.Text></div>;
    return null;
  }
  if (mode === "preview" && kind === "html") {
    return <iframe className="h-full w-full" title={t("zdx.label.api.preview")} sandbox="" srcDoc={raw} />;
  }
  if (mode === "visual") {
    if (kind !== "json") return <Typography.Text type="secondary">{t("zdx.text.api.visualJson")}</Typography.Text>;
    if (raw.length > 200000) return <Typography.Text type="secondary">{t("zdx.text.api.visualLarge")}</Typography.Text>;
    try {
      return <JsonTree value={JSON.parse(raw)} />;
    } catch {
      return <Typography.Text type="secondary">{t("zdx.text.api.visualJson")}</Typography.Text>;
    }
  }
  if (searching) return <SourceView text={shown} query={query.trim()} />;
  return <JsonEditor value={shown} label={t("zdx.label.api.response")} language={kind === "json" && mode === "pretty" ? "json" : "text"} height="100%" minHeight="0" readOnly />;
}

function SourceView({ text, query }: { text: string; query: string }) {
  const { token } = antdTheme.useToken();
  const needle = query.toLowerCase();
  return (
    <div className="h-full overflow-auto" style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12 }}>
      {text.split("\n").map((line, index) => (
        <div className="flex" key={index}>
          <span className="w-10 shrink-0 pr-3 text-right" style={{ color: token.colorTextQuaternary }}>{index + 1}</span>
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{markLine(line, needle, token.colorWarningBg)}</span>
        </div>
      ))}
    </div>
  );
}

function markLine(line: string, needle: string, background: string) {
  if (!needle) return line || " ";
  const lower = line.toLowerCase();
  const nodes: ReactNode[] = [];
  let index = 0;
  let key = 0;
  while (index < line.length && key < 40) {
    const at = lower.indexOf(needle, index);
    if (at < 0) break;
    nodes.push(line.slice(index, at));
    nodes.push(<mark key={key} style={{ background }}>{line.slice(at, at + needle.length)}</mark>);
    key += 1;
    index = at + needle.length;
  }
  nodes.push(line.slice(index) || (nodes.length === 0 ? " " : ""));
  return nodes;
}

function JsonTree({ value }: { value: unknown }) {
  return (
    <div className="h-full overflow-auto p-2" style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12 }}>
      <JsonNode value={value} depth={0} />
    </div>
  );
}

function JsonNode({ value, name, depth }: { value: unknown; name?: string; depth: number }) {
  const { token } = antdTheme.useToken();
  if (Array.isArray(value)) {
    const visible = value.slice(0, 100);
    return (
      <details open={depth === 0}>
        <summary>{name ? `${name} ` : ""}[{value.length}]</summary>
        <div className="pl-4">
          {visible.map((item, index) => <JsonNode key={index} name={String(index)} value={item} depth={depth + 1} />)}
        </div>
      </details>
    );
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    return (
      <details open={depth === 0}>
        <summary>{name ? `${name} ` : ""}{`{${entries.length}}`}</summary>
        <div className="pl-4">
          {entries.map(([key, item]) => <JsonNode key={key} name={key} value={item} depth={depth + 1} />)}
        </div>
      </details>
    );
  }
  const literal = value === null ? "null" : typeof value === "string" ? JSON.stringify(value) : String(value);
  return (
    <div>
      {name && <span style={{ color: token.colorPrimary }}>{name}</span>}
      {name && ": "}
      <span style={{ color: typeof value === "string" ? token.colorSuccess : token.colorWarning }}>{literal}</span>
    </div>
  );
}

function HeaderList({ headers }: { headers: Field[] }) {
  const { t } = useTranslation();
  if (headers.length === 0) return <Empty className="mt-8" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.api.noHeaders")} />;
  const rows = headers.map((header, index) => ({ ...header, key: index }));
  return (
    <div className="min-h-0 flex-1 overflow-auto py-2">
      <Table
        size="small"
        bordered
        pagination={false}
        dataSource={rows}
        rowKey="key"
        columns={[
          { title: t("zdx.label.api.name"), dataIndex: "name", width: 220, ellipsis: true },
          { title: t("zdx.label.api.value"), dataIndex: "value", render: (value: string) => <span className="break-all">{value}</span> },
        ]}
      />
    </div>
  );
}

function CookieList({ cookies }: { cookies: ResponseCookie[] }) {
  const { t } = useTranslation();
  if (cookies.length === 0) return <Empty className="mt-8" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.api.noCookies")} />;
  return (
    <div className="min-h-0 flex-1 overflow-auto py-2">
      <Table
        size="small"
        bordered
        pagination={false}
        dataSource={cookies.map((cookie, index) => ({
          ...cookie,
          key: index,
          flags: [cookie.httpOnly ? "HttpOnly" : "", cookie.secure ? "Secure" : ""].filter(Boolean).join(" "),
        }))}
        rowKey="key"
        scroll={{ x: 880 }}
        columns={[
          { title: t("zdx.label.api.name"), dataIndex: "name", width: 140, ellipsis: true },
          { title: t("zdx.label.api.value"), dataIndex: "value", width: 180, render: (value: string) => <span className="break-all">{value}</span> },
          { title: t("zdx.label.api.domain"), dataIndex: "domain", width: 140, ellipsis: true },
          { title: t("zdx.label.api.cookiePath"), dataIndex: "path", width: 100, ellipsis: true },
          { title: t("zdx.label.api.expires"), dataIndex: "expires", width: 180, ellipsis: true },
          { title: t("zdx.label.api.sameSite"), dataIndex: "sameSite", width: 100 },
          { title: t("zdx.label.api.cookieFlags"), dataIndex: "flags", width: 120 },
        ]}
      />
    </div>
  );
}

function ExampleView({ example, onClear }: { example: ResponseExample | null; onClear?: () => void }) {
  const { t } = useTranslation();
  if (!example) return <Empty className="mt-8" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.api.noExample")} />;
  const kind = responseKind(example.contentType, undefined, example.body);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 py-2">
      <Flex align="center" gap={8} className="shrink-0">
        {example.status > 0 && <Tag color={statusColor(example.status)}>{example.status}</Tag>}
        {example.contentType && <Typography.Text type="secondary">{example.contentType}</Typography.Text>}
        <span className="flex-1" />
        {onClear && (
          <Tooltip title={t("zdx.label.api.clearExample")}>
            <Button size="small" aria-label={t("zdx.label.api.clearExample")} icon={<ClearOutlined />} onClick={onClear} />
          </Tooltip>
        )}
      </Flex>
      <div className="relative min-h-0 flex-1">
        <div className="overflow-hidden" style={{ position: "absolute", inset: 0 }}>
          <JsonEditor value={prettyBody(example.body, kind)} label={t("zdx.label.api.example")} language={kind === "json" ? "json" : "text"} height="100%" minHeight="0" readOnly />
        </div>
      </div>
    </div>
  );
}

function ActualRequest({ document, finalUrl }: { document: Document | null; finalUrl?: string }) {
  const { t } = useTranslation();
  if (!document) return <Empty className="mt-8" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.api.noActualRequest")} />;
  if (document.protocol === "grpc" && document.grpc) {
    const grpc = document.grpc;
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto py-2">
        <Typography.Text strong>{grpc.service}.{grpc.method}</Typography.Text>
        <Typography.Text type="secondary">{grpc.address}</Typography.Text>
        <FieldTable title={t("zdx.label.api.metadata")} rows={grpc.metadata} />
        <Typography.Text type="secondary">{t("zdx.label.api.body")}</Typography.Text>
        <JsonEditor value={grpc.json} label={t("zdx.label.api.json")} height="220px" readOnly />
      </div>
    );
  }
  const http = document.http;
  if (!http) return <Empty className="mt-8" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.api.noActualRequest")} />;
  const body = requestBodyText(http.body);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto py-2">
      <Flex align="center" gap={8}>
        <span className="shrink-0" style={{ color: methodColor(document.protocol === "sse" ? "SSE" : document.protocol === "websocket" ? "WS" : document.protocol === "socketio" ? "IO" : http.method.toUpperCase()) }}>
          {document.protocol === "sse" ? "SSE" : document.protocol === "websocket" ? "WS" : document.protocol === "socketio" ? "IO" : http.method.toUpperCase()}
        </span>
        <Typography.Text className="min-w-0 flex-1" ellipsis>{http.url}</Typography.Text>
      </Flex>
      {finalUrl && finalUrl !== http.url && <Typography.Text type="secondary">{finalUrl}</Typography.Text>}
      <FieldTable title={t("zdx.label.api.query")} rows={http.query.filter((field) => field.enabled && field.name)} />
      <FieldTable title={t("zdx.label.api.headers")} rows={http.headers.filter((field) => field.enabled && field.name)} />
      {body && (
        <>
          <Typography.Text type="secondary">{t("zdx.label.api.body")}</Typography.Text>
          <pre className="m-0 whitespace-pre-wrap break-all">{body}</pre>
        </>
      )}
    </div>
  );
}

function FieldTable({ title, rows }: { title: string; rows: Field[] }) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      <Typography.Text type="secondary">{title}</Typography.Text>
      <Table
        size="small"
        bordered
        pagination={false}
        dataSource={rows.map((row, index) => ({ ...row, key: index }))}
        rowKey="key"
        columns={[
          { title: t("zdx.label.api.name"), dataIndex: "name", width: 180, ellipsis: true },
          { title: t("zdx.label.api.value"), dataIndex: "value", render: (value: string) => <span className="break-all">{value}</span> },
        ]}
      />
    </div>
  );
}

function ConsoleView({ view, redirects }: { view: ResponseView; redirects?: number }) {
  const { t } = useTranslation();
  const lines = [
    view.error,
    view.liveStatus,
    view.result?.truncated ? t("zdx.text.api.truncated") : "",
    typeof redirects === "number" && redirects > 0 ? t("zdx.text.api.redirects", { count: redirects }) : "",
    view.result?.grpcMessage ?? "",
  ].filter(Boolean);
  if (lines.length === 0) return <Empty className="mt-8" image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.api.noConsole")} />;
  return (
    <div className="flex flex-col gap-2 overflow-auto py-2">
      {view.error && <Alert type="error" showIcon message={view.error} />}
      {view.result?.truncated && <Alert type="warning" showIcon message={t("zdx.text.api.truncated")} />}
      {lines.filter((line) => line !== view.error && line !== t("zdx.text.api.truncated")).map((line, index) => (
        <Typography.Text key={index}>{line}</Typography.Text>
      ))}
    </div>
  );
}

function Assertions({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  if (open) {
    return (
      <div className="flex w-64 shrink-0 flex-col gap-2 p-3" style={{ borderInlineStart: `1px solid ${token.colorBorderSecondary}` }}>
        <Flex align="center" justify="space-between">
          <Typography.Text strong>{t("zdx.label.api.assertions")}</Typography.Text>
          <Button size="small" type="text" aria-label={t("zdx.label.api.assertions")} onClick={onToggle}>{"»"}</Button>
        </Flex>
        <Typography.Text type="secondary">{t("zdx.text.api.noAssertions")}</Typography.Text>
      </div>
    );
  }
  return (
    <button
      type="button"
      aria-expanded={false}
      aria-label={t("zdx.label.api.assertions")}
      className="flex shrink-0 cursor-pointer items-center justify-center bg-transparent px-1"
      style={{ border: "none", borderInlineStart: `1px solid ${token.colorBorderSecondary}`, writingMode: "vertical-rl" }}
      onClick={onToggle}
    >
      {`« ${t("zdx.label.api.assertions")}`}
    </button>
  );
}

function statusTone(status: number, protocol?: string) {
  if (protocol === "grpc") return status === 0 ? "success" : "error";
  if ((protocol === "websocket" || protocol === "socketio") && status === 101) return "success";
  return statusColor(status);
}

function statusColor(status: number) {
  if (status >= 200 && status < 300) return "success";
  if (status >= 300 && status < 400) return "processing";
  if (status >= 400 && status < 500) return "warning";
  if (status >= 500) return "error";
  return "default";
}
