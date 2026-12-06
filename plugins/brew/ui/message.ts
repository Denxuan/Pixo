import type { BrewRequestError } from "@plugins/brew/ui/api";

type Translate = (key: string, options?: Record<string, unknown>) => string;

export function brewErrorText(t: Translate, error: Pick<BrewRequestError, "code" | "params">): string {
  const key = `zdx.text.brew.error.${error.code}`;
  const translated = t(key, error.params);
  return translated === key ? t("zdx.text.brew.error.unknown") : translated;
}
