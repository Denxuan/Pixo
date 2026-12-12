export const TRAY_ICONS = [
  { id: "board", label: "zdx.label.system.trayIconBoard" },
  { id: "clip", label: "zdx.label.system.trayIconClip" },
  { id: "mark", label: "zdx.label.system.trayIconMark" },
  { id: "pages", label: "zdx.label.system.trayIconPages" },
  { id: "pin", label: "zdx.label.system.trayIconPin" },
] as const;

export type TrayIconId = (typeof TRAY_ICONS)[number]["id"];

export function isTrayIcon(value: unknown): value is TrayIconId {
  return typeof value === "string" && TRAY_ICONS.some((icon) => icon.id === value);
}

function Glyph({ children, strokeWidth = 1.7 }: { children: ReactNode; strokeWidth?: number }) {
  return (
    <svg
      width={28}
      height={28}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function TrayMarkGlyph({ id }: { id: TrayIconId }) {
  if (id === "clip") {
    return (
      <Glyph>
        <path d="M7.2 8.2V14.4A4.8 4.8 0 0 0 16.8 14.4V7.2A3.1 3.1 0 0 0 10.6 7.2V14.6A1.5 1.5 0 0 0 13.6 14.6V10.2" />
      </Glyph>
    );
  }
  if (id === "mark") {
    return (
      <Glyph strokeWidth={2}>
        <path d="M8.35 20.2V4.15h5.05a2.35 2.35 0 0 1 2.35 2.35v5.2a2.35 2.35 0 0 1-2.35 2.35H8.35" />
      </Glyph>
    );
  }
  if (id === "pages") {
    return (
      <Glyph>
        <mask id="pixo-tray-pages">
          <rect width="24" height="24" fill="white" stroke="none" />
          <rect x="7.65" y="7.25" width="12.4" height="13.3" rx="2.45" fill="black" stroke="none" />
        </mask>
        <rect x="4.45" y="3.45" width="11.9" height="12.7" rx="2.05" mask="url(#pixo-tray-pages)" />
        <rect x="8.05" y="7.55" width="11.9" height="12.7" rx="2.05" />
      </Glyph>
    );
  }
  if (id === "pin") {
    return (
      <Glyph>
        <circle cx="12" cy="6.9" r="3.05" />
        <path d="M12 10.05v10.1" />
      </Glyph>
    );
  }
  return (
    <Glyph>
      <path d="M8.55 6.35H6.55A1.55 1.55 0 0 0 5 7.9v10.2a1.55 1.55 0 0 0 1.55 1.55h10.9A1.55 1.55 0 0 0 19 18.1V7.9a1.55 1.55 0 0 0-1.55-1.55H15.45" />
      <rect x="8.7" y="3.45" width="6.6" height="4.35" rx="1.3" />
      <rect x="10.15" y="11.15" width="3.7" height="3.7" rx="0.75" fill="currentColor" stroke="none" />
    </Glyph>
  );
}
