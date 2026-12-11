import type { ConfirmOptions } from "@/components/ui/confirm";

import { externals } from "./externals";

export function confirm(options: ConfirmOptions) {
  return externals().confirm(options);
}
