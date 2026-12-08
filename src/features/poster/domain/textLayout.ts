/**
 * Shared poster text layout constants and pure helpers used by both the live
 * preview overlay and the export canvas renderer.
 */
import { normalizeHexColor, parseHex } from "@/shared/utils/color";
export const TEXT_DIMENSION_REFERENCE_PX = 3600;

export const TEXT_CITY_Y_RATIO = 0.845;
export const TEXT_DIVIDER_Y_RATIO = 0.875;
export const TEXT_COUNTRY_Y_RATIO = 0.9;
export const TEXT_COORDS_Y_RATIO = 0.93;

const TEXT_CITY_SOLO_Y_RATIO = 0.91;
const TEXT_COUNTRY_BOTTOM_Y_RATIO = 0.926;
const TEXT_DIVIDER_ABOVE_GAP = 0.03;
const TEXT_DIVIDER_BELOW_GAP = 0.025;
const TEXT_COUNTRY_COORDS_GAP = 0.03;
const TEXT_TOP_ANCHOR_WITH_CITY = 0.075;
const TEXT_TOP_ANCHOR_NO_CITY = 0.055;

export const DEFAULT_POSTER_TEXT_POSITION_Y = 0;

export const MIN_POSTER_TEXT_SCALE = 50;
export const MAX_POSTER_TEXT_SCALE = 200;
export const DEFAULT_POSTER_TEXT_SCALE = 100;

export const MIN_POSTER_TEXT_STROKE_WIDTH = 1;
export const MAX_POSTER_TEXT_STROKE_WIDTH = 10;
export const DEFAULT_POSTER_TEXT_STROKE_WIDTH = 3;
export const POSTER_TEXT_STROKE_EM_PER_UNIT = 0.022;

export function clampPosterTextPositionY(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_POSTER_TEXT_POSITION_Y;
  return Math.round(Math.min(100, Math.max(0, num)));
}

export function clampPosterTextScale(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_POSTER_TEXT_SCALE;
  return Math.round(
    Math.min(MAX_POSTER_TEXT_SCALE, Math.max(MIN_POSTER_TEXT_SCALE, num)),
  );
}

export function clampPosterTextStrokeWidth(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_POSTER_TEXT_STROKE_WIDTH;
  const clamped = Math.min(
    MAX_POSTER_TEXT_STROKE_WIDTH,
    Math.max(MIN_POSTER_TEXT_STROKE_WIDTH, num),
  );
  return Math.round(clamped * 2) / 2;
}

export function resolvePosterTextStrokeColor(
  customColor: string | undefined,
  fallbackBgColor: string | undefined,
): string {
  return (
    normalizeHexColor(customColor) ||
    normalizeHexColor(fallbackBgColor) ||
    "#000000"
  );
}

export function posterTextStrokeWidthToEm(strokeWidth: unknown): number {
  return clampPosterTextStrokeWidth(strokeWidth) * POSTER_TEXT_STROKE_EM_PER_UNIT;
}

export interface PosterTextVisibility {
  showCity: boolean;
  showCountry: boolean;
  showCoords: boolean;
}

export interface PosterTextPosition {
  enabled: boolean;
  /** Vertical placement from bottom (0) to top (100), matching elevation profile. */
  positionY: number;
}

export interface PosterTextStroke {
  enabled: boolean;
  width: number;
  color: string;
}

export interface ResolvedPosterTextLayout {
  hasAnyText: boolean;
  showCity: boolean;
  showDivider: boolean;
  showCountry: boolean;
  showCoords: boolean;
  fontScale: number;
  cityYRatio: number;
  dividerYRatio: number;
  countryYRatio: number;
  coordsYRatio: number;
}

export function resolvePosterTextVisibility(
  showPosterText: boolean,
  visibility?: Partial<PosterTextVisibility>,
): PosterTextVisibility {
  const showCity =
    typeof visibility?.showCity === "boolean"
      ? visibility.showCity
      : showPosterText;
  const showCountry =
    typeof visibility?.showCountry === "boolean"
      ? visibility.showCountry
      : showPosterText;
  const showCoords =
    typeof visibility?.showCoords === "boolean"
      ? visibility.showCoords
      : showPosterText;
  return { showCity, showCountry, showCoords };
}

/**
 * Computes vertical positions for enabled poster text elements, closing gaps
 * when individual lines are hidden, scaling spacing proportionally with font
 * scale, showing the horizontal divider only when text appears both above
 * (City) and below it, and shifting the block vertically from bottom (0%) to
 * top (100%) when custom vertical positioning is enabled.
 */
