export type ToolAvailability = {
  clipboard: boolean | null;
  screenshot: boolean | null;
  ssh: boolean | null;
  docker: boolean | null;
};

export function homeForTools(flags: ToolAvailability): string | null {
  if (flags.clipboard === null || flags.screenshot === null || flags.ssh === null || flags.docker === null) return null;
  if (flags.clipboard) return "/clipboard";
  if (flags.screenshot) return "/screenshot";
  if (flags.ssh) return "/ssh";
  if (flags.docker) return "/docker";
  return "/settings";
}
