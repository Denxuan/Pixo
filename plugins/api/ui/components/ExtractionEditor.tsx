import { validPath, validVariable } from "@plugins/api/ui/workflow";
import type { Extraction } from "@plugins/api/ui/types";

export default function ExtractionEditor({ rules, onChange }: { rules: Extraction[]; onChange: (rules: Extraction[]) => void }) {
  const { t } = useTranslation();
  const patch = (index: number, change: Partial<Extraction>) => onChange(rules.map((rule, i) => i === index ? {...rule, ...change} : rule));
  return <div className="flex max-w-3xl flex-col gap-3">
    <Typography.Text type="secondary">{t("zdx.text.api.extractHint")}</Typography.Text>
    {rules.map((rule, i) => <Flex key={i} gap={6} wrap align="center">
      <Input style={{flex: "2 1 150px"}} aria-label={t("zdx.label.api.jsonPath")} placeholder={t("zdx.placeholder.api.jsonPath")} value={rule.path}
        status={validPath.test(rule.path) ? undefined : "error"} onChange={e => patch(i,{path:e.target.value})} />
      <Select aria-label={t("zdx.label.api.scope")} value={rule.scope} style={{width:122}}
        options={["environment","collection"].map(value => ({value,label:t("zdx.label.api."+value)}))}
        onChange={scope => patch(i,{scope})} />
      <Input style={{flex: "1 1 100px"}} aria-label={t("zdx.label.api.variableName")} value={rule.name}
        status={validVariable.test(rule.name) ? undefined : "error"} onChange={e => patch(i,{name:e.target.value})} />
      <Button danger type="text" onClick={() => onChange(rules.filter((_, j) => i !== j))}>{t("zdx.label.api.delete")}</Button>
    </Flex>)}
    <Button type="dashed" disabled={rules.length >= 10} onClick={() => onChange([...rules,{scope:"environment", name:"token", path:"$.data.access_token"}])}>{t("zdx.label.api.addExtraction")}</Button>
  </div>;
}
