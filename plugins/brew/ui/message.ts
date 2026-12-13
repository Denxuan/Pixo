import type { TFunction } from "i18next";
import type { BrewRequestError } from "@plugins/brew/ui/api";

type Translate = TFunction;

export function brewErrorText(t: Translate, error: Pick<BrewRequestError, "code" | "params">): string {
  const key = `zdx.text.brew.error.${error.code}`;
  const translated = t(key, error.params);
  return translated === key ? t("zdx.text.brew.error.unknown") : translated;
}
