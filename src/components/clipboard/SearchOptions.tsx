export default function SearchOptions({ query, change }: { query: string; change: (text: string) => void }) {
  const { t } = useTranslation();
  const options = [
    { key: "date:today", label: t("zdx.label.clipboard.today") },
    { key: "is:pinned", label: t("zdx.label.clipboard.filter.pinned") },
    { key: "type:url", label: t("zdx.label.clipboard.urls") },
    { key: "app:", label: t("zdx.label.clipboard.sourceSearch") },
    { key: "ext:", label: t("zdx.label.clipboard.extensionSearch") },
  ];
  const words = query.trim().split(/\s+/).filter(Boolean);
  return <Dropdown trigger={["click"]} menu={{
    items: options,
    selectedKeys: words,
    onClick: ({key}) => {
      const next = words.includes(key) ? words.filter(word => word !== key) : [...words, key];
      change(next.join(" "));
      requestAnimationFrame(() => {
        const field = document.querySelector<HTMLInputElement>("[data-clip-query]");
        field?.focus();
        field?.setSelectionRange(field.value.length, field.value.length);
      });
    },
  }}>
    <button type="button" title={t("zdx.text.clipboard.searchHelp")} aria-label={t("zdx.label.clipboard.searchOptions")}
      className="inline-flex cursor-pointer border-0 bg-transparent p-1 text-inherit opacity-70 hover:opacity-100"><InfoCircleOutlined /></button>
  </Dropdown>;
}
