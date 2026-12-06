import { externals } from "./externals";

export async function listen(event: string, handler: (message: { payload: unknown }) => void) {
  const name = event.startsWith("brew://") ? event.slice("brew://".length) : event;
  return externals().listen(name, (payload) => handler({ payload }));
}
