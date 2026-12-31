export function smartClip(text: string, locale: string) {
  const raw = text.trim();
  if (raw.length > 256_000) return { kind: "text", value: text };
  if (raw.length <= 8192 && /^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      for (const key of [...url.searchParams.keys()]) {
        if (/^(utm_.*|gclid|fbclid|msclkid)$/i.test(key)) url.searchParams.delete(key);
      }
      return { kind: "link", value: url.toString(), href: raw };
    } catch {
      return { kind: "text", value: text };
    }
  }
  if (/^[{[]/.test(raw)) {
    try {
      JSON.parse(raw);
      // Preserve duplicate keys, large integers and escape sequences verbatim.
      let quoted = false,
        escaped = false,
        level = 0,
        value = "",
        compact = "";
      for (const ch of raw) {
        if (!quoted && /\s/.test(ch)) continue;
        compact += ch;
        if (quoted) {
          value += ch;
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === '"') quoted = false;
        } else if (ch === '"') {
          quoted = true;
          value += ch;
        } else if ("[{".includes(ch)) {
          if (++level > 48) return { kind: "text", value: text };
          value += ch + "\n" + "  ".repeat(level);
        } else if ("}]".includes(ch)) value += "\n" + "  ".repeat(--level) + ch;
        else if (ch === ",") value += ",\n" + "  ".repeat(level);
        else value += ch === ":" ? ": " : ch;
      }
      return { kind: "json", value, compact };
    } catch {
      /* Ordinary text may start with a bracket. */
    }
  }
  if (/^#([a-f\d]{3}|[a-f\d]{6})$/i.test(raw)) {
    const hex =
      raw.length === 4
        ? raw
            .slice(1)
            .split("")
            .map((c) => c + c)
            .join("")
        : raw.slice(1);
    return {
      kind: "color",
      color: raw,
      value:
        "rgb(" +
        hex
          .match(/../g)
          ?.map((v) => parseInt(v, 16))
          .join(", ") +
        ")",
    };
  }
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i.exec(raw);
  if (rgb && rgb.slice(1).every((n) => Number(n) < 256)) {
    return {
      kind: "color",
      color: raw,
      value:
        "#" +
        rgb
          .slice(1)
          .map((n) => Number(n).toString(16).padStart(2, "0"))
          .join("")
          .toUpperCase(),
    };
  }
  if (/^\d{10}(\d{3})?$/.test(raw)) {
    const date = new Date(Number(raw) * (raw.length === 10 ? 1000 : 1));
    return {
      kind: "time",
      value: date.toLocaleString(locale),
      compact: date.toISOString(),
    };
  }
  if (/^[^\s@?&]+@[^\s@?&]+\.[a-z]{2,}$/i.test(raw))
    return {
      kind: "email",
      value: raw,
      href: "mailto:" + encodeURIComponent(raw).replace("%40", "@"),
    };
  if (raw.length >= 8 && raw.length % 4 === 0 && /^[A-Za-z0-9+/]+=*$/.test(raw)) {
    try {
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(
        Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)),
      );
      if (!/[\u0000-\u0008\u000b-\u001f]/.test(decoded)) return { kind: "base64", value: decoded };
    } catch {
      /* Not UTF-8 */
    }
  }
  if (/^(?:#{1,6}\s|[-*]\s|~~~|\x60{3})|\[[^\]]{1,512}\]\(https?:/m.test(raw)) return { kind: "markdown", value: text };
  if (/^(?:import |const |let |def |function |fn |class |pub |SELECT |<\?php)/im.test(raw))
    return { kind: "code", value: text };
  return { kind: "text", value: text };
}
