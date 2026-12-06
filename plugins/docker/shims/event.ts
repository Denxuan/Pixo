import { externals } from "./externals";

export async function listen<T>(event: string, handler: (message: { payload: T }) => void) {
  const name = event.startsWith("docker://") ? event.slice("docker://".length) : event;
  return externals().listen(name, (payload) => handler({ payload: payload as T }));
}
