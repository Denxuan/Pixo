import type { TFunction } from "i18next";

import type { ApiRequestError } from "@plugins/api/ui/api";

export function apiErrorText(t: TFunction, error: Pick<ApiRequestError, "code" | "params">): string {
  if (error.code === "connect") {
    const reason = typeof error.params.reason === "string" ? error.params.reason : "other";
    const key = `zdx.text.api.error.connect.${reason}`;
    const translated = t(key, error.params);
    return translated === key ? t("zdx.text.api.error.connect.other", error.params) : translated;
  }
  const key = `zdx.text.api.error.${error.code}`;
  const translated = t(key, error.params);
  return translated === key ? t("zdx.text.api.error.unknown") : translated;
}
