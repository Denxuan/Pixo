export type PaletteColor = "red" | "yellow" | "green" | "blue" | "black" | "gray" | "white";
export type StrokeSize = "sm" | "md" | "lg";
export type TagSide = "left" | "right";

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

export type Mark =
  | { kind: "number"; x: number; y: number; number: number; size: StrokeSize; color: PaletteColor }
  | { kind: "rect"; x: number; y: number; w: number; h: number; size: StrokeSize; color: PaletteColor }
  | { kind: "ellipse"; x: number; y: number; w: number; h: number; size: StrokeSize; color: PaletteColor }
  | { kind: "arrow"; x1: number; y1: number; x2: number; y2: number; size: StrokeSize; color: PaletteColor }
  | { kind: "pen"; points: Point[]; size: StrokeSize; color: PaletteColor }
  | { kind: "highlight"; points: Point[]; size: StrokeSize; color: PaletteColor }
  | { kind: "highlightShape"; shape: HighlightMode | "spotlight"; x: number; y: number; w: number; h: number; size: StrokeSize; color: PaletteColor; opacity: number }
  | { kind: "mosaicPen"; points: Point[]; size: StrokeSize }
  | { kind: "mosaicRect"; x: number; y: number; w: number; h: number; size: StrokeSize }
  | { kind: "text"; x: number; y: number; w: number; text: string; size: StrokeSize; fontSize: number; color: PaletteColor; form?: TextForm }
  | { kind: "tag"; anchorX: number; anchorY: number; text: string; size: StrokeSize; color: PaletteColor; side: TagSide };

export type Watermark = { text: string; opacity: number; color: PaletteColor };

export type EditorDocument = {
  monitorIndex: number;
  selection: Rect | null;
  marks: Mark[];
  watermark: Watermark | null;
};

export type MonitorInfo = {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
};

export type SnapInfo = { x: number; y: number; width: number; height: number };

export type SessionView = {
  id: number;
  monitors: MonitorInfo[];
  windows: SnapInfo[];
  document: EditorDocument;
  version: number;
  canUndo: boolean;
  canRedo: boolean;
  truncated: boolean;
  mode: "capture" | "record" | "scroll" | "ocr" | "edit";
};

export type ShotStatus = {
  platform: string;
  canCapture: boolean;
  canSnap: boolean;
  canScroll: boolean;
  canOcr: boolean;
  canRecord: boolean;
  captureReason: string | null;
  screenRecording: boolean;
  session: string;
  saveDir: string;
};

export type ShotSettings = {
  shortcut: string;
  recordShortcut: string;
  saveDir: string;
  format: "png" | "jpeg";
  jpegQuality: number;
  hideSelf: boolean;
  scrollMaxHeight: number;
  scrollAuto: boolean;
  recordEdge: number;
  recordFps: number;
  gifEdge: number;
  gifFps: number;
  captureDelay: 0 | 3 | 5;
  enabled: boolean;
};

export type CopyResult = { history: string };
export type SaveResult = { path: string };

export type ShotFile = {
  favorite?: boolean;
  scrolling?: boolean;
  canDeleteFile?: boolean;
  id: number;
  kind: string;
  path: string;
  name: string;
  bytes: number;
  createdAt: number;
  text: string | null;
};

export type HighlightMode = "rect" | "ellipse" | "fill";
export type TextForm = "plain" | "fill" | "stroke";
export type RecordCursor = "off" | "highlight" | "click" | "both";
export type ShotTool = "adjust" | "spotlight" | "number" | "rect" | "ellipse" | "arrow" | "pen" | "highlight" | "mosaic" | "text" | "tag" | "watermark";
