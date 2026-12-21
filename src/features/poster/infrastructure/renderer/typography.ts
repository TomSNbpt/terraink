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
import {
  resolveTextBoxColor,
  resolveTextBoxDisplayText,
  resolveTextBoxFontStack,
  resolveTextBoxStrokeColor,
  type PosterTextBox,
  type PosterTextBoxAlign,
} from "@/features/poster/domain/textBoxes";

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
    ? `"${fontFamily}", "Open Sans", sans-serif`
    : '"Open Sans", sans-serif';
  const bodyFontFamily = fontFamily
    ? `"${fontFamily}", "Open Sans", sans-serif`
    : '"Open Sans", sans-serif';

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

function measureLineWithSpacing(
  ctx: CanvasRenderingContext2D,
  line: string,
  letterSpacingPx: number,
): number {
  if (!line) return 0;
  if (Math.abs(letterSpacingPx) < 0.01 || line.length <= 1) {
    return ctx.measureText(line).width;
  }
  const chars = Array.from(line);
  let width = 0;
  for (const ch of chars) {
    width += ctx.measureText(ch).width;
  }
  return width + (chars.length - 1) * letterSpacingPx;
}

function renderLineWithSpacing(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  y: number,
  align: PosterTextBoxAlign,
  letterSpacingPx: number,
  mode: "stroke" | "fill",
): void {
  if (!line) return;
  if (Math.abs(letterSpacingPx) < 0.01 || line.length <= 1) {
    ctx.textAlign = align;
    if (mode === "stroke") {
      ctx.strokeText(line, x, y);
    } else {
      ctx.fillText(line, x, y);
    }
    return;
  }

  const lineWidth = measureLineWithSpacing(ctx, line, letterSpacingPx);
  let cursorX = x;
  if (align === "center") {
    cursorX = x - lineWidth / 2;
  } else if (align === "right") {
    cursorX = x - lineWidth;
  }

  ctx.textAlign = "left";
  for (const ch of Array.from(line)) {
    if (mode === "stroke") {
      ctx.strokeText(ch, cursorX, y);
    } else {
      ctx.fillText(ch, cursorX, y);
    }
    cursorX += ctx.measureText(ch).width + letterSpacingPx;
  }
}

export function drawPosterTextBoxes(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: { ui?: { text?: string; bg?: string } },
  textBoxes: PosterTextBox[],
  trimRect?: TrimRect,
): void {
  if (!textBoxes || textBoxes.length === 0) return;

  const tx = trimRect?.x ?? 0;
  const ty = trimRect?.y ?? 0;
  const tw = trimRect?.width ?? width;
  const th = trimRect?.height ?? height;

  const dimScale = Math.max(
    0.45,
    Math.min(tw, th) / TEXT_DIMENSION_REFERENCE_PX,
  );

  for (const box of textBoxes) {
    if (!box.visible) continue;
    const displayText = resolveTextBoxDisplayText(box);
    const lines = displayText.split(/\r?\n/);
    if (lines.every((line) => line.length === 0)) continue;

    const fontSizePx = box.fontSize * dimScale;
    const fontStack = resolveTextBoxFontStack(box.fontFamily, '"');
    const font = `${box.fontWeight} ${fontSizePx}px ${fontStack}`;
    const fillColor = resolveTextBoxColor(box.color, theme.ui?.text);
    const strokeActive = Boolean(box.strokeEnabled);
    const strokeEm = strokeActive
      ? posterTextStrokeWidthToEm(box.strokeWidth)
      : 0;
    const strokePx = strokeActive ? fontSizePx * strokeEm : 0;
    const strokeColor = strokeActive
      ? resolveTextBoxStrokeColor(box.strokeColor, theme.ui?.bg)
      : "";
    const letterSpacingPx = box.letterSpacing * fontSizePx;
    const lineStep = fontSizePx * box.lineHeight;
    const totalHeight = (lines.length - 1) * lineStep;

    ctx.save();
    ctx.font = font;
    let maxLineWidth = 0;
    for (const line of lines) {
      const w = measureLineWithSpacing(ctx, line, letterSpacingPx);
      if (w > maxLineWidth) maxLineWidth = w;
    }
    ctx.restore();

    const anchorX =
      box.align === "left"
        ? -maxLineWidth / 2
        : box.align === "right"
          ? maxLineWidth / 2
          : 0;

    const cx = tx + tw * box.x;
    const cy = ty + th * box.y;
    const rad = (box.rotation * Math.PI) / 180;
    const alpha = Math.max(0, Math.min(1, box.opacity));

    const drawBlock = (
      targetCtx: CanvasRenderingContext2D,
      originX: number,
      originY: number,
    ) => {
      targetCtx.font = font;
      targetCtx.textBaseline = "middle";

      if (strokeActive && strokePx > 0) {
        targetCtx.strokeStyle = strokeColor;
        targetCtx.lineWidth = strokePx;
        targetCtx.lineJoin = "round";
        targetCtx.miterLimit = 2;
        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i];
          if (!line) continue;
          const lineY = originY - totalHeight / 2 + i * lineStep;
          renderLineWithSpacing(
            targetCtx,
            line,
            originX + anchorX,
            lineY,
            box.align,
            letterSpacingPx,
            "stroke",
          );
        }
      }

      targetCtx.fillStyle = fillColor;
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line) continue;
        const lineY = originY - totalHeight / 2 + i * lineStep;
        renderLineWithSpacing(
          targetCtx,
          line,
          originX + anchorX,
          lineY,
          box.align,
          letterSpacingPx,
          "fill",
        );
      }
    };

    if (strokeActive && alpha < 0.999 && typeof document !== "undefined") {
      const pad = Math.ceil(strokePx * 2 + fontSizePx * 0.6);
      const offW = Math.max(1, Math.ceil(maxLineWidth + pad * 2));
      const offH = Math.max(1, Math.ceil(totalHeight + fontSizePx * 2.2 + pad * 2));
      if (offW <= 12000 && offH <= 12000) {
        const off = document.createElement("canvas");
        off.width = offW;
        off.height = offH;
        const offCtx = off.getContext("2d");
        if (offCtx) {
          drawBlock(offCtx, offW / 2, offH / 2);
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(rad);
          ctx.globalAlpha = alpha;
          ctx.drawImage(off, -offW / 2, -offH / 2);
          ctx.restore();
          continue;
        }
      }
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rad);
    ctx.globalAlpha = alpha;
    drawBlock(ctx, 0, 0);
    ctx.restore();
  }
}
