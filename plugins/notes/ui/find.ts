export type EditorBridge = {
  find: (query: string, direction: 1 | -1, reset: boolean) => { current: number; total: number };
  revealHeading: (index: number) => void;
};

type TextSpan = { node: Text; start: number };

function textSpans(root: HTMLElement): { text: string; spans: TextSpan[] } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const spans: TextSpan[] = [];
  let text = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    spans.push({ node, start: text.length });
    text += node.data;
  }
  return { text, spans };
}

function pointAt(spans: TextSpan[], offset: number): { node: Text; offset: number } | null {
  for (let index = spans.length - 1; index >= 0; index -= 1) {
    const span = spans[index];
    if (offset >= span.start) return { node: span.node, offset: Math.min(offset - span.start, span.node.data.length) };
  }
  return spans[0] ? { node: spans[0].node, offset: 0 } : null;
}

export function findInElement(root: HTMLElement, query: string, direction: 1 | -1, reset: boolean, cursor: { index: number }) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) {
    cursor.index = -1;
    return { current: 0, total: 0 };
  }
  const { text, spans } = textSpans(root);
  const hay = text.toLocaleLowerCase();
  const hits: number[] = [];
  let from = 0;
  while (from <= hay.length) {
    const at = hay.indexOf(needle, from);
    if (at < 0) break;
    hits.push(at);
    from = at + Math.max(needle.length, 1);
  }
  if (hits.length === 0) {
    cursor.index = -1;
    return { current: 0, total: 0 };
  }
  if (reset || cursor.index < 0) cursor.index = direction === 1 ? 0 : hits.length - 1;
  else cursor.index = (cursor.index + direction + hits.length) % hits.length;
  const start = hits[cursor.index];
  const rangeStart = pointAt(spans, start);
  const rangeEnd = pointAt(spans, start + needle.length);
  if (rangeStart && rangeEnd) {
    const range = document.createRange();
    range.setStart(rangeStart.node, rangeStart.offset);
    range.setEnd(rangeEnd.node, rangeEnd.offset);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    const anchor = rangeStart.node.parentElement;
    anchor?.scrollIntoView({ block: "center" });
  }
  return { current: cursor.index + 1, total: hits.length };
}

export function revealHeadingIn(root: HTMLElement, index: number) {
  const heading = root.querySelectorAll("h1, h2, h3, h4, h5, h6")[index];
  heading?.scrollIntoView({ block: "start" });
}

export function replaceNoteText(body: string, query: string, replacement: string, all: boolean, current: number) {
  const needle = query.trim();
  if (!needle) return { body, count: 0 };
  const hay = body.toLocaleLowerCase();
  const find = needle.toLocaleLowerCase();
  if (all) {
    let next = "";
    let from = 0;
    let count = 0;
    while (from <= body.length) {
      const at = hay.indexOf(find, from);
      if (at < 0) {
        next += body.slice(from);
        break;
      }
      next += body.slice(from, at) + replacement;
      from = at + Math.max(needle.length, 1);
      count += 1;
    }
    return { body: next, count };
  }
  const hits: number[] = [];
  let from = 0;
  while (from <= hay.length) {
    const at = hay.indexOf(find, from);
    if (at < 0) break;
    hits.push(at);
    from = at + Math.max(needle.length, 1);
  }
  if (hits.length === 0) return { body, count: 0 };
  const index = Math.min(Math.max(current, 1), hits.length) - 1;
  const at = hits[index];
  return { body: body.slice(0, at) + replacement + body.slice(at + needle.length), count: 1 };
}
