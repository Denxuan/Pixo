import { Plus, X } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { DockerRequestError, dockerMirrors, dockerSetMirrors } from "@plugins/docker/ui/api";
import { dockerErrorText } from "@plugins/docker/ui/message";

type MirrorRow = {
  id: number;
  value: string;
};

const MAX_MIRRORS = 8;

export default function MirrorDialog({
  endpointId,
  open,
  onClose,
  onSaved,
  onBusy,
}: {
  endpointId: number;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  onBusy?: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<MirrorRow[]>([]);
  const [loaded, setLoaded] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const nextId = useRef(1);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setError("");
    setSaving(false);
    setLoading(true);
    void dockerMirrors(endpointId)
      .then((mirrors) => {
        if (!alive) return;
        const cleaned = cleanMirrors(mirrors);
        setLoaded(cleaned);
        setRows(cleaned.length ? cleaned.map((value) => ({ id: nextId.current++, value })) : [{ id: nextId.current++, value: "" }]);
      })
      .catch((caught: unknown) => {
        if (!alive) return;
        setRows([{ id: nextId.current++, value: "" }]);
        setLoaded([]);
        if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, endpointId, t]);

  function addRow() {
    setRows((current) => current.length >= MAX_MIRRORS ? current : [...current, { id: nextId.current++, value: "" }]);
  }

  async function save() {
    const mirrors = cleanMirrors(rows.map((row) => row.value));
    if (sameMirrors(mirrors, loaded)) {
      onClose();
      return;
    }
    if (mirrors.length > MAX_MIRRORS || mirrors.some((value) => !mirrorUrl(value)) || hasDuplicate(mirrors)) {
      setError(t("zdx.text.docker.error.invalid_input"));
      return;
    }
    setSaving(true);
    setError("");
    onBusy?.(true);
    try {
      await dockerSetMirrors(endpointId, mirrors);
      onSaved();
    } catch (caught) {
      onBusy?.(false);
      if (caught instanceof DockerRequestError) setError(dockerErrorText(t, caught));
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      dismissable={!saving}
      onOpenChange={(next) => { if (!next && !saving) onClose(); }}
      title={t("zdx.label.docker.mirrors")}
      footer={(
        <>
          <Button variant="outline" disabled={saving} onClick={onClose}>{t("zdx.label.docker.cancel")}</Button>
          <Button loading={saving} disabled={loading} onClick={() => void save()}>{t("zdx.label.docker.save")}</Button>
        </>
      )}
    >
      <div className="flex flex-col gap-3">
        {error && <Alert tone="error">{error}</Alert>}
        <p className="text-sm text-muted-foreground">{t("zdx.text.docker.mirrorsHint")}</p>
        <Alert tone="warning">{t("zdx.text.docker.mirrorsRestart")}</Alert>
        {loading ? <Spinner /> : rows.map((row) => (
          <div key={row.id} className="flex items-center gap-2">
            <Input
              className="min-w-0 flex-1"
              value={row.value}
              disabled={saving}
              aria-label={t("zdx.label.docker.mirrors")}
              placeholder={t("zdx.placeholder.docker.mirror")}
              onChange={(event) => setRows((current) => current.map((item) => item.id === row.id ? { ...item, value: event.target.value } : item))}
            />
            <Button
              variant="ghost"
              size="icon"
              disabled={saving}
              aria-label={t("zdx.label.docker.removeMirror")}
              onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))}
            >
              <X />
            </Button>
          </div>
        ))}
        {!loading && (
          <Button variant="outline" className="self-start" disabled={saving || rows.length >= MAX_MIRRORS} onClick={addRow}>
            <Plus />{t("zdx.label.docker.addMirror")}
          </Button>
        )}
      </div>
    </Dialog>
  );
}

function cleanMirrors(values: string[]): string[] {
  return values.map((value) => value.trim().replace(/\/+$/, "")).filter((value) => value.length > 0);
}

function sameMirrors(next: string[], previous: string[]): boolean {
  return next.length === previous.length && next.every((value, index) => value === previous[index]);
}

function hasDuplicate(values: string[]): boolean {
  const seen = new Set<string>();
  for (const value of values) {
    const key = value.toLowerCase();
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}

function mirrorUrl(value: string): boolean {
  if (value.length === 0 || value.length > 200 || /[\s\u0000-\u001f\u007f]/.test(value)) return false;
  const match = /^(https?:\/\/)([^?#@\\\s]+)$/.exec(value);
  if (!match || value.includes("..")) return false;
  const host = match[2].split("/")[0];
  if (!host || host.startsWith(".") || host.endsWith(".") || host.startsWith("-") || host.endsWith("-")) return false;
  if (!/[A-Za-z0-9]/.test(host)) return false;
  if (!/^[A-Za-z0-9.:\-[\]]+$/.test(host)) return false;
  const path = match[2].slice(host.length);
  return /^[A-Za-z0-9./\-_~:]*$/.test(path);
}
