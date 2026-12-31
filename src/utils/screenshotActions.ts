import type { SessionView, ShotTool } from "@/types/screenshot";

export const TOOL_KEYS: Record<ShotTool, string> = {
  adjust: "V", rect: "R", ellipse: "E", arrow: "A", pen: "P",
  spotlight: "L", number: "B", text: "T", tag: "N", mosaic: "M", highlight: "H", watermark: "W",
};

type Keys = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "repeat">;

export function shotShortcut(event: Keys, control: boolean) {
  const { key, metaKey, ctrlKey, altKey, shiftKey, repeat } = event;
  if (altKey) return null;
  if (metaKey || ctrlKey) {
    if (key.toLowerCase() === "s" && !repeat) return { kind: "save", choose: shiftKey } as const;
    return null;
  }
  if (control) return null;
  const step = shiftKey ? 10 : 1;
  switch (key) {
    case "ArrowLeft": return { kind: "move", x: -step, y: 0 } as const;
    case "ArrowRight": return { kind: "move", x: step, y: 0 } as const;
    case "ArrowUp": return { kind: "move", x: 0, y: -step } as const;
    case "ArrowDown": return { kind: "move", x: 0, y: step } as const;
    case "Enter": return repeat ? null : { kind: "copy" } as const;
  }
  const tool = (Object.keys(TOOL_KEYS) as ShotTool[]).find(item => TOOL_KEYS[item] === key.toUpperCase());
  return tool && !repeat ? { kind: "tool", tool } as const : null;
}

export function shotQueue() {
  let tail = Promise.resolve();
  return <T>(task: () => Promise<T>) => {
    const result = tail.then(task);
    tail = result.then(() => undefined, () => undefined);
    return result;
  };
}

export type Recognition = { id: number; version: number; text: string };

export function matchingText(result: Recognition | null, view: Pick<SessionView, "id" | "version">) {
  return result?.id === view.id && result.version === view.version ? result.text : undefined;
}

export function pinOpacity(value: number) {
  return Math.min(1, Math.max(0.2, Math.round(value * 10) / 10));
}

export function exportGate() {
  let active: symbol | null = null;
  return {
    busy: () => active !== null,
    reset: () => { active = null; },
    async run(task: () => Promise<void>) {
      if (active) return;
      const owner = Symbol();
      active = owner;
      try {
        await task();
      } finally {
        if (active === owner) active = null;
      }
    },
  };
}
