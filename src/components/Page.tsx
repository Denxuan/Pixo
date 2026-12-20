import { createPortal } from "react-dom";

import { usePageActive, usePageChrome } from "@/components/PageChrome";

export default function Page({
  title,
  description,
  extra,
  fill = false,
  wide = false,
  padded = true,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  extra?: ReactNode;
  fill?: boolean;
  wide?: boolean;
  padded?: boolean;
  children?: ReactNode;
}) {
  const chrome = usePageChrome();
  const setChrome = chrome?.setChrome;
  const active = usePageActive();

  useLayoutEffect(() => {
    if (!setChrome || !active) return;
    setChrome({ title, description });
  }, [active, setChrome, title, description]);

  const framed = Boolean(chrome);
  return (
    <div className={padded
      ? (fill ? "flex min-h-0 flex-1 flex-col overflow-hidden px-8 pb-5 pt-5" : "flex min-h-0 flex-1 flex-col overflow-auto px-8 pb-6 pt-5")
      : (fill ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "flex min-h-0 flex-1 flex-col overflow-auto")}>
      <div className={fill || wide ? "flex min-h-0 w-full flex-1 flex-col gap-3" : "mx-auto flex w-full max-w-[800px] flex-col gap-4"}>
        {!framed && (
          <header className="flex shrink-0 flex-wrap items-start justify-between gap-x-6 gap-y-3">
            <div className="min-w-0 flex-[1_1_280px]">
              <Typography.Title level={4} style={{ margin: 0 }}>{title}</Typography.Title>
              {description && <Typography.Paragraph type="secondary" style={{ margin: "4px 0 0" }}>{description}</Typography.Paragraph>}
            </div>
            {extra && <div className="flex shrink-0 flex-wrap items-center gap-2">{extra}</div>}
          </header>
        )}
        {framed && description && (
          <Typography.Paragraph type="secondary" className="!mb-0 shrink-0" style={{ margin: 0 }}>{description}</Typography.Paragraph>
        )}
        {framed && active && extra && chrome?.extraHost ? createPortal(<div className="flex shrink-0 flex-wrap items-center gap-2">{extra}</div>, chrome.extraHost) : null}
        {children}
      </div>
    </div>
  );
}
