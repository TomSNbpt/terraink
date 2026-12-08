import type { TrimRect } from "@/features/layout/domain/bleed";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import type { Route } from "@/features/routes/domain/types";
import {
  computeElevationProfileLayout,
  resolveElevationProfileColors,
  type ElevationProfileConfig,
  type ElevationProfileData,
} from "@/features/poster/domain/elevationProfile";

function fmt(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Renders the elevation profile onto a 2D Canvas (used by PNG, PDF, and Layered SVG exports)
 * using the exact same layout calculations as the live React preview.
 */
export function drawElevationProfileOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  config: ElevationProfileConfig,
  data: ElevationProfileData,
  theme: ResolvedTheme,
  fontFamily: string,
  primaryRoute?: Route | null,
  trimRect?: TrimRect,
): void {
  const layout = computeElevationProfileLayout(
    width,
    height,
    config,
    data,
    trimRect,
  );
  if (layout.curvePoints.length < 2) return;

  const { fillColor, lineColor, textColor, dotFillColor } =
    resolveElevationProfileColors(config, theme, primaryRoute);

  const labelFont = fontFamily
    ? `"${fontFamily}", "Space Grotesk", sans-serif`
    : '"Space Grotesk", sans-serif';
  const monoFont = fontFamily
    ? `"${fontFamily}", "IBM Plex Mono", monospace`
    : '"IBM Plex Mono", monospace';

  ctx.save();

  // 1. Axis gridlines & Y-axis ticks
  if (config.showAxis) {
    ctx.strokeStyle = textColor;
    ctx.lineWidth = layout.axisStrokeWidth;
    ctx.font = `500 ${layout.tickFontSize}px ${monoFont}`;
    ctx.fillStyle = textColor;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";

    layout.ticks.forEach((tick, idx) => {
      ctx.save();
      ctx.globalAlpha = idx === 0 ? 0.45 : 0.14;
      ctx.beginPath();
      ctx.moveTo(layout.plotX, tick.y);
      ctx.lineTo(layout.plotX + layout.plotWidth, tick.y);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.fillText(tick.label, layout.plotX - layout.tickFontSize * 0.55, tick.y);
      ctx.restore();
    });

    ctx.save();
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(layout.plotX, layout.plotY);
    ctx.lineTo(layout.plotX, layout.baselineY);
    ctx.stroke();
    ctx.restore();
  }

  // 2. Filled silhouette polygon
  const firstPt = layout.curvePoints[0]!;
  const lastPt = layout.curvePoints[layout.curvePoints.length - 1]!;
  ctx.save();
  ctx.fillStyle = fillColor;
  ctx.globalAlpha = config.fillOpacity;
  ctx.beginPath();
  ctx.moveTo(firstPt.x, firstPt.y);
  for (let i = 1; i < layout.curvePoints.length; i += 1) {
    const pt = layout.curvePoints[i]!;
    ctx.lineTo(pt.x, pt.y);
  }
  ctx.lineTo(lastPt.x, layout.baselineY);
  ctx.lineTo(firstPt.x, layout.baselineY);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 3. Baseline stroke
  ctx.save();
  ctx.strokeStyle = lineColor;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = layout.axisStrokeWidth * 1.15;
  ctx.beginPath();
  ctx.moveTo(layout.plotX, layout.baselineY);
  ctx.lineTo(layout.plotX + layout.plotWidth, layout.baselineY);
  ctx.stroke();
  ctx.restore();

  // 4. Crisp top elevation line
  ctx.save();
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = layout.lineStrokeWidth;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(firstPt.x, firstPt.y);
  for (let i = 1; i < layout.curvePoints.length; i += 1) {
    const pt = layout.curvePoints[i]!;
    ctx.lineTo(pt.x, pt.y);
  }
  ctx.stroke();
  ctx.restore();

  // 5. Mile / km marker dots
  if (config.showMileDots && layout.dotPoints.length > 0) {
    ctx.save();
    ctx.fillStyle = dotFillColor;
    ctx.strokeStyle = lineColor;
    ctx.lineWidth = Math.max(1, layout.lineStrokeWidth * 0.65);
    for (const dot of layout.dotPoints) {
      ctx.beginPath();
      ctx.arc(dot.x, dot.y, layout.dotRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 6. Start & Finish elevation callouts
  if (config.showStartFinish) {
    ctx.fillStyle = textColor;
    ctx.textBaseline = "alphabetic";

    // Start
    ctx.textAlign = "left";
    ctx.save();
    ctx.globalAlpha = 0.82;
    ctx.font = `600 ${layout.labelFontSize}px ${labelFont}`;
    ctx.fillText(layout.startLabel, layout.plotX, layout.footerTopY);
    ctx.restore();

    ctx.font = `700 ${layout.valueFontSize}px ${labelFont}`;
    ctx.fillText(layout.startValue, layout.plotX, layout.footerSubY);

    // Finish
    ctx.textAlign = "right";
    ctx.save();
    ctx.globalAlpha = 0.82;
    ctx.font = `600 ${layout.labelFontSize}px ${labelFont}`;
    ctx.fillText(
      layout.finishLabel,
      layout.plotX + layout.plotWidth,
      layout.footerTopY,
    );
    ctx.restore();

    ctx.font = `700 ${layout.valueFontSize}px ${labelFont}`;
    ctx.fillText(
      layout.finishValue,
      layout.plotX + layout.plotWidth,
      layout.footerSubY,
    );
  }

  // 7. Total elevation gain & max elevation stats (aligned with Start & Finish rows)
  if (config.showStats) {
    ctx.fillStyle = textColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";

    // Total Gain
    ctx.save();
    ctx.globalAlpha = 0.82;
    ctx.font = `600 ${layout.labelFontSize}px ${labelFont}`;
    ctx.fillText(layout.gainLabel, layout.gainCenterX, layout.footerTopY);
    ctx.restore();

    ctx.font = `700 ${layout.valueFontSize}px ${labelFont}`;
    ctx.fillText(layout.gainValue, layout.gainCenterX, layout.footerSubY);

    // Max Elevation
    ctx.save();
    ctx.globalAlpha = 0.82;
    ctx.font = `600 ${layout.labelFontSize}px ${labelFont}`;
    ctx.fillText(layout.maxLabel, layout.maxCenterX, layout.footerTopY);
    ctx.restore();

    ctx.font = `700 ${layout.valueFontSize}px ${labelFont}`;
    ctx.fillText(layout.maxValue, layout.maxCenterX, layout.footerSubY);
  }

  ctx.restore();
}

/**
 * Generates native editable SVG layer markup for Vector SVG export.
 */
export function buildElevationProfileSvgGroup(
  width: number,
  height: number,
  config: ElevationProfileConfig,
  data: ElevationProfileData,
  theme: ResolvedTheme,
  fontFamily: string,
  primaryRoute?: Route | null,
  trimRect?: TrimRect,
): string | null {
  const layout = computeElevationProfileLayout(
    width,
    height,
    config,
    data,
    trimRect,
  );
  if (layout.curvePoints.length < 2) return null;

  const { fillColor, lineColor, textColor, dotFillColor } =
    resolveElevationProfileColors(config, theme, primaryRoute);

  const labelFont = fontFamily
    ? `'${fontFamily}', 'Space Grotesk', sans-serif`
    : "'Space Grotesk', sans-serif";
  const monoFont = fontFamily
    ? `'${fontFamily}', 'IBM Plex Mono', monospace`
    : "'IBM Plex Mono', monospace";

  const elements: string[] = [];

  if (config.showAxis) {
    layout.ticks.forEach((tick, idx) => {
      elements.push(
        `  <line x1="${fmt(layout.plotX)}" y1="${fmt(tick.y)}" x2="${fmt(layout.plotX + layout.plotWidth)}" y2="${fmt(tick.y)}" stroke="${escapeXml(textColor)}" stroke-opacity="${idx === 0 ? "0.45" : "0.14"}" stroke-width="${fmt(layout.axisStrokeWidth)}" />`,
      );
      elements.push(
        `  <text x="${fmt(layout.plotX - layout.tickFontSize * 0.55)}" y="${fmt(tick.y)}" dy="0.35em" text-anchor="end" fill="${escapeXml(textColor)}" fill-opacity="0.85" font-family="${escapeXml(monoFont)}" font-size="${fmt(layout.tickFontSize)}" font-weight="500">${escapeXml(tick.label)}</text>`,
      );
    });
    elements.push(
      `  <line x1="${fmt(layout.plotX)}" y1="${fmt(layout.plotY)}" x2="${fmt(layout.plotX)}" y2="${fmt(layout.baselineY)}" stroke="${escapeXml(textColor)}" stroke-opacity="0.55" stroke-width="${fmt(layout.axisStrokeWidth)}" />`,
    );
  }

  const linePath = layout.curvePoints
    .map(
      (pt, idx) => `${idx === 0 ? "M" : "L"}${fmt(pt.x)} ${fmt(pt.y)}`,
    )
    .join(" ");
  const firstPt = layout.curvePoints[0]!;
  const lastPt = layout.curvePoints[layout.curvePoints.length - 1]!;
  const areaPath = `${linePath} L${fmt(lastPt.x)} ${fmt(layout.baselineY)} L${fmt(firstPt.x)} ${fmt(layout.baselineY)} Z`;

  elements.push(
    `  <path d="${areaPath}" fill="${escapeXml(fillColor)}" fill-opacity="${fmt(config.fillOpacity)}" />`,
  );
  elements.push(
    `  <line x1="${fmt(layout.plotX)}" y1="${fmt(layout.baselineY)}" x2="${fmt(layout.plotX + layout.plotWidth)}" y2="${fmt(layout.baselineY)}" stroke="${escapeXml(lineColor)}" stroke-opacity="0.85" stroke-width="${fmt(layout.axisStrokeWidth * 1.15)}" />`,
  );
  elements.push(
    `  <path d="${linePath}" fill="none" stroke="${escapeXml(lineColor)}" stroke-width="${fmt(layout.lineStrokeWidth)}" stroke-linecap="round" stroke-linejoin="round" />`,
  );

  if (config.showMileDots && layout.dotPoints.length > 0) {
    const dotStroke = Math.max(1, layout.lineStrokeWidth * 0.65);
    for (const dot of layout.dotPoints) {
      elements.push(
        `  <circle cx="${fmt(dot.x)}" cy="${fmt(dot.y)}" r="${fmt(layout.dotRadius)}" fill="${escapeXml(dotFillColor)}" stroke="${escapeXml(lineColor)}" stroke-width="${fmt(dotStroke)}" />`,
      );
    }
  }

  if (config.showStartFinish) {
    elements.push(
      `  <text x="${fmt(layout.plotX)}" y="${fmt(layout.footerTopY)}" text-anchor="start" fill="${escapeXml(textColor)}" fill-opacity="0.82" font-family="${escapeXml(labelFont)}" font-size="${fmt(layout.labelFontSize)}" font-weight="600" letter-spacing="0.06em">${escapeXml(layout.startLabel)}</text>`,
    );
    elements.push(
      `  <text x="${fmt(layout.plotX)}" y="${fmt(layout.footerSubY)}" text-anchor="start" fill="${escapeXml(textColor)}" font-family="${escapeXml(labelFont)}" font-size="${fmt(layout.valueFontSize)}" font-weight="700">${escapeXml(layout.startValue)}</text>`,
    );
    elements.push(
      `  <text x="${fmt(layout.plotX + layout.plotWidth)}" y="${fmt(layout.footerTopY)}" text-anchor="end" fill="${escapeXml(textColor)}" fill-opacity="0.82" font-family="${escapeXml(labelFont)}" font-size="${fmt(layout.labelFontSize)}" font-weight="600" letter-spacing="0.06em">${escapeXml(layout.finishLabel)}</text>`,
    );
    elements.push(
      `  <text x="${fmt(layout.plotX + layout.plotWidth)}" y="${fmt(layout.footerSubY)}" text-anchor="end" fill="${escapeXml(textColor)}" font-family="${escapeXml(labelFont)}" font-size="${fmt(layout.valueFontSize)}" font-weight="700">${escapeXml(layout.finishValue)}</text>`,
    );
  }

  if (config.showStats) {
    elements.push(
      `  <text x="${fmt(layout.gainCenterX)}" y="${fmt(layout.footerTopY)}" text-anchor="middle" fill="${escapeXml(textColor)}" fill-opacity="0.82" font-family="${escapeXml(labelFont)}" font-size="${fmt(layout.labelFontSize)}" font-weight="600" letter-spacing="0.06em">${escapeXml(layout.gainLabel)}</text>`,
    );
    elements.push(
      `  <text x="${fmt(layout.gainCenterX)}" y="${fmt(layout.footerSubY)}" text-anchor="middle" fill="${escapeXml(textColor)}" font-family="${escapeXml(labelFont)}" font-size="${fmt(layout.valueFontSize)}" font-weight="700">${escapeXml(layout.gainValue)}</text>`,
    );
    elements.push(
      `  <text x="${fmt(layout.maxCenterX)}" y="${fmt(layout.footerTopY)}" text-anchor="middle" fill="${escapeXml(textColor)}" fill-opacity="0.82" font-family="${escapeXml(labelFont)}" font-size="${fmt(layout.labelFontSize)}" font-weight="600" letter-spacing="0.06em">${escapeXml(layout.maxLabel)}</text>`,
    );
    elements.push(
      `  <text x="${fmt(layout.maxCenterX)}" y="${fmt(layout.footerSubY)}" text-anchor="middle" fill="${escapeXml(textColor)}" font-family="${escapeXml(labelFont)}" font-size="${fmt(layout.valueFontSize)}" font-weight="700">${escapeXml(layout.maxValue)}</text>`,
    );
  }

  return `<g id="overlay-layer-elevation-profile" inkscape:groupmode="layer" inkscape:label="Elevation Profile" data-name="Elevation Profile">\n${elements.join("\n")}\n</g>`;
}
