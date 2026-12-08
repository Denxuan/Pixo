import { externals } from "./externals";

const PREFIX = "brew://";

export async function listen(event: string, handler: (message: { payload: unknown }) => void) {
  const name = event.startsWith(PREFIX) ? event : `${PREFIX}${event}`;
  return externals().listen(name, (payload) => handler({ payload }));
}
