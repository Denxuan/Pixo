import type { Tool } from "@plugins/sdk/ui/model";
const marks = {
  java: ["J", "#e47832"],
  nodejs: ["JS", "#359856"],
  go: ["Go", "#059cbd"],
  rust: ["R", "#c36e50"],
  maven: ["M", "#d14364"],
  mvnd: ["Md", "#9461ce"],
  gradle: ["G", "#15998c"],
};
export default function ToolBadge({ tool }: { tool: Tool }) {
  const [mark, color] = marks[tool];
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-bold"
      style={{ background: color + "1c", color }}
    >
      {mark}
    </span>
  );
}
