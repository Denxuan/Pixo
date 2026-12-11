import { Folder } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { DockerRequestError, dockerListDirs } from "@plugins/docker/ui/api";
import type { HostDirListing } from "@plugins/docker/ui/types";
import { dockerErrorText } from "@plugins/docker/ui/message";

export default function HostFolder({
  open,
  endpointId,
  initial,
  onClose,
  onPick,
}: {
  open: boolean;
  endpointId: number;
  initial: string;
  onClose: () => void;
  onPick: (path: string) => void;
}) {
  const { t } = useTranslation();
  const [path, setPath] = useState("");
  const [draft, setDraft] = useState("");
  const [listing, setListing] = useState<HostDirListing | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const start = initial.trim();
    const absolute = start.startsWith("/") || /^[A-Za-z]:[\\/]/.test(start);
    const next = absolute ? start : "";
    setPath(next);
    setDraft(next);
    setListing(null);
    setError("");
  }, [open, initial]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setBusy(true);
    setError("");
    dockerListDirs(endpointId, path)
      .then((next) => {
        if (cancelled) return;
        setListing(next);
        setDraft(next.path);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        setListing(null);
        setError(caught instanceof DockerRequestError ? dockerErrorText(t, caught) : t("zdx.text.docker.error.unknown"));
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [endpointId, open, path, t]);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose(); }}
      title={t("zdx.label.docker.chooseFolder")}
      footer={(
        <>
          <Button variant="outline" onClick={onClose}>{t("zdx.label.docker.cancel")}</Button>
          <Button
            disabled={!listing || busy}
            onClick={() => {
              if (!listing || busy) return;
              const next = draft.trim();
              if (next !== listing.path) {
                setPath(next);
                return;
              }
              onPick(listing.path);
            }}
          >
            {t("zdx.label.docker.useFolder")}
          </Button>
        </>
      )}
    >
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <Button variant="outline" disabled={busy || !listing?.parent} onClick={() => listing?.parent && setPath(listing.parent)}>
            {t("zdx.label.docker.parentFolder")}
          </Button>
          <Input
            className="min-w-0 flex-1"
            value={draft}
            aria-label={t("zdx.label.docker.hostPath")}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              event.stopPropagation();
              setPath(draft.trim());
            }}
          />
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        {busy && <Spinner />}
        {!busy && listing && listing.entries.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("zdx.text.docker.folderEmpty")}</p>
        )}
        {!busy && listing && listing.entries.length > 0 && (
          <div className="flex flex-col gap-0.5">
            {listing.entries.map((entry) => (
              <Button
                key={entry.path}
                variant="ghost"
                className="w-full min-w-0 justify-start"
                onClick={() => setPath(entry.path)}
              >
                <Folder />
                <span className="truncate">{entry.name}</span>
              </Button>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
