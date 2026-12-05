import { normalizeHexColor, withAlpha } from "@/shared/utils/color";

export type OverlayGradientEdgeKey = "top" | "bottom";
export type OverlayGradientStopKey = "start" | "middle" | "end";

export interface EdgeGradientConfig {
  enabled: boolean;
  /** Empty string means Auto (active theme's ui.bg); otherwise normalized #RRGGBB. */
  color: string;
  /** 0..100 (% inward from edge). Transparent before start, solid between start and middle. */
  start: number;
  /** start..100 (% inward from edge). Solid ends here and fades linearly to end. */
  middle: number;
  /** middle..100 (% inward from edge). Transparent from end to 100%. */
  end: number;
}

export interface OverlayGradientsConfig {
  top: EdgeGradientConfig;
  bottom: EdgeGradientConfig;
}

export const DEFAULT_EDGE_GRADIENT: EdgeGradientConfig = {
  enabled: true,
  color: "",
  start: 0,
  middle: 0,
  end: 25,
};

export const DEFAULT_OVERLAY_GRADIENTS: OverlayGradientsConfig = {
  top: { ...DEFAULT_EDGE_GRADIENT },
  bottom: { ...DEFAULT_EDGE_GRADIENT },
};

function clampPercent(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

export function cloneEdgeGradient(edge: EdgeGradientConfig): EdgeGradientConfig {
  return {
    enabled: Boolean(edge.enabled),
    color: edge.color,
    start: edge.start,
    middle: edge.middle,
    end: edge.end,
  };
}

export function cloneOverlayGradients(
  config: OverlayGradientsConfig,
): OverlayGradientsConfig {
  return {
    top: cloneEdgeGradient(config.top),
    bottom: cloneEdgeGradient(config.bottom),
  };
}

export function normalizeEdgeGradient(
  raw: unknown,
  fallback: EdgeGradientConfig = DEFAULT_EDGE_GRADIENT,
): EdgeGradientConfig {
  if (!raw || typeof raw !== "object") {
    return cloneEdgeGradient(fallback);
  }
  const obj = raw as Record<string, unknown>;
  const enabled =
    typeof obj.enabled === "boolean" ? obj.enabled : fallback.enabled;
  const rawColor = typeof obj.color === "string" ? obj.color.trim() : "";
  const color = rawColor ? normalizeHexColor(rawColor) || "" : "";

  const start = clampPercent(obj.start, fallback.start);
  const rawMiddle = clampPercent(obj.middle, fallback.middle);
  const rawEnd = clampPercent(obj.end, fallback.end);

  const middle = Math.max(start, rawMiddle);
  const end = Math.max(middle, rawEnd);

  return { enabled, color, start, middle, end };
}

export function normalizeOverlayGradients(
  raw: unknown,
): OverlayGradientsConfig {
  if (!raw || typeof raw !== "object") {
    return cloneOverlayGradients(DEFAULT_OVERLAY_GRADIENTS);
  }
  const obj = raw as Record<string, unknown>;
  return {
    top: normalizeEdgeGradient(obj.top, DEFAULT_OVERLAY_GRADIENTS.top),
    bottom: normalizeEdgeGradient(obj.bottom, DEFAULT_OVERLAY_GRADIENTS.bottom),
  };
}

/**
 * Updates one stop (start, middle, or end) while smoothly maintaining
 * 0 <= start <= middle <= end <= 100.
 */
export function updateEdgeGradientStop(
  edge: EdgeGradientConfig,
  stopKey: OverlayGradientStopKey,
  nextValue: number,
): EdgeGradientConfig {
  const clamped = clampPercent(nextValue, edge[stopKey]);

  if (stopKey === "start") {
    const start = clamped;
    const middle = Math.max(edge.middle, start);
    const end = Math.max(edge.end, middle);
    return { ...edge, start, middle, end };
  }

  if (stopKey === "middle") {
    const middle = clamped;
    const start = Math.min(edge.start, middle);
    const end = Math.max(edge.end, middle);
    return { ...edge, start, middle, end };
  }

  const end = clamped;
  const middle = Math.min(edge.middle, end);
  const start = Math.min(edge.start, middle);
  return { ...edge, start, middle, end };
}

export function resolveEdgeGradientColor(
  edge: EdgeGradientConfig,
  fallbackColor: string,
): string {
  return (
    normalizeHexColor(edge.color) ||
    normalizeHexColor(fallbackColor) ||
    "#ffffff"
  );
}

export function isEdgeGradientDefault(edge: EdgeGradientConfig): boolean {
  return (
    edge.enabled === DEFAULT_EDGE_GRADIENT.enabled &&
    (normalizeHexColor(edge.color) || "") === "" &&
    edge.start === DEFAULT_EDGE_GRADIENT.start &&
    edge.middle === DEFAULT_EDGE_GRADIENT.middle &&
    edge.end === DEFAULT_EDGE_GRADIENT.end
  );
}

export function areEdgeGradientsEqual(
  a: EdgeGradientConfig,
  b: EdgeGradientConfig,
): boolean {
  return (
    a.enabled === b.enabled &&
    (normalizeHexColor(a.color) || "") === (normalizeHexColor(b.color) || "") &&
    a.start === b.start &&
    a.middle === b.middle &&
    a.end === b.end
  );
}

export function areOverlayGradientsEqual(
  a: OverlayGradientsConfig,
  b: OverlayGradientsConfig,
): boolean {
  return (
    areEdgeGradientsEqual(a.top, b.top) &&
    areEdgeGradientsEqual(a.bottom, b.bottom)
  );
}

/**
 * Builds the CSS linear-gradient string for a single overlay edge across the
 * full poster height (0% = this edge, 100% = opposite edge), accounting for
 * optional bleed bands when bleed preview is active.
 */
export function buildEdgeCssGradient(
  edge: EdgeGradientConfig,
  fallbackColor: string,
  direction: "to bottom" | "to top" | "to right",
  bleedRatioY: number = 0,
): string | null {
  if (!edge.enabled || edge.end <= edge.start) {
    return null;
  }

  const resolvedColor = resolveEdgeGradientColor(edge, fallbackColor);
  const solid = withAlpha(resolvedColor, 1);
  const transparent = withAlpha(resolvedColor, 0);

  const hasBleed =
    direction !== "to right" &&
    Number.isFinite(bleedRatioY) &&
    bleedRatioY > 0;
  const bleedPct = hasBleed ? (bleedRatioY / (1 + 2 * bleedRatioY)) * 100 : 0;
  const trimSpanPct = 100 - 2 * bleedPct;
  const mapPct = (trimPct: number) =>
    Number((bleedPct + (trimPct / 100) * trimSpanPct).toFixed(3));

  const startPct = hasBleed && edge.start === 0 ? 0 : mapPct(edge.start);
  const middlePct = mapPct(edge.middle);
  const endPct = mapPct(edge.end);

  const stops: string[] = [];
  if (startPct > 0) {
    stops.push(`${transparent} 0%`);
    stops.push(`${transparent} ${startPct}%`);
  }
  stops.push(`${solid} ${startPct}%`);
  if (middlePct > startPct) {
    stops.push(`${solid} ${middlePct}%`);
  }
  stops.push(`${transparent} ${endPct}%`);
  if (endPct < 100) {
    stops.push(`${transparent} 100%`);
  }

  return `linear-gradient(${direction}, ${stops.join(", ")})`;
}
