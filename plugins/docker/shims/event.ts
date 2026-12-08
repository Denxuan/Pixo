import { externals } from "./externals";

const PREFIX = "docker://";

export async function listen<T>(event: string, handler: (message: { payload: T }) => void) {
  const name = event.startsWith(PREFIX) ? event : `${PREFIX}${event}`;
  return externals().listen(name, (payload) => handler({ payload: payload as T }));
}
