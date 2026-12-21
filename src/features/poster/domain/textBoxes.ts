import {
  DEFAULT_POSTER_TEXT_STROKE_WIDTH,
  MAX_POSTER_TEXT_STROKE_WIDTH,
  MIN_POSTER_TEXT_STROKE_WIDTH,
  TEXT_DIMENSION_REFERENCE_PX,
  clampPosterTextStrokeWidth,
  posterTextStrokeWidthToEm,
  resolvePosterTextStrokeColor,
} from "./textLayout";

export type PosterTextMode = "classic" | "custom";
export type PosterTextBoxAlign = "left" | "center" | "right";
export type PosterTextBoxWeight = 300 | 400 | 600 | 700;

export interface PosterTextBox {
  id: string;
  text: string;
  visible: boolean;
  /** Normalized horizontal center within the poster trim rect (0 = left, 1 = right). */
  x: number;
  /** Normalized vertical center within the poster trim rect (0 = top, 1 = bottom). */
  y: number;
  /** Font size in reference pixels at TEXT_DIMENSION_REFERENCE_PX (3600px) shortest side. */
  fontSize: number;
  /** Clockwise rotation in degrees (-180..180). */
  rotation: number;
  /** Empty string uses Default (Open Sans). */
  fontFamily: string;
  fontWeight: PosterTextBoxWeight;
  /** Empty string uses theme ui.text color automatically. */
  color: string;
  /** 0.1..1 */
  opacity: number;
  align: PosterTextBoxAlign;
  /** Multiplier (0.8..2.2). */
  lineHeight: number;
  /** Letter spacing in em (-0.05..0.4). */
  letterSpacing: number;
  uppercase: boolean;
  strokeEnabled: boolean;
  strokeWidth: number;
  /** Empty string uses theme ui.bg color automatically. */
  strokeColor: string;
}

export const MIN_TEXT_BOX_FONT_SIZE = 12;
export const MAX_TEXT_BOX_FONT_SIZE = 2880;
export const DEFAULT_TEXT_BOX_FONT_SIZE = 180;

export const MIN_TEXT_BOX_LINE_HEIGHT = 0.8;
export const MAX_TEXT_BOX_LINE_HEIGHT = 2.2;
export const DEFAULT_TEXT_BOX_LINE_HEIGHT = 1.15;

export const MIN_TEXT_BOX_LETTER_SPACING = -0.05;
export const MAX_TEXT_BOX_LETTER_SPACING = 0.4;
export const DEFAULT_TEXT_BOX_LETTER_SPACING = 0.04;

export const MIN_TEXT_BOX_OPACITY = 0.1;
export const MAX_TEXT_BOX_OPACITY = 1;
export const DEFAULT_TEXT_BOX_OPACITY = 1;

export const MIN_TEXT_BOX_ROTATION = -180;
export const MAX_TEXT_BOX_ROTATION = 180;

export const TEXT_BOX_WEIGHT_OPTIONS: ReadonlyArray<{
  value: PosterTextBoxWeight;
  label: string;
}> = [
  { value: 300, label: "Light" },
  { value: 400, label: "Regular" },
  { value: 600, label: "Semi" },
  { value: 700, label: "Bold" },
];

export function clampTextBoxCoord(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(-0.25, Math.min(1.25, value));
}

export function clampTextBoxFontSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TEXT_BOX_FONT_SIZE;
  return Math.max(
    MIN_TEXT_BOX_FONT_SIZE,
    Math.min(MAX_TEXT_BOX_FONT_SIZE, Math.round(value)),
  );
}

export function clampTextBoxRotation(value: number): number {
  if (!Number.isFinite(value)) return 0;
  let deg = value % 360;
  if (deg > 180) deg -= 360;
  if (deg < -180) deg += 360;
  return Math.round(deg * 10) / 10;
}

export function clampTextBoxLineHeight(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TEXT_BOX_LINE_HEIGHT;
  return (
    Math.round(
      Math.max(
        MIN_TEXT_BOX_LINE_HEIGHT,
        Math.min(MAX_TEXT_BOX_LINE_HEIGHT, value),
      ) * 100,
    ) / 100
  );
}

export function clampTextBoxLetterSpacing(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TEXT_BOX_LETTER_SPACING;
  return (
    Math.round(
      Math.max(
        MIN_TEXT_BOX_LETTER_SPACING,
        Math.min(MAX_TEXT_BOX_LETTER_SPACING, value),
      ) * 100,
    ) / 100
  );
}

export function clampTextBoxOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_TEXT_BOX_OPACITY;
  return (
    Math.round(
      Math.max(MIN_TEXT_BOX_OPACITY, Math.min(MAX_TEXT_BOX_OPACITY, value)) *
        100,
    ) / 100
  );
}

export function normalizeTextBoxWeight(value: unknown): PosterTextBoxWeight {
  const num = Number(value);
  if (num === 300 || num === 400 || num === 600 || num === 700) return num;
  if (num >= 650) return 700;
  if (num >= 500) return 600;
  if (num >= 350) return 400;
  if (Number.isFinite(num) && num > 0) return 300;
  return 700;
}

export function normalizeTextBoxAlign(value: unknown): PosterTextBoxAlign {
  if (value === "left" || value === "center" || value === "right") return value;
  return "center";
}

export function normalizePosterTextMode(value: unknown): PosterTextMode {
  return value === "custom" ? "custom" : "classic";
}

