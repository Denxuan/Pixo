import { WebviewWindow } from "@tauri-apps/api/webviewWindow";

export function openSshWindow(host: { id: number; name: string }): Promise<boolean> {
  const label = `ssh-${host.id}-${Date.now()}`;
  const win = new WebviewWindow(label, {
    url: `index.html?sshHost=${host.id}`,
    title: host.name,
    width: 980,
    height: 680,
    center: true,
  });
  return new Promise((resolve) => {
    void win.once("tauri://created", () => resolve(true));
    void win.once("tauri://error", () => resolve(false));
  });
}

export function detachedHostId(): number | null {
  const raw = new URLSearchParams(window.location.search).get("sshHost");
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}
