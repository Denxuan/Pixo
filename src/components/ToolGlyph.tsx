import PluginNavIcon from "@/plugins/navIcon";

const colors: Record<string, [string, string]> = {
  clipboard: ["#50afff", "#1766dc"],
  screenshot: ["#ff907c", "#e43d61"],
  ssh: ["#50617b", "#182238"],
  docker: ["#40c8f7", "#1376d8"],
  notes: ["#ffd977", "#e69414"],
  api: ["#ffad56", "#f25c37"],
  devtools: ["#a58af8", "#6544d5"],
  brew: ["#5bc7ac", "#088367"],
  plugins: ["#9298aa", "#545e77"],
  settings: ["#a3afbf", "#636e83"],
};

export default function ToolGlyph({ id, icon, size = 52 }: { id: string; icon: string; size?: number }) {
  const [light, dark] = colors[id] ?? colors.plugins;
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center" style={{
      width: size, height: size, borderRadius: size * 0.255, fontSize: size * 0.54, color: "white",
      background: `linear-gradient(155deg, ${light}, ${dark})`,
      boxShadow: `inset 0 1px 1px #ffffff55, inset 0 -1px 1px #00000012, 0 ${size * 0.06}px ${size * 0.14}px ${dark}27`,
    }}>
      {id === "ssh" ? (
        <svg width="68%" height="68%" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 8l8 8-8 8" /><path d="M17 24h10" stroke="#81f6c2" />
        </svg>
      ) : <PluginNavIcon name={icon} />}
    </span>
  );
}
