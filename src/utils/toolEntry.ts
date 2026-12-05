export type ToolAvailability = {
  clipboard: boolean | null;
  screenshot: boolean | null;
  ssh: boolean | null;
  docker: boolean | null;
  brew: boolean | null;
};

export function homeForTools(flags: ToolAvailability, hostOs: string | null): string | null {
  if (hostOs === null) return null;
  if (flags.clipboard === null || flags.screenshot === null || flags.ssh === null || flags.docker === null) return null;
  if (hostOs === "macos" && flags.brew === null) return null;
  if (flags.clipboard) return "/clipboard";
  if (flags.screenshot) return "/screenshot";
  if (flags.ssh) return "/ssh";
  if (flags.docker) return "/docker";
  if (hostOs === "macos" && flags.brew) return "/brew";
  return "/clipboard";
}
