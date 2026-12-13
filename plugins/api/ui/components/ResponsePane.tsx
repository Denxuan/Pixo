import type { TFunction } from "i18next";

import JsonEditor from "@plugins/api/ui/components/JsonEditor";
import type { ExchangeResult, Field } from "@plugins/api/ui/types";

export type ResponseView = {
  result: ExchangeResult | null;
  bodyText: string;
  messages: unknown[];
  error: string;
  liveStatus: string;
};

export default function ResponsePane({
  view,
  sending,
  onSaveBody,
}: {
  view: ResponseView;
  sending: boolean;
  onSaveBody: () => void;
}) {
  const { t } = useTranslation();
  const result = view.result;
  const grpc = result?.protocol === "grpc" || view.messages.length > 0;
  const preview = grpc
    ? JSON.stringify(view.messages.length > 0 ? view.messages : result?.preview ?? [], null, 2)
    : view.bodyText || result?.bodyPreview || "";
  const binary = result?.bodyKind === "binary";
  return (
    <div className="flex w-96 shrink-0 flex-col gap-2 overflow-auto">
      <Flex align="center" justify="space-between">
        <Typography.Text strong>{t("zdx.label.api.response")}</Typography.Text>
        {sending && <Spin size="small" />}
      </Flex>
      {view.error && <Alert type="error" showIcon message={view.error} />}
      {result?.truncated && <Alert type="warning" showIcon message={t("zdx.text.api.truncated")} />}
      {!result && !view.error && !sending && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("zdx.text.api.emptyResponse")} />}
      {(result || view.liveStatus) && (
        <div className="flex flex-col gap-1">
          <Typography.Text>{view.liveStatus || statusLine(t, result)}</Typography.Text>
          {result?.finalUrl && <Typography.Text type="secondary" ellipsis>{result.finalUrl}</Typography.Text>}
          {typeof result?.timeMs === "number" && <Typography.Text type="secondary">{t("zdx.text.api.timeMs", { time: result.timeMs })}</Typography.Text>}
          {typeof result?.size === "number" && <Typography.Text type="secondary">{t("zdx.text.api.sizeBytes", { size: result.size })}</Typography.Text>}
        </div>
      )}
      {result?.headers && result.headers.length > 0 && <HeaderList headers={result.headers} />}
      {binary ? (
        <Typography.Text type="secondary">{t("zdx.text.api.binaryBody")}</Typography.Text>
      ) : (
        preview && (grpc || result?.bodyKind === "json" ? <JsonEditor value={preview} label={t("zdx.label.api.response")} readOnly /> : <pre className="m-0 whitespace-pre-wrap break-words">{preview}</pre>)
      )}
      {typeof result?.historyId === "number" && !binary && (
        <Button icon={<UploadOutlined />} onClick={onSaveBody}>{t("zdx.label.api.saveBody")}</Button>
      )}
      {binary && typeof result?.historyId === "number" && (
        <Button icon={<UploadOutlined />} onClick={onSaveBody}>{t("zdx.label.api.saveBody")}</Button>
      )}
    </div>
  );
}

function HeaderList({ headers }: { headers: Field[] }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1">
      <Typography.Text type="secondary">{t("zdx.label.api.responseHeaders")}</Typography.Text>
      {headers.map((header, index) => (
        <Typography.Text key={`${header.name}-${index}`} ellipsis>{`${header.name}: ${header.value}`}</Typography.Text>
      ))}
    </div>
  );
}

function statusLine(t: TFunction, result: ExchangeResult | null): string {
  if (!result) return "";
  if (typeof result.grpcStatus === "number") return t("zdx.text.api.grpcStatus", { status: result.grpcStatus, message: result.grpcMessage ?? "" });
  if (typeof result.status === "number") return t("zdx.text.api.httpStatus", { status: result.status, reason: result.reason ?? "" });
  return "";
}
