import { createPortal } from "react-dom";

import { usePageChrome } from "@/components/PageChrome";

export default function Page({
  title,
  description,
  extra,
  fill = false,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  extra?: ReactNode;
  fill?: boolean;
  children?: ReactNode;
}) {
  const chrome = usePageChrome();
  const setChrome = chrome?.setChrome;

  useLayoutEffect(() => {
    if (!setChrome) return;
    setChrome({ title, description });
    return () => setChrome(null);
  }, [setChrome, title, description]);

  const framed = Boolean(chrome);
  return (
    <div className={fill ? "flex min-h-0 flex-1 flex-col overflow-hidden px-5 pb-4 pt-4" : "flex min-h-0 flex-1 flex-col overflow-auto px-5 pb-6 pt-4"}>
      <div className={fill ? "flex min-h-0 w-full flex-1 flex-col gap-3" : "flex w-full max-w-[800px] flex-col gap-4"}>
        {!framed && (
          <header className="flex shrink-0 flex-wrap items-start justify-between gap-x-6 gap-y-3">
            <div className="min-w-0 flex-[1_1_280px]">
              <Typography.Title level={4} style={{ margin: 0 }}>{title}</Typography.Title>
              {description && <Typography.Paragraph type="secondary" style={{ margin: "4px 0 0" }}>{description}</Typography.Paragraph>}
            </div>
            {extra && <div className="flex shrink-0 flex-wrap items-center gap-2">{extra}</div>}
          </header>
        )}
        {framed && extra && chrome?.extraHost ? createPortal(<div className="flex shrink-0 flex-wrap items-center gap-2">{extra}</div>, chrome.extraHost) : null}
        {children}
      </div>
    </div>
  );
}
