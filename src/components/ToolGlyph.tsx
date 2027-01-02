import PluginNavIcon from "@/plugins/navIcon";

const colors: Record<string, [string, string]> = {
  clipboard: ["#50afff", "#1766dc"],
  screenshot: ["#ff907c", "#e43d61"],
  plugins: ["#9298aa", "#545e77"],
  settings: ["#a3afbf", "#636e83"],
};

const accents = [
  ["#50617b", "#182238"],
  ["#40c8f7", "#1376d8"],
  ["#ffd977", "#e69414"],
  ["#ffad56", "#f25c37"],
  ["#a58af8", "#6544d5"],
  ["#5bc7ac", "#088367"],
];

function glyphColors(id: string) {
  if (Object.prototype.hasOwnProperty.call(colors, id)) return colors[id];
  let hash = 0;
  for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return accents[hash % accents.length];
}

export default function ToolGlyph({ id, icon, size = 52 }: { id: string; icon: string; size?: number }) {
  const [light, dark] = glyphColors(id);
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center" style={{
      width: size, height: size, borderRadius: size * 0.255, fontSize: size * 0.54, color: "white",
      background: `linear-gradient(155deg, ${light}, ${dark})`,
      boxShadow: `inset 0 1px 1px #ffffff55, inset 0 -1px 1px #00000012, 0 ${size * 0.06}px ${size * 0.14}px ${dark}27`,
    }}>
      <PluginNavIcon name={icon} />
    </span>
  );
}
