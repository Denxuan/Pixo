import { externals } from "./externals";

const PREFIX = "devtools://";
const QUALIFIED = /^[a-z][a-z0-9-]{0,31}:\/\/[a-z][a-z0-9_]{0,63}$/;

export async function listen<T>(event: string, handler: (message: { payload: T }) => void) {
  const name = QUALIFIED.test(event) ? event : `${PREFIX}${event}`;
  return externals().listen(name, (payload) => handler({ payload: payload as T }));
}
