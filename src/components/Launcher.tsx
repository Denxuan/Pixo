import type { InputRef } from "antd";
import type { ReactNode } from "react";

import { listen } from "@tauri-apps/api/event";

import { clipboardCopy, clipboardGetSettings, clipboardList, clipboardSetPaused, clipboardShowPanel, clipboardStatus } from "@/api/clipboard";
import { screenshotLibrary, screenshotLibraryCopy, screenshotLibraryPin, screenshotPinClipboard, screenshotStart, screenshotStartMode } from "@/api/screenshot";
import { arrangeLauncherHits, matchCommands, rankLauncherObjects, type CommandId } from "@/commands/registry";
import Kbd from "@/components/Kbd";
import type { PixoPlugin } from "@/plugins/types";
import type { ClipSummary } from "@/types/clipboard";
import { isDesktop } from "@/utils/desktop";
import { clipboardUse, imageCanPin, launcherDetailKey, type LauncherUse } from "@/utils/launcherAction";
import { formatShortcut, isApplePlatform } from "@/utils/shortcut";

class LauncherNotice extends Error {}

type Hit = {
  key: string;
  group: string;
  mark: string;
  title: string;
  detail: string;
  usedAt: number;
  icon?: ReactNode;
  run: () => void | Promise<void>;
  pin?: () => void | Promise<void>;
};

export type LauncherPlugin = {
  plugin: PixoPlugin;
  enabled: boolean | null;
};

