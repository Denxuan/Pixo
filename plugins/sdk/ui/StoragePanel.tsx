import ToolBadge from "@plugins/sdk/ui/ToolBadge";
import { tools, type Workspace } from "@plugins/sdk/ui/model";
import { amount, protectedRow, type DiskRow, type Step } from "@plugins/sdk/ui/workflows";
export default function StoragePanel({
  rows,
  scan,
  scanning,
  busy,
  project,
  review,
}: {
  rows?: DiskRow[];
  scan: () => void;
  scanning: boolean;
  busy: boolean;
  project?: Workspace;
  review: (steps: Step[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const { token } = antdTheme.useToken();

  const [selection, select] = useState<DiskRow[]>([]);
  const label = (k: string) => t("zdx.label.sdk." + k);
  const total = (items: DiskRow[]) =>
    amount(
      items.reduce((a, b) => a + (b.bytes ?? 0), 0),
      i18n.language,
    );
  const chosen = selection.filter((r) => rows?.includes(r) && !protectedRow(r, project));
  return (
    <>
      <Flex align="center" wrap gap={12}>
        <Button
          disabled={busy}
          loading={scanning}
          onClick={() => {
            select([]);
            scan();
          }}
        >
          {label("scan")}
        </Button>
        {rows && (
          <>
            <strong>{t("zdx.text.sdk.used", { size: total(rows) })}</strong>
            <Button
              danger
              className="ml-auto"
              disabled={scanning || busy || !chosen.length}
              onClick={() =>
                review(
                  chosen.map((r) => ({
                    action: "uninstall",
                    tool: r.tool,
                    version: r.version,
                    path: r.path,
                    cleanup: true,
                  })),
                )
              }
            >
              {t("zdx.label.sdk.clean", { size: total(chosen) })}
            </Button>
          </>
        )}
      </Flex>
      {!rows?.length && (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={t(rows ? "zdx.text.sdk.empty" : "zdx.text.sdk.scanHint")}
        />
      )}
      {rows?.map((row) => (
        <div
          key={row.tool + row.version}
          className="flex flex-wrap items-center gap-3 rounded-xl p-3"
          style={{ background: token.colorFillQuaternary }}
        >
          <Checkbox
            aria-label={tools[row.tool] + " " + row.version}
            disabled={scanning || busy || protectedRow(row, project)}
            checked={chosen.includes(row)}
            onChange={(e) => select(e.target.checked ? [...selection, row] : selection.filter((i) => i !== row))}
          />
          <ToolBadge tool={row.tool} />
          <div className="min-w-0 flex-1">
            <strong>
              {tools[row.tool]} · {row.version}
            </strong>
            <div className="truncate text-xs" style={{ color: token.colorTextSecondary }} title={row.path}>
              {row.path}
            </div>
          </div>
          {protectedRow(row, project) && (
            <Tag>{label(row.current ? "default" : !row.managed ? "external" : "protected")}</Tag>
          )}
          <strong>{row.bytes === null ? "—" : amount(row.bytes, i18n.language)}</strong>
        </div>
      ))}
    </>
  );
}
