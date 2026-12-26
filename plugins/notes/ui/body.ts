export function normalizeNoteBody(body: string) {
  const cleaned = body
    .replace(/\u00a0/g, " ")
    .split("\n")
    .filter((line) => !/^\s*<br\s*\/?>\s*$/i.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned;
}

export function noteTitle(title: string, untitled: string) {
  const next = normalizeNoteBody(title).replace(/^\\+(?=#)/, "").trim();
  return next || untitled;
}

export type NoteHeading = { level: number; text: string };

export function noteOutline(body: string): NoteHeading[] {
  const headings: NoteHeading[] = [];
  let fence = false;
  for (const line of body.split("\n")) {
    if (/^\s*```/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    headings.push({ level: match[1].length, text: match[2].replace(/\s+#+\s*$/, "").trim() });
  }
  return headings;
}

export function noteCharCount(body: string) {
  return body.replace(/\s+/g, "").length;
}