export default function Launcher({
  open,
  clipboardOn,
  screenshotOn,
  plugins,
  yieldPaste = false,
  detached = false,
  openMain,
  onClose,
}: {
  open: boolean;
  clipboardOn: boolean | null;
  screenshotOn: boolean | null;
  plugins: LauncherPlugin[];
  yieldPaste?: boolean;
  detached?: boolean;
  openMain?: (path: string, state?: object) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { token } = antdTheme.useToken();
  const routed = useNavigate();
  const navigate = (path: string, state?: object) => {
    if (openMain) openMain(path, state);
    else routed(path, { state });
  };
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [active, setActive] = useState(0);
  const [error, setError] = useState("");
  const input = useRef<InputRef>(null);
  const ticket = useRef(0);

  useEffect(() => {
    if (!detached || !isDesktop()) return;
    let stop: (() => void) | undefined;
    let disposed = false;
    void listen("launcher://shown", () => {
      setQuery("");
      setHits([]);
      setActive(0);
      setError("");
      input.current?.focus();
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, [detached]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setHits([]);
      setActive(0);
      setError("");
      return;
    }
    const timer = window.setTimeout(() => {
      void load(query);
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open, query, clipboardOn, screenshotOn, plugins, yieldPaste]);

  async function runCommand(id: CommandId) {
    if (id === "screenshot.capture") await screenshotStart();
    else if (id === "screenshot.record") await screenshotStartMode("record");
    else if (id === "screenshot.scroll") await screenshotStartMode("scroll");
    else if (id === "screenshot.ocr") await screenshotStartMode("ocr");
    else if (id === "clipboard.panel") await clipboardShowPanel();
    else if (id === "clipboard.pause") await clipboardSetPaused(true);
    else if (id === "clipboard.resume") await clipboardSetPaused(false);
    else if (id === "settings.open") navigate("/settings");
    else navigate("/settings/data");
  }

  async function load(text: string) {
    if (!isDesktop()) return;
    const current = ticket.current + 1;
    ticket.current = current;
    const shortcut = formatShortcut("Alt+Enter", isApplePlatform());
    const objects: Hit[] = [];
    const tasks: Array<Promise<void>> = [];
    const clips: ClipSummary[] = [];
    let paused = false;
    let pasteAutomatically = false;
    if (clipboardOn === true) {
      tasks.push(clipboardStatus().then((status) => {
        paused = status.paused;
      }).catch(() => undefined));
      tasks.push(clipboardGetSettings().then((settings) => {
        pasteAutomatically = settings.pasteAutomatically !== false;
      }).catch(() => undefined));
      tasks.push(clipboardList({ query: text.trim(), limit: 6, recent: true }).then((page) => {
        clips.push(...page.items);
      }).catch(() => undefined));
    }
    for (const entry of plugins) {
      if (entry.enabled !== true) continue;
      const plugin = entry.plugin;
      tasks.push(plugin.search(text, (path, state) => navigate(path, { state }), (key) => t(key)).then((hits) => {
        for (const hit of hits) {
          objects.push({
            key: hit.key,
            mark: hit.mark,
            group: hit.group,
            title: hit.title,
            detail: hit.detail,
            usedAt: hit.usedAt,
            icon: hit.icon,
            run: hit.run,
          });
        }
      }).catch(() => undefined));
    }
    if (screenshotOn === true) {
      tasks.push(screenshotLibrary(text.trim()).then((items) => {
        for (const item of items.slice(0, 6)) {
          const pin = imageCanPin(item.kind);
          objects.push({
            key: `shot-${item.id}`,
            mark: "screenshot",
            group: t("zdx.label.nav.screenshot"),
            title: item.text?.trim() || item.name,
            detail: t(launcherDetailKey(pin ? "copy" : "open", pin), { shortcut }),
            usedAt: item.createdAt,
            run: () => {
              if (pin) return screenshotLibraryCopy(item.id).then(() => undefined);
              navigate("/screenshot");
            },
            pin: pin ? () => screenshotLibraryPin(item.id).then(() => undefined) : undefined,
          });
        }
      }).catch(() => undefined));
    }
    await Promise.all(tasks);
    if (ticket.current !== current) return;
    const recentClips = clips
      .sort((left, right) => right.lastCopiedAt - left.lastCopiedAt || right.id - left.id)
      .slice(0, 6);
    objects.push(...recentClips.map((item): Hit => {
      const use = clipboardUse(pasteAutomatically);
      const pin = imageCanPin(item.kind);
      return {
        key: `clip-${item.id}`,
        mark: "clipboard",
        group: t("zdx.label.nav.clipboard"),
        title: item.label || item.preview || item.fileNames[0] || t("zdx.label.clipboard.text"),
        detail: t(launcherDetailKey(use, pin), { shortcut }),
        usedAt: item.lastCopiedAt,
        run: () => useClipboard(item.id, use),
        pin: pin ? () => screenshotPinClipboard(item.id).then(() => undefined) : undefined,
      };
    }));
    const commands: Hit[] = matchCommands({
      query: text,
      clipboardOn: clipboardOn === true,
      clipboardPaused: paused,
      screenshotOn: screenshotOn === true,
    }).map((command) => ({
      key: command.id,
      mark: "action",
      group: t("zdx.label.launcher.actions"),
      title: t(command.titleKey),
      detail: t(command.detailKey),
      usedAt: 0,
      run: () => runCommand(command.id),
    }));
    for (const entry of plugins) {
      commands.push(...entry.plugin.launcherCommands(text, entry.enabled === true, (path, state) => navigate(path, { state })).map((command) => ({
        key: command.id,
        mark: "action",
        group: t("zdx.label.launcher.actions"),
        title: t(command.titleKey),
        detail: t(command.detailKey),
        usedAt: 0,
        run: command.run,
      })));
    }
    setHits(arrangeLauncherHits(text, commands, rankLauncherObjects(objects)));
    setActive(0);
  }

  async function useClipboard(id: number, use: LauncherUse) {
    const result = await clipboardCopy(id, { paste: use === "paste", yieldFocus: yieldPaste && use === "paste" });
    if (result.missing.length > 0) throw new LauncherNotice(t("zdx.text.clipboard.fileMissing", { count: result.missing.length }));
    if (result.pasteError) {
      throw new LauncherNotice(t(result.pasteError === "permission_denied" ? "zdx.text.clipboard.pasteNeedsAccess" : "zdx.text.clipboard.pasteUnsupported"));
    }
  }

  async function choose(index: number, mode: "run" | "pin" = "run") {
    const hit = hits[index];
    if (!hit) return;
    const action = mode === "pin" ? hit.pin : hit.run;
    if (!action) return;
    setError("");
    try {
      await action();
      onClose();
    } catch (caught) {
      setError(caught instanceof LauncherNotice ? caught.message : t("zdx.text.launcher.failed"));
    }
  }

  const enterKey = formatShortcut("Enter", isApplePlatform());
  const pinKey = formatShortcut("Alt+Enter", isApplePlatform());
  let previousGroup = "";

  if (!open) return null;

  const card = (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("zdx.label.launcher.title")}
        className={detached ? "flex h-full min-h-0 w-full flex-col overflow-hidden" : "flex max-h-[min(560px,70vh)] w-full max-w-[560px] flex-col overflow-hidden"}
        style={{ background: token.colorBgElevated, border: `1px solid ${token.colorBorder}`, borderRadius: token.borderRadiusLG, boxShadow: "0 16px 40px rgba(20, 16, 12, 0.18)" }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <Input
          id="launcher-search"
          ref={input}
          autoFocus
          variant="borderless"
          value={query}
          placeholder={t("zdx.placeholder.launcher.query")}
          aria-label={t("zdx.placeholder.launcher.query")}
          prefix={<SearchOutlined style={{ color: token.colorTextTertiary }} />}
          className="px-3 py-3"
          style={{ fontSize: 16 }}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((value) => Math.min(hits.length - 1, value + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((value) => Math.max(0, value - 1));
            } else if (event.key === "Escape") {
              event.preventDefault();
              onClose();
            } else if (event.key === "Enter" && event.altKey) {
              event.preventDefault();
              void choose(active, "pin");
            } else if (event.key === "Enter") {
              event.preventDefault();
              void choose(active);
            }
          }}
        />
        <div role="listbox" aria-label={t("zdx.label.launcher.title")} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-auto px-2 pb-2" style={{ borderTop: `1px solid ${token.colorBorderSecondary}` }}>
          {error && <Alert className="m-2" type="error" showIcon message={error} />}
          {hits.length === 0 && <div className="px-3 py-8 text-center" style={{ color: token.colorTextSecondary }}>{t("zdx.text.launcher.empty")}</div>}
          {hits.map((hit, index) => {
            const header = hit.group === previousGroup ? null : hit.group;
            previousGroup = hit.group;
            const selected = index === active;
            return (
              <div key={hit.key}>
                {header && <div className="px-2 pb-1 pt-3 text-xs" style={{ color: token.colorTextSecondary }}>{header}</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className="flex w-full cursor-pointer items-center gap-3 rounded-lg border-0 bg-transparent px-2 py-2 text-left"
                  style={{ background: selected ? token.colorFillSecondary : undefined, color: token.colorText }}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => void choose(index)}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md" style={{ background: token.colorFillQuaternary, color: token.colorTextSecondary }} aria-hidden="true">
                    {hit.icon ?? <HitIcon mark={hit.mark} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{hit.title}</span>
                    <span className="block truncate text-xs" style={{ color: token.colorTextSecondary }}>{hit.detail}</span>
                  </span>
                  {selected && (
                    <span className="flex shrink-0 items-center gap-1">
                      {hit.pin && <Kbd label={pinKey}>{pinKey}</Kbd>}
                      <Kbd label={enterKey}>{enterKey}</Kbd>
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>
  );

  if (detached) {
    return (
      <div className="box-border flex h-full w-full p-3" style={{ background: "transparent" }} onMouseDown={onClose}>
        {card}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[1000] flex items-start justify-center px-4 pt-[12vh]" style={{ background: "rgba(20, 16, 12, 0.28)" }} onMouseDown={onClose}>
      {card}
    </div>
  );
}

function HitIcon({ mark }: { mark: string }) {
  if (mark === "clipboard") return <HistoryOutlined />;
  if (mark === "screenshot") return <ScissorOutlined />;
  return <SearchOutlined />;
}
