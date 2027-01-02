import { checkUpdates, codes, type Caller } from "@plugins/sdk/ui/model";
const prefix = "pixo.sdk.schedule.";
const startup = "pixo.plugin.autoload.sdk";
export const intervals = [0, 6, 24, 168];
export function interval() {
  const value = Number(localStorage.getItem(prefix + "hours"));
  return intervals.includes(value) ? value : 0;
}
export function due(hours: number, last: number, now: number) {
  return hours > 0 && intervals.includes(hours) && (!last || last > now || now - last >= hours * 3600000);
}
export function configure(hours: number) {
  if (!intervals.includes(hours)) throw { code: "invalid" };
  if (hours) localStorage.setItem(startup, "1");
  else localStorage.removeItem(startup);
  localStorage.setItem(prefix + "hours", String(hours));
  localStorage.removeItem(prefix + "last");
  localStorage.removeItem(prefix + "result");
  window.dispatchEvent(new Event("pixo-sdk-schedule"));
}
export function lastResult() {
  return { last: Number(localStorage.getItem(prefix + "last")), result: localStorage.getItem(prefix + "result") };
}
type Translate = (key: string, params?: Record<string, unknown>) => string;
export function startSchedule(call: Caller, t: Translate, navigate: (path: string) => void) {
  const win = window as Window & { pixoSdkStop?: () => void };
  win.pixoSdkStop?.();
  let running = false,
    disposed = false,
    timer: number;
  const tick = async () => {
    if (disposed || running) return;
    const hours = interval();
    if (!due(hours, lastResult().last, Date.now())) return;
    running = true;
    try {
      if (!(await call<{ enabled: boolean }>("sdk.status")).enabled) return;
      const rows = await checkUpdates(call);
      if (disposed || interval() !== hours) return;
      const count = rows.filter((r) => r.available).length;
      let result = rows.some((r) => r.unknown) ? "partial" : String(count);
      if (count) {
        const body = t("zdx.text.sdk.foundUpdates", { total: count });
        try {
          if (typeof Notification !== "undefined" && Notification.permission === "granted") {
            const note = new Notification(t("zdx.label.sdk.title"), { body, tag: "pixo-sdk" });
            note.onclick = () => {
              window.focus();
              navigate("/sdk");
            };
          } else if (typeof Notification === "undefined") await call("sdk.notify", { body });
          else result = "notifyError";
        } catch {
          result = "notifyError";
        }
      }
      localStorage.setItem(prefix + "result", result);
      localStorage.setItem(prefix + "last", String(Date.now()));
    } catch (e) {
      if (!disposed && interval() === hours && codes(e) !== "busy") {
        localStorage.setItem(prefix + "last", String(Date.now()));
        localStorage.setItem(prefix + "result", "checkFailed");
      }
    } finally {
      running = false;
      window.dispatchEvent(new Event("pixo-sdk-result"));
    }
  };
  function restart() {
    clearInterval(timer);
    if (interval()) {
      timer = window.setInterval(() => void tick(), 60000);
      void tick();
    }
  }
  win.pixoSdkStop = () => {
    disposed = true;
    clearInterval(timer);
    window.removeEventListener("pixo-sdk-schedule", restart);
  };
  window.addEventListener("pixo-sdk-schedule", restart);
  restart();
  const stop = win.pixoSdkStop;
  return () => {
    stop();
    if (win.pixoSdkStop === stop) delete win.pixoSdkStop;
  };
}
