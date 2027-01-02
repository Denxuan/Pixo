import type { ReactNode } from "react";

type Choice<K extends string> = { key: K; label: ReactNode };

export default function SectionBar<K extends string>({items, active, onChange}: {
  items: Choice<K>[]; active: K; onChange: (key: K) => void;
}) {
  const {token} = antdTheme.useToken();
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 rounded-lg p-1" style={{background:token.colorFillQuaternary}}>
      {items.map(item => {
        const selected = active === item.key;
        return <Button key={item.key} type="text" size="small" aria-pressed={selected}
          style={{
            paddingInline: 7, fontSize: 12, height: 26,
            color:selected ? token.colorPrimaryText : token.colorTextSecondary,
            fontWeight:selected ? 600 : 500,
            background:selected ? token.colorBgElevated : undefined,
            boxShadow:selected ? "0 1px 3px #0002" : undefined,
          }}
          onClick={()=>onChange(item.key)}>{item.label}</Button>;
      })}
    </div>
  );
}

export function RequestSections({items}: {items:(Choice<string> & {children:ReactNode})[]}) {
  const [key,setKey] = useState(items[0]?.key);
  const active = items.find(item=>item.key===key) ?? items[0];
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <SectionBar items={items} active={active.key} onChange={setKey}/>
      <div key={active.key} className="min-h-0 flex-1 overflow-auto">{active.children}</div>
    </div>
  );
}
