import type { OcrLine } from "@/api/screenshot";

export function sensitiveKind(text: string) {
  const raw = text.normalize("NFKC");
  const tight = raw.replace(/[\s-]/g, "");
  if (
    /(?:sk[-_]|gh[pousr]_|github_pat_|AKIA|Bearer\s+|(?:api[_ -]?key|token|password|密码)\s*[:=：]\s*)[\w./+=-]{6,}/i.test(
      raw,
    )
  )
    return "secret";
  if (/[\w.+-]{1,128}@[\w.-]{1,255}\.[a-z]{2,}/i.test(tight)) return "email";
  if (/(?:^|\D)\d{6}(?:19|20)\d{9}[\dx](?!\d)/i.test(tight)) return "identity";
  if (/(?:^|\D)\d{13,19}(?!\d)/.test(tight)) return "card";
  if (/(?:^|\D)(?:\+?86)?1[3-9]\d{9}(?!\d)|\+\d{8,15}/.test(tight)) return "phone";
  if (/(?:^|[^\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])/.test(tight)) return "ip";
  return "";
}
export type Mask = {
  top: number;
  bottom: number;
  kind: string;
  enabled: boolean;
};
export function masksFor(lines: OcrLine[]): Mask[] {
  return lines.flatMap(({ text, top, bottom }) => {
    const kind = sensitiveKind(text);
    const pad = Math.max(0.002, (bottom - top) * 0.18);
    return kind && bottom > top
      ? [
          {
            kind,
            top: Math.max(0, top - pad),
            bottom: Math.min(1, bottom + pad),
            enabled: true,
          },
        ]
      : [];
  });
}
export function layout(w: number, h: number, pad: number, frame: boolean, ratio: number) {
  const bar = frame ? 36 : 0;
  let width = w + pad * 2,
    height = h + pad * 2 + bar;
  if (ratio > 0) {
    if (width / height < ratio) width = Math.ceil(height * ratio);
    else height = Math.ceil(width / ratio);
  }
  return {
    width,
    height,
    bar,
    x: Math.floor((width - w) / 2),
    y: Math.floor((height - h - bar) / 2),
  };
}
export function difference(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
      Math.abs(a[i + 3] - b[i + 3]),
    );
    a[i] = d ? 255 : 24;
    a[i + 1] = d ? Math.max(40, 190 - d) : 27;
    a[i + 2] = d ? 87 : 36;
    a[i + 3] = 255;
  }
}
export const backgrounds = ["#eef2f7", "#151925", "#ffffff", "#b9e6ff", "#ffd7c0", "transparent"];
export type StudioOptions = {
  mode: string;
  pad: number;
  radius: number;
  frame: boolean;
  ratio: number;
  shadow: boolean;
  bg: string;
  masks: Mask[];
  divider: number;
  part: number;
};
export function paint(canvas: HTMLCanvasElement, images: HTMLImageElement[], opts: StudioOptions, preview: boolean) {
  const [a, b] = images;
  const w = a.naturalWidth,
    h = a.naturalHeight;
  const { mode, pad, radius, frame, ratio, shadow, bg, masks, divider, part } = opts;
  const beauty = mode === "beauty";
  const base = layout(w, h, beauty ? pad : 0, beauty && frame, beauty ? ratio : 0);
  const { bar, x, y } = base;
  const side = mode === "side";
  const width = b ? (side ? w + 16 + b.naturalWidth : Math.max(w, b.naturalWidth)) : base.width;
  const height = b ? Math.max(h, b.naturalHeight) : base.height;
  const scale = preview ? Math.min(1, 2000 / Math.max(width, height)) : 1;
  if (!preview && (width * height > 16000000 || Math.max(width, height) > 16384)) throw Error("size");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.scale(canvas.width / width, canvas.height / height);
  if (b) {
    ctx.drawImage(a, 0, 0);
    if (side) ctx.drawImage(b, w + 16, 0);
    else if (mode === "diff") {
      const first = ctx.getImageData(0, 0, canvas.width, canvas.height);
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(b, 0, 0);
      difference(first.data, ctx.getImageData(0, 0, canvas.width, canvas.height).data);
      ctx.putImageData(first, 0, 0);
    } else {
      const edge = (width * divider) / 100;
      ctx.beginPath();
      ctx.rect(edge, 0, width - edge, height);
      ctx.clip();
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(b, 0, 0);
      ctx.fillStyle = "#438aff";
      ctx.fillRect(edge, 0, 2 / scale, height);
    }
  } else if (beauty) {
    if (backgrounds.slice(3, 5).includes(bg)) {
      const g = ctx.createLinearGradient(0, 0, width, height);
      g.addColorStop(0, bg);
      g.addColorStop(1, bg === backgrounds[3] ? "#9382ef" : "#ed7b9e");
      ctx.fillStyle = g;
    } else ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h + bar, Math.min(radius, w / 2, h / 2));
    if (shadow) {
      ctx.shadowColor = "rgba(10,16,38,.32)";
      ctx.shadowBlur = 28 * scale;
      ctx.shadowOffsetY = 10 * scale;
      ctx.fillStyle = "#fff";
      ctx.fill();
      ctx.shadowColor = "transparent";
    }
    ctx.clip();
    if (frame) {
      ctx.fillStyle = "#f6f7fb";
      ctx.fillRect(x, y, w, bar);
      ["#ff605c", "#ffbd44", "#00ca4e"].forEach((c, i) => {
        ctx.beginPath();
        ctx.arc(x + 18 + 16 * i, y + 18, 5, 0, Math.PI * 2);
        ctx.fillStyle = c;
        ctx.fill();
      });
    }
    ctx.drawImage(a, x, y + bar);
  } else {
    ctx.drawImage(a, 0, 0);
    if (mode === "privacy") {
      ctx.fillStyle = "#101218";
      for (const m of masks)
        if (m.enabled) ctx.fillRect(0, Math.floor(h * m.top), w, Math.ceil(h * m.bottom) - Math.floor(h * m.top));
    } else if (mode === "split" && part >= 128) {
      ctx.fillStyle = "#438aff";
      for (let i = part; i < h; i += part) ctx.fillRect(0, i, w, 2 / scale);
    }
  }
  return { width, height };
}
