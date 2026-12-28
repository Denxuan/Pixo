type WorkspaceChoice = {
  id: string;
  label: string;
  icon?: ReactNode;
  count?: number;
  selected: boolean;
  select: () => void;
};

export default function WorkspaceMenu({ label, items, children }: {
  label: string;
  items: WorkspaceChoice[];
  children: ReactNode;
}) {
  return (
    <div className="pixo-workspace">
      {items.length > 0 && <nav aria-label={label} className="pixo-workspace-menu">
        <select aria-label={label} value={items.find(item => item.selected)?.id}
          onChange={event => items.find(item => item.id === event.target.value)?.select()}>
          {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        {items.map(item => (
          <button type="button" key={item.id} title={item.label}
            aria-pressed={item.selected} onClick={item.select}>
            {item.icon}
            <span>{item.label}</span>
            {item.count != null && <small>{item.count}</small>}
          </button>
        ))}
      </nav>}
      <section className="pixo-workspace-content">{children}</section>
    </div>
  );
}
