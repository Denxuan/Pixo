import type { MonitorInfo, Rect } from "@/types/screenshot";
import { fitRegion, readRegions, regionKey, type Region } from "@/utils/shotRegions";

export default function RegionPicker({ monitor, rect, onApply, onClose }: {
  monitor: MonitorInfo; rect: Rect; onApply: (region: Rect) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const [regions, setRegions] = useState(() => readRegions(monitor));
  const [name, setName] = useState("");
  const [w, setWidth] = useState(String(Math.round(rect.w)));
  const [h, setHeight] = useState(String(Math.round(rect.h)));
  const [failed, setFailed] = useState(false);
  const next = fitRegion({ ...rect, w: Number(w), h: Number(h) }, monitor);

  function persist(list: Region[]) {
    try {
      localStorage.setItem(regionKey(monitor), JSON.stringify(list));
      setRegions(list);
      setName("");
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }

  return <div data-shot-ui="true" className="absolute inset-0 z-40 flex items-center justify-center bg-black/30"
    onPointerDown={event => { if (event.target === event.currentTarget) onClose(); }}
    onKeyDown={event => { event.stopPropagation(); if (event.key === "Escape") onClose(); }}>
    <div role="dialog" aria-label={t("zdx.label.screenshot.regions")} className="w-88 max-w-full rounded-xl bg-[#222] p-4 text-white shadow-xl">
      <Flex vertical gap={12}>
        <Flex justify="space-between" align="center"><strong>{t("zdx.label.screenshot.regions")}</strong>
          <Button size="small" onClick={onClose}>{t("zdx.label.screenshot.cancel")}</Button>
        </Flex>
        <Flex align="center" gap={8}>
          <Input autoFocus type="number" min={2} max={monitor.width} value={w} onChange={e => setWidth(e.target.value)} aria-label={t("zdx.label.screenshot.width")} />
          <span aria-hidden>×</span>
          <Input type="number" min={2} max={monitor.height} value={h} onChange={e => setHeight(e.target.value)} aria-label={t("zdx.label.screenshot.height")} />
          <Button type="primary" disabled={!next} onClick={() => next && onApply(next)}>{t("zdx.label.screenshot.applyRegion")}</Button>
        </Flex>
        <Flex gap={8}>
          <Input maxLength={32} value={name} placeholder={t("zdx.placeholder.screenshot.region")} aria-label={t("zdx.label.screenshot.regionName")} onChange={e => setName(e.target.value)} />
          <Button disabled={!next || !name.trim() || regions.length >= 20 || regions.some(item => item.name === name.trim())}
            onClick={() => next && persist([{ ...next, name: name.trim() }, ...regions])}>{t("zdx.label.screenshot.saveRegion")}</Button>
        </Flex>
        {failed && <span role="alert">{t("zdx.text.screenshot.error.storage")}</span>}
        <div className="max-h-44 overflow-auto">
          {regions.map(item => <div key={item.name} className="flex items-center gap-2 py-1">
            <Button className="min-w-0 flex-1" onClick={() => { const area = fitRegion(item, monitor); if (area) onApply(area); }}>
              <span className="truncate">{item.name}</span>{t("zdx.text.screenshot.size",{ width:item.w,height:item.h })}
            </Button>
            <Button danger icon={<DeleteOutlined />} aria-label={t("zdx.label.screenshot.removeRegion",{name:item.name})} onClick={() => persist(regions.filter(row => row !== item))} />
          </div>)}
        </div>
      </Flex>
    </div>
  </div>;
}