export function computePosterTextLayout(
  visibility: PosterTextVisibility,
  position?: Partial<PosterTextPosition>,
  scalePercent?: number,
): ResolvedPosterTextLayout {
  const { showCity, showCountry, showCoords } = visibility;
  const hasAnyText = showCity || showCountry || showCoords;
  const showDivider = showCity && (showCountry || showCoords);
  const fontScale = clampPosterTextScale(scalePercent) / 100;

  const dividerAboveGap = TEXT_DIVIDER_ABOVE_GAP * fontScale;
  const dividerBelowGap = TEXT_DIVIDER_BELOW_GAP * fontScale;
  const countryCoordsGap = TEXT_COUNTRY_COORDS_GAP * fontScale;

  let cityYRatio = TEXT_CITY_Y_RATIO;
  let dividerYRatio = TEXT_DIVIDER_Y_RATIO;
  let countryYRatio = TEXT_COUNTRY_Y_RATIO;
  let coordsYRatio = TEXT_COORDS_Y_RATIO;

  if (showCity && showCountry && showCoords) {
    coordsYRatio = TEXT_COORDS_Y_RATIO;
    countryYRatio = coordsYRatio - countryCoordsGap;
    dividerYRatio = countryYRatio - dividerBelowGap;
    cityYRatio = dividerYRatio - dividerAboveGap;
  } else if (showCity && showCountry && !showCoords) {
    countryYRatio = TEXT_COUNTRY_BOTTOM_Y_RATIO;
    dividerYRatio = countryYRatio - dividerBelowGap;
    cityYRatio = dividerYRatio - dividerAboveGap;
  } else if (showCity && !showCountry && showCoords) {
    coordsYRatio = TEXT_COORDS_Y_RATIO;
    dividerYRatio = coordsYRatio - dividerBelowGap;
    cityYRatio = dividerYRatio - dividerAboveGap;
  } else if (!showCity && showCountry && showCoords) {
    coordsYRatio = TEXT_COORDS_Y_RATIO;
    countryYRatio = coordsYRatio - countryCoordsGap;
  } else if (showCity) {
    cityYRatio =
      TEXT_CITY_SOLO_Y_RATIO - Math.max(0, fontScale - 1) * 0.015;
  } else if (showCountry) {
    countryYRatio = TEXT_COUNTRY_BOTTOM_Y_RATIO;
  } else if (showCoords) {
    coordsYRatio = TEXT_COORDS_Y_RATIO;
  }

  if (hasAnyText && position?.enabled) {
    const topElementY = showCity
      ? cityYRatio
      : showCountry
        ? countryYRatio
        : coordsYRatio;
    const baseTopAnchor = showCity
      ? TEXT_TOP_ANCHOR_WITH_CITY
      : TEXT_TOP_ANCHOR_NO_CITY;
    const topAnchor = baseTopAnchor * Math.max(1, 0.55 + 0.45 * fontScale);
    const posRatio = clampPosterTextPositionY(position.positionY) / 100;
    const deltaY = -posRatio * Math.max(0, topElementY - topAnchor);
    cityYRatio += deltaY;
    dividerYRatio += deltaY;
    countryYRatio += deltaY;
    coordsYRatio += deltaY;
  }

  return {
    hasAnyText,
    showCity,
    showDivider,
    showCountry,
    showCoords,
    fontScale,
    cityYRatio,
    dividerYRatio,
    countryYRatio,
    coordsYRatio,
  };
}

/** Margin from the edges for attribution/credits. */
export const TEXT_EDGE_MARGIN_RATIO = 0.02;

/** City text scales down when labels get long. */
export const CITY_TEXT_SHRINK_THRESHOLD = 10;

export const CITY_FONT_BASE_PX = 250;
export const CITY_FONT_MIN_PX = 110;
export const COUNTRY_FONT_BASE_PX = 92;
export const COORDS_FONT_BASE_PX = 58;
export const ATTRIBUTION_FONT_BASE_PX = 50;

export function isLatinScript(text: string | undefined | null): boolean {
  if (!text) {
    return true;
  }

  let latinCount = 0;
  let alphaCount = 0;

  for (const char of text) {
    if (/[A-Za-z\u00C0-\u024F]/.test(char)) {
      latinCount += 1;
      alphaCount += 1;
    } else if (/\p{L}/u.test(char)) {
      alphaCount += 1;
    }
  }

  if (alphaCount === 0) {
    return true;
  }

  return latinCount / alphaCount > 0.8;
}

export function formatCityLabel(city: string): string {
  return isLatinScript(city) ? city.toUpperCase().split("").join("  ") : city;
}

/**
 * Returns a multiplier (≤1) to shrink the city font for long names.
 * Callers apply it to their own base font size.
 */
export function computeCityFontScale(city: string): number {
  const len = Math.max(city.length, 1);
  if (len <= CITY_TEXT_SHRINK_THRESHOLD) {
    return 1;
  }
  return Math.max(
    CITY_FONT_MIN_PX / CITY_FONT_BASE_PX,
    CITY_TEXT_SHRINK_THRESHOLD / len,
  );
}

/**
 * Determines the correct attribution text colour.
 * When markers are shown the text colour is used directly;
 * otherwise a light/dark safe colour is derived from the land luminance.
 */
export function computeAttributionColor(
  textColor: string,
  landHex: string,
  showOverlay: boolean,
): string {
  if (showOverlay) {
    return textColor;
  }
  const landRgb = parseHex(landHex);
  const luma = landRgb
    ? (0.2126 * landRgb.r + 0.7152 * landRgb.g + 0.0722 * landRgb.b) / 255
    : 0.5;
  return luma < 0.52 ? "#f5faff" : "#0e1822";
}
