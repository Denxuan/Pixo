import { listen } from "@tauri-apps/api/event";

import { permissionsOpen, permissionsPrepare, permissionsStatus, type SystemPermission } from "@/api/permissions";
import { clipboardStatus, toClipboardError } from "@/api/clipboard";
import { SettingGroup, SettingRow } from "@/components/SettingGroup";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { clipboardErrorText } from "@/utils/clipboardMessage";
import { isDesktop } from "@/utils/desktop";
import { permissionPromptHeld } from "@/utils/permissionGate";
import { useSettingsStore } from "@/stores/settings";
import type { ClipboardStatus } from "@/types/clipboard";

const permissionCopy = {
  accessibility: {
    label: "zdx.label.permission.accessibility",
    body: "zdx.text.permission.accessibility",
  },
  inputMonitoring: {
    label: "zdx.label.permission.inputMonitoring",
    body: "zdx.text.permission.inputMonitoring",
  },
  pasteboard: {
    label: "zdx.label.permission.pasteboard",
    body: "zdx.text.permission.pasteboard",
  },
} as const;

function isPermissionId(id: string): id is SystemPermission["id"] {
  return id in permissionCopy;
}

export default function PermissionPrompt() {
  const { t } = useTranslation();
  const desktop = isDesktop();
  const introduced = useSettingsStore((state) => state.introduced);
  const [clipboardOn, setClipboardOn] = useState(false);
  const [items, setItems] = useState<SystemPermission[]>([]);
  const [dismissed, setDismissed] = useState(false);
  const [error, setError] = useState("");
  const missing = items.filter((item) => !item.granted && isPermissionId(item.id));
  const open = desktop && introduced && clipboardOn && !permissionPromptHeld() && !dismissed && missing.length > 0;

  useEffect(() => {
    if (!desktop || !introduced) return;
    let alive = true;
    let stop: (() => void) | undefined;
    void clipboardStatus().then((status) => {
      if (alive) setClipboardOn(status.enabled);
    }).catch(() => undefined);
    void listen<ClipboardStatus>("clipboard://status", (event) => {
      setClipboardOn(event.payload.enabled);
    }).then((unlisten) => {
      if (alive) stop = unlisten;
      else unlisten();
    });
    return () => {
      alive = false;
      stop?.();
    };
  }, [desktop, introduced]);

  useEffect(() => {
    if (!desktop || !introduced || !clipboardOn) return;
    let alive = true;
    const apply = (next: SystemPermission[]) => {
      if (alive) setItems(next);
    };
    void permissionsStatus()
      .then((current) => {
        apply(current);
        if (current.every((item) => item.granted)) return;
        requestAnimationFrame(() => {
          void permissionsPrepare().then(apply).catch(() => undefined);
        });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [clipboardOn, desktop, introduced]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const timer = window.setInterval(() => {
      void permissionsStatus()
        .then((current) => {
          if (alive) setItems(current);
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next) setDismissed(true); }}
      title={t("zdx.label.permission.title")}
      footer={<Button variant="outline" onClick={() => setDismissed(true)}>{t("zdx.label.permission.later")}</Button>}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">{t("zdx.text.permission.intro")}</p>
        <SettingGroup>
          {missing.map((item) => (
            <SettingRow key={item.id} label={t(permissionCopy[item.id].label)} description={t(permissionCopy[item.id].body)}>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setError("");
                  void permissionsOpen(item.id).catch((caught) => {
                    setError(clipboardErrorText(t, toClipboardError(caught)));
                  });
                }}
              >
                {t("zdx.label.permission.openSettings")}
              </Button>
            </SettingRow>
          ))}
        </SettingGroup>
        <p className="text-xs text-muted-foreground">{t("zdx.text.permission.restart")}</p>
        {error && <Alert tone="error">{error}</Alert>}
      </div>
    </Dialog>
  );
}
