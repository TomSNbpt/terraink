import { formatCoordinates } from "@/shared/geo/posterBounds";
import type { Coordinate } from "@/shared/geo/types";
import {
  TEXT_DIMENSION_REFERENCE_PX,
  CITY_FONT_BASE_PX,
  COUNTRY_FONT_BASE_PX,
  COORDS_FONT_BASE_PX,
  formatCityLabel,
  computeCityFontScale,
  computePosterTextLayout,
  posterTextStrokeWidthToEm,
  resolvePosterTextStrokeColor,
  resolvePosterTextVisibility,
  type PosterTextPosition,
  type PosterTextStroke,
  type PosterTextVisibility,
} from "@/features/poster/domain/textLayout";
import type { TrimRect } from "@/features/layout/domain/bleed";

export function drawPosterText(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: { ui?: { text?: string; bg?: string }; map?: { land?: string } },
  center: Coordinate,
  city: string,
  country: string,
  fontFamily: string | undefined,
  showPosterText: boolean,
  _showOverlay: boolean,
  _includeCredits: boolean = false,
  trimRect?: TrimRect,
  textVisibility?: Partial<PosterTextVisibility>,
  textPosition?: Partial<PosterTextPosition>,
  textScale?: number,
  textStroke?: Partial<PosterTextStroke>,
): void {
  const layout = computePosterTextLayout(
    resolvePosterTextVisibility(showPosterText, textVisibility),
    textPosition,
    textScale,
  );
  if (!layout.hasAnyText) return;

  const tx = trimRect?.x ?? 0;
  const ty = trimRect?.y ?? 0;
  const tw = trimRect?.width ?? width;
  const th = trimRect?.height ?? height;

  const textColor = theme.ui?.text || "#111111";
  const titleFontFamily = fontFamily
    ? `"${fontFamily}", "Space Grotesk", sans-serif`
    : '"Space Grotesk", sans-serif';
  const bodyFontFamily = fontFamily
    ? `"${fontFamily}", "IBM Plex Mono", monospace`
    : '"IBM Plex Mono", monospace';

  const dimScale = Math.max(
    0.45,
    Math.min(tw, th) / TEXT_DIMENSION_REFERENCE_PX,
  );

  const cityLabel = formatCityLabel(city);
  const cityFontSize =
    CITY_FONT_BASE_PX *
    dimScale *
    computeCityFontScale(city) *
    layout.fontScale;

  const countryFontSize = COUNTRY_FONT_BASE_PX * dimScale * layout.fontScale;
  const coordinateFontSize = COORDS_FONT_BASE_PX * dimScale * layout.fontScale;
  const centerX = tx + tw * 0.5;
  const cityY = ty + th * layout.cityYRatio;
  const lineY = ty + th * layout.dividerYRatio;
  const countryY = ty + th * layout.countryYRatio;
  const coordinatesY = ty + th * layout.coordsYRatio;

  const strokeActive = Boolean(textStroke?.enabled);
  const strokeEm = strokeActive
    ? posterTextStrokeWidthToEm(textStroke?.width)
    : 0;
  const strokeColor = strokeActive
    ? resolvePosterTextStrokeColor(textStroke?.color, theme.ui?.bg)
    : "";

  const drawTextLine = (
    text: string,
    x: number,
    y: number,
    font: string,
    fontSize: number,
    alpha: number = 1,
  ) => {
    if (!text) return;
    if (strokeActive && alpha < 1 && typeof document !== "undefined") {
      // Composite semi-transparent stroked text in an isolated layer so the
      // inner half of the stroke does not bleed through the fill.
      ctx.save();
      ctx.font = font;
      const strokePx = fontSize * strokeEm;
      const metrics = ctx.measureText(text);
      const pad = Math.ceil(strokePx * 2 + fontSize * 0.5);
      const offW = Math.max(1, Math.ceil(metrics.width + pad * 2));
      const offH = Math.max(1, Math.ceil(fontSize * 2.2 + pad * 2));
      const off = document.createElement("canvas");
      off.width = offW;
      off.height = offH;
      const offCtx = off.getContext("2d");
      if (offCtx) {
        offCtx.font = font;
        offCtx.textAlign = "center";
        offCtx.textBaseline = "middle";
        offCtx.strokeStyle = strokeColor;
        offCtx.lineWidth = strokePx;
        offCtx.lineJoin = "round";
        offCtx.miterLimit = 2;
        offCtx.strokeText(text, offW / 2, offH / 2);
        offCtx.fillStyle = textColor;
        offCtx.fillText(text, offW / 2, offH / 2);
        ctx.globalAlpha = alpha;
        ctx.drawImage(off, x - offW / 2, y - offH / 2);
        ctx.restore();
        return;
      }
      ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = font;
    ctx.fillStyle = textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (strokeActive) {
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = fontSize * strokeEm;
      ctx.lineJoin = "round";
      ctx.miterLimit = 2;
      ctx.strokeText(text, x, y);
    }
    ctx.fillText(text, x, y);
    ctx.restore();
  };

  if (layout.showCity) {
    drawTextLine(
      cityLabel,
      centerX,
      cityY,
      `700 ${cityFontSize}px ${titleFontFamily}`,
      cityFontSize,
    );
  }

  if (layout.showDivider) {
    ctx.save();
    ctx.strokeStyle = textColor;
    ctx.lineWidth = 3 * dimScale * Math.sqrt(layout.fontScale);
    ctx.beginPath();
    ctx.moveTo(tx + tw * 0.4, lineY);
    ctx.lineTo(tx + tw * 0.6, lineY);
    ctx.stroke();
    ctx.restore();
  }

  if (layout.showCountry) {
    drawTextLine(
      country.toUpperCase(),
      centerX,
      countryY,
      `300 ${countryFontSize}px ${titleFontFamily}`,
      countryFontSize,
    );
  }

  if (layout.showCoords) {
    drawTextLine(
      formatCoordinates(center.lat, center.lon),
      centerX,
      coordinatesY,
      `400 ${coordinateFontSize}px ${bodyFontFamily}`,
      coordinateFontSize,
      0.75,
    );
  }
}
