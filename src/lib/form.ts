export type Rule = {
  required?: boolean;
  whitespace?: boolean;
  message?: string;
  type?: string;
  min?: number;
  max?: number;
};

type Finish<T> = (values: T) => void | Promise<void>;

export type FormApi<T extends Record<string, unknown> = Record<string, unknown>> = {
  setFieldsValue: (values: Partial<T>) => void;
  setFieldValue: <K extends keyof T>(name: K, value: T[K] | undefined) => void;
  getFieldValue: <K extends keyof T>(name: K) => T[K] | undefined;
  validateFields: () => Promise<T>;
  submit: () => Promise<void>;
  subscribe: (listener: () => void) => () => void;
  getError: (name: string) => string;
  register: (name: string, read: () => Rule[] | undefined) => () => void;
  setFinish: (finish?: Finish<T>) => void;
};

export function fieldError(value: unknown, rules: Rule[] | undefined): string {
  for (const rule of rules ?? []) {
    const message = rule.message ?? "";
    if (rule.required) {
      const blank = value == null || value === "" || (rule.whitespace === true && typeof value === "string" && value.trim() === "");
      if (blank) return message;
    }
    if (rule.whitespace && typeof value === "string" && value !== "" && value.trim() === "") return message;
    if (rule.type === "number") {
      if (typeof value !== "number" || Number.isNaN(value)) return message;
      if (typeof rule.min === "number" && value < rule.min) return message;
      if (typeof rule.max === "number" && value > rule.max) return message;
    }
  }
  return "";
}

export function valueFromEvent(event: unknown): unknown {
  if (event && typeof event === "object" && "target" in event) {
    const target = (event as { target?: { checked?: boolean; type?: string; value?: unknown } }).target;
    if (!target) return event;
    if (target.type === "checkbox") return Boolean(target.checked);
    if ("value" in target) return target.value;
  }
  return event;
}

export function createForm<T extends Record<string, unknown>>(): FormApi<T> {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  const rules = new Map<string, () => Rule[] | undefined>();
  const listeners = new Set<() => void>();
  let finish: Finish<T> | undefined;
  const api = {
    setFinish(next?: Finish<T>) {
      finish = next;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getError(name: string) {
      return errors[name] ?? "";
    },
    getFieldValue<K extends keyof T>(name: K) {
      return values[name as string] as T[K] | undefined;
    },
    setFieldValue<K extends keyof T>(name: K, value: T[K] | undefined) {
      values[name as string] = value;
      if (errors[name as string]) delete errors[name as string];
      emit();
    },
    setFieldsValue(next: Partial<T>) {
      Object.assign(values, next);
      emit();
    },
    register(name: string, read: () => Rule[] | undefined) {
      rules.set(name, read);
      return () => rules.delete(name);
    },
    async validateFields() {
      let failed = "";
      for (const [name, read] of rules) {
        const message = fieldError(values[name], read());
        if (message) {
          errors[name] = message;
          if (!failed) failed = message;
        } else {
          delete errors[name];
        }
      }
      emit();
      if (failed) throw new Error(failed);
      return { ...values } as T;
    },
    async submit() {
      const next = await api.validateFields();
      await finish?.(next);
    },
  } satisfies FormApi<T>;

  function emit() {
    listeners.forEach((listener) => listener());
  }

  return api;
}
