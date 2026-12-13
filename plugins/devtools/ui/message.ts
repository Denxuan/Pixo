import type { TFunction } from "i18next";

import type { DevtoolsRequestError } from "@plugins/devtools/ui/api";

export function devtoolsErrorText(t: TFunction, error: Pick<DevtoolsRequestError, "code">) {
  const key = `zdx.text.devtools.error.${error.code}`;
  const translated = t(key);
  return translated === key ? t("zdx.text.devtools.error.unknown") : translated;
}