export function createTextBoxId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `textbox-${crypto.randomUUID()}`;
  }
  return `textbox-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createDefaultTextBox(
  existingCount = 0,
  overrides: Partial<PosterTextBox> = {},
): PosterTextBox {
  const offset = (existingCount % 5) * 0.045;
  const defaultY = Math.min(0.88, 0.78 - offset);
  return {
    id: createTextBoxId(),
    text: "New Text",
    visible: true,
    x: 0.5,
    y: defaultY,
    fontSize: DEFAULT_TEXT_BOX_FONT_SIZE,
    rotation: 0,
    fontFamily: "",
    fontWeight: 700,
    color: "",
    opacity: DEFAULT_TEXT_BOX_OPACITY,
    align: "center",
    lineHeight: DEFAULT_TEXT_BOX_LINE_HEIGHT,
    letterSpacing: DEFAULT_TEXT_BOX_LETTER_SPACING,
    uppercase: false,
    strokeEnabled: false,
    strokeWidth: DEFAULT_POSTER_TEXT_STROKE_WIDTH,
    strokeColor: "",
    ...overrides,
  };
}

export function sanitizePosterTextBox(raw: unknown): PosterTextBox | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id =
    typeof obj.id === "string" && obj.id.trim().length > 0
      ? obj.id.trim()
      : createTextBoxId();

  return {
    id,
    text: typeof obj.text === "string" ? obj.text : "",
    visible: typeof obj.visible === "boolean" ? obj.visible : true,
    x: clampTextBoxCoord(typeof obj.x === "number" ? obj.x : 0.5),
    y: clampTextBoxCoord(typeof obj.y === "number" ? obj.y : 0.78),
    fontSize: clampTextBoxFontSize(
      typeof obj.fontSize === "number"
        ? obj.fontSize
        : DEFAULT_TEXT_BOX_FONT_SIZE,
    ),
    rotation: clampTextBoxRotation(
      typeof obj.rotation === "number" ? obj.rotation : 0,
    ),
    fontFamily: typeof obj.fontFamily === "string" ? obj.fontFamily.trim() : "",
    fontWeight: normalizeTextBoxWeight(obj.fontWeight),
    color: typeof obj.color === "string" ? obj.color.trim() : "",
    opacity: clampTextBoxOpacity(
      typeof obj.opacity === "number" ? obj.opacity : DEFAULT_TEXT_BOX_OPACITY,
    ),
    align: normalizeTextBoxAlign(obj.align),
    lineHeight: clampTextBoxLineHeight(
      typeof obj.lineHeight === "number"
        ? obj.lineHeight
        : DEFAULT_TEXT_BOX_LINE_HEIGHT,
    ),
    letterSpacing: clampTextBoxLetterSpacing(
      typeof obj.letterSpacing === "number"
        ? obj.letterSpacing
        : DEFAULT_TEXT_BOX_LETTER_SPACING,
    ),
    uppercase: Boolean(obj.uppercase),
    strokeEnabled: Boolean(obj.strokeEnabled),
    strokeWidth: clampPosterTextStrokeWidth(
      typeof obj.strokeWidth === "number"
        ? obj.strokeWidth
        : DEFAULT_POSTER_TEXT_STROKE_WIDTH,
    ),
    strokeColor:
      typeof obj.strokeColor === "string" ? obj.strokeColor.trim() : "",
  };
}

export function sanitizePosterTextBoxes(raw: unknown): PosterTextBox[] {
  if (!Array.isArray(raw)) return [];
  const result: PosterTextBox[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    const clean = sanitizePosterTextBox(item);
    if (!clean) continue;
    let id = clean.id;
    while (seenIds.has(id)) {
      id = createTextBoxId();
    }
    seenIds.add(id);
    result.push(id === clean.id ? clean : { ...clean, id });
  }
  return result;
}

export function resolveTextBoxFontStack(
  fontFamily: string,
  quote: '"' | "'" = '"',
): string {
  const family = fontFamily.trim();
  if (!family) {
    return `${quote}Open Sans${quote}, sans-serif`;
  }
  return `${quote}${family}${quote}, ${quote}Open Sans${quote}, sans-serif`;
}

export function resolveTextBoxDisplayText(box: Pick<PosterTextBox, "text" | "uppercase">): string {
  return box.uppercase ? box.text.toUpperCase() : box.text;
}

export function resolveTextBoxColor(
  boxColor: string,
  themeTextColor?: string,
): string {
  const trimmed = boxColor.trim();
  if (trimmed) return trimmed;
  return themeTextColor?.trim() || "#111111";
}

export function resolveTextBoxStrokeColor(
  strokeColor: string,
  themeBgColor?: string,
): string {
  return resolvePosterTextStrokeColor(strokeColor, themeBgColor);
}

export function getTextBoxSummaryTitle(box: PosterTextBox, index: number): string {
  const firstLine = box.text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (firstLine) {
    return firstLine.length > 32 ? `${firstLine.slice(0, 31)}…` : firstLine;
  }
  return `Text Box ${index + 1}`;
}

export {
  DEFAULT_POSTER_TEXT_STROKE_WIDTH,
  MAX_POSTER_TEXT_STROKE_WIDTH,
  MIN_POSTER_TEXT_STROKE_WIDTH,
  TEXT_DIMENSION_REFERENCE_PX,
  clampPosterTextStrokeWidth,
  posterTextStrokeWidthToEm,
};
