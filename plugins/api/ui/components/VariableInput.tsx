import type { InputProps } from "antd";
import { completion } from "@plugins/api/ui/workflow";

export const VariableContext = createContext<string[]>([]);

export default function VariableInput({ value, onValue, ...props }: Omit<InputProps, "value" | "onChange"> & {
  value: string; onValue: (value: string) => void;
}) {
  const names = useContext(VariableContext);
  const [cursor, setCursor] = useState(-1);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement | null>(null);
  const match = cursor >= 0 ? completion(value, cursor, names) : null;
  const options = match?.options.slice(0, 8) ?? [];
  function choose(name: string) {
    if (!match) return;
    const prefix = value.slice(0, match.start) + "{{" + name + "}}";
    onValue(prefix + value.slice(match.end));
    setCursor(-1);
    requestAnimationFrame(() => input.current?.setSelectionRange(prefix.length, prefix.length));
  }
  return (
    <Popover
      placement="bottomLeft"
      open={options.length > 0}
      arrow={false}
      content={<div className="flex min-w-36 flex-col">
        {options.map((name, i) => (
          <Button key={name} size="small" type={i === index ? "primary" : "text"}
            onMouseDown={e => e.preventDefault()} onClick={() => choose(name)}>{name}</Button>
        ))}
      </div>}
    >
      <Input {...props} value={value} onBlur={() => setCursor(-1)}
        onChange={e => {
          input.current = e.target;
          setCursor(e.target.selectionStart ?? -1);
          setIndex(0);
          onValue(e.target.value);
        }}
        onKeyDown={event => {
          if (!options.length || event.nativeEvent.isComposing) return;
          if (event.key === "Enter" || event.key === "Tab") choose(options[index] ?? options[0]);
          else if (event.key === "ArrowDown") setIndex((index + 1) % options.length);
          else if (event.key === "ArrowUp") setIndex((index + options.length - 1) % options.length);
          else { setCursor(-1); return; }
          event.preventDefault();
          event.stopPropagation();
        }}
        onPressEnter={event => { if (!options.length) props.onPressEnter?.(event); }}
      />
    </Popover>
  );
}
