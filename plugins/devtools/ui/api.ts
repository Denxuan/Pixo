type Caller = <T>(command: string, payload?: unknown) => Promise<T>;

let caller: Caller | null = null;

export function setDevtoolsCaller(next: Caller | null) {
  caller = next;
}

export class DevtoolsRequestError extends Error {
  readonly code: string;
  readonly params: Record<string, unknown>;

  constructor(code: string, params: Record<string, unknown> = {}) {
    super(code);
    this.name = "DevtoolsRequestError";
    this.code = code;
    this.params = params;
  }
}

export function toDevtoolsError(error: unknown): DevtoolsRequestError {
  if (error instanceof DevtoolsRequestError) return error;
  if (typeof error === "string") {
    try {
      return toDevtoolsError(JSON.parse(error));
    } catch {
      return new DevtoolsRequestError("unknown");
    }
  }
  if (error && typeof error === "object" && "code" in error) {
    const record = error as { code?: unknown; params?: unknown };
    const params = record.params && typeof record.params === "object" ? record.params as Record<string, unknown> : {};
    return new DevtoolsRequestError(String(record.code), params);
  }
  return new DevtoolsRequestError("unknown");
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!caller) throw new DevtoolsRequestError("unknown");
  try {
    return await caller<T>(command, args);
  } catch (error) {
    throw toDevtoolsError(error);
  }
}

export type DevtoolsStatus = { enabled: boolean };

export const devtoolsStatus = () => call<DevtoolsStatus>("devtools.status");
export const devtoolsSetEnabled = (enabled: boolean) => call<DevtoolsStatus>("devtools.set_enabled", { enabled });

export const scanQr = (image: string) => call<string[]>("devtools.scan_qr", { image });
