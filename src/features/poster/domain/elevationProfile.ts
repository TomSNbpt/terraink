import { haversineMeters } from "@/shared/geo/math";
import type { Coordinate } from "@/shared/geo/types";
import type { TrimRect } from "@/features/layout/domain/bleed";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import type { Route } from "@/features/routes/domain/types";
import { normalizeHexColor } from "@/shared/utils/color";

export type ElevationProfileUnit = "ft" | "m";
export type ElevationDataSource = "gpx" | "dem";

export interface ElevationProfileConfig {
  /** Master toggle for rendering the elevation profile. */
  enabled: boolean;
  /** Vertical placement from bottom (0) to top (100) of the poster trim area. */
  positionY: number;
  /** Vertical height of the elevation profile band as a percentage of trim height (6..32). */
  heightPercent: number;
  /** Display unit for elevations and gain. */
  unit: ElevationProfileUnit;
  /** Custom fill color hex ("" = auto from primary route or theme text). */
  fillColor: string;
  /** Fill opacity (0.1..1). */
  fillOpacity: number;
  /** Custom top stroke line color hex ("" = auto from primary route or theme text). */
  lineColor: string;
  /** Show START / FINISH elevation callouts under the baseline. */
  showStartFinish: boolean;
  /** Show Y-axis elevation scale ticks. */
  showAxis: boolean;
  /** Show mile (or km) marker dots along the elevation curve. */
  showMileDots: boolean;
  /** Show total elevation gain and max elevation stats. */
  showStats: boolean;
  /** Optional manual elevation gain override (numeric string in current unit; "" = auto). */
  gainOverride: string;
}

export const DEFAULT_ELEVATION_PROFILE: ElevationProfileConfig = {
  enabled: false,
  positionY: 6,
  heightPercent: 14,
  unit: "ft",
  fillColor: "",
  fillOpacity: 0.78,
  lineColor: "",
  showStartFinish: true,
  showAxis: true,
  showMileDots: true,
  showStats: true,
  gainOverride: "",
};

const METERS_TO_FEET = 3.280839895;
const METERS_PER_MILE = 1609.344;
const METERS_PER_KM = 1000;

export function cloneElevationProfile(
  config: ElevationProfileConfig,
): ElevationProfileConfig {
  return { ...config };
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeElevationProfile(
  raw: unknown,
): ElevationProfileConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return cloneElevationProfile(DEFAULT_ELEVATION_PROFILE);
  }
  const obj = raw as Record<string, unknown>;
  const positionY =
    typeof obj.positionY === "number" && Number.isFinite(obj.positionY)
      ? Math.round(clampNumber(obj.positionY, 0, 100))
      : DEFAULT_ELEVATION_PROFILE.positionY;
  const heightPercent =
    typeof obj.heightPercent === "number" && Number.isFinite(obj.heightPercent)
      ? Math.round(clampNumber(obj.heightPercent, 6, 32))
      : DEFAULT_ELEVATION_PROFILE.heightPercent;
  const unit: ElevationProfileUnit = obj.unit === "m" ? "m" : "ft";
  const fillColor =
    typeof obj.fillColor === "string"
      ? (normalizeHexColor(obj.fillColor) ?? "")
      : "";
  const fillOpacity =
    typeof obj.fillOpacity === "number" && Number.isFinite(obj.fillOpacity)
      ? Math.round(clampNumber(obj.fillOpacity, 0.1, 1) * 100) / 100
      : DEFAULT_ELEVATION_PROFILE.fillOpacity;
  const lineColor =
    typeof obj.lineColor === "string"
      ? (normalizeHexColor(obj.lineColor) ?? "")
      : "";
  const gainOverride =
    typeof obj.gainOverride === "string"
      ? obj.gainOverride.trim().slice(0, 16)
      : "";

  return {
    enabled:
      typeof obj.enabled === "boolean"
        ? obj.enabled
        : DEFAULT_ELEVATION_PROFILE.enabled,
    positionY,
    heightPercent,
    unit,
    fillColor,
    fillOpacity,
    lineColor,
    showStartFinish:
      typeof obj.showStartFinish === "boolean"
        ? obj.showStartFinish
        : DEFAULT_ELEVATION_PROFILE.showStartFinish,
    showAxis:
      typeof obj.showAxis === "boolean"
        ? obj.showAxis
        : DEFAULT_ELEVATION_PROFILE.showAxis,
    showMileDots:
      typeof obj.showMileDots === "boolean"
        ? obj.showMileDots
        : DEFAULT_ELEVATION_PROFILE.showMileDots,
    showStats:
      typeof obj.showStats === "boolean"
        ? obj.showStats
        : DEFAULT_ELEVATION_PROFILE.showStats,
    gainOverride,
  };
}

export function areElevationProfilesEqual(
  a: ElevationProfileConfig,
  b: ElevationProfileConfig,
): boolean {
  return (
    a.enabled === b.enabled &&
    a.positionY === b.positionY &&
    a.heightPercent === b.heightPercent &&
    a.unit === b.unit &&
    (normalizeHexColor(a.fillColor) ?? "") ===
      (normalizeHexColor(b.fillColor) ?? "") &&
    Math.abs(a.fillOpacity - b.fillOpacity) < 0.001 &&
    (normalizeHexColor(a.lineColor) ?? "") ===
      (normalizeHexColor(b.lineColor) ?? "") &&
    a.showStartFinish === b.showStartFinish &&
    a.showAxis === b.showAxis &&
    a.showMileDots === b.showMileDots &&
    a.showStats === b.showStats &&
    a.gainOverride.trim() === b.gainOverride.trim()
  );
}

export function isElevationProfileDefault(
  config: ElevationProfileConfig,
): boolean {
  return areElevationProfilesEqual(config, {
    ...DEFAULT_ELEVATION_PROFILE,
    enabled: config.enabled,
    unit: config.unit,
  });
}

export function resolveElevationProfileColors(
  config: ElevationProfileConfig,
  theme: ResolvedTheme,
  primaryRoute?: Route | null,
): {
  fillColor: string;
  lineColor: string;
  textColor: string;
  dotFillColor: string;
} {
  const routeColor = primaryRoute?.color
    ? normalizeHexColor(primaryRoute.color)
    : null;
  const routeOutline =
    primaryRoute?.outlineEnabled && primaryRoute.outlineColor
      ? normalizeHexColor(primaryRoute.outlineColor)
      : null;
  const themeText = normalizeHexColor(theme.ui.text) ?? "#1a1a1a";
  const themeBg = normalizeHexColor(theme.ui.bg) ?? "#ffffff";

  const fillColor =
    normalizeHexColor(config.fillColor) ?? routeColor ?? themeText;
  const lineColor =
    normalizeHexColor(config.lineColor) ?? routeOutline ?? themeText;
  const textColor = themeText;
  const dotFillColor = themeBg;

  return { fillColor, lineColor, textColor, dotFillColor };
}

export interface ElevationSamplePoint {
  /** Normalized horizontal position [0..1] along total route distance. */
  t: number;
  /** Elevation in the selected display unit (ft or m). */
  elevation: number;
  /** Cumulative distance in meters. */
  distanceMeters: number;
}

export interface ElevationMileDot {
  /** Normalized horizontal position [0..1]. */
  t: number;
  /** Elevation in the selected display unit. */
  elevation: number;
  /** Marker number (e.g., mile 1, 2, ... or km 1, 2, ...). */
  index: number;
}

export interface ElevationProfileData {
  unit: ElevationProfileUnit;
  source: ElevationDataSource;
  totalDistanceMeters: number;
  startElevation: number;
  finishElevation: number;
  minElevation: number;
  maxElevation: number;
  /** Total elevation gain in the selected display unit (respects gainOverride if valid). */
  elevationGain: number;
  /** Auto-calculated elevation gain in the selected display unit before any manual override. */
  computedElevationGain: number;
  /** Y-axis baseline value in display units. */
  axisMin: number;
  /** Y-axis ceiling value in display units. */
  axisMax: number;
  /** Clean Y-axis tick values in ascending order. */
  axisTicks: number[];
  /** Smoothed profile curve points (~180-240 points). */
  points: ElevationSamplePoint[];
  /** Mile or kilometer dots positioned along the smoothed curve. */
  mileDots: ElevationMileDot[];
  /** Interval between marker dots (e.g., 1 mi, 2 mi, 5 mi). */
  dotIntervalUnits: number;
}

export function selectPrimaryElevationRoute(routes: Route[]): Route | null {
  const visible = routes.filter((r) => r.visible && r.segments.length > 0);
  if (visible.length > 0) return visible[0]!;
  const anyWithSegments = routes.find((r) => r.segments.length > 0);
  return anyWithSegments ?? null;
}

function chooseNiceStep(range: number, targetTickCount = 5): number {
  if (!Number.isFinite(range) || range <= 0) return 50;
  const rawStep = range / Math.max(2, targetTickCount);
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;
  let niceNorm: number;
  if (normalized <= 1.2) niceNorm = 1;
  else if (normalized <= 2.2) niceNorm = 2;
  else if (normalized <= 3.0) niceNorm = 2.5;
  else if (normalized <= 6.0) niceNorm = 5;
  else niceNorm = 10;
  return niceNorm * magnitude;
}

function buildNiceAxis(
  minEle: number,
  maxEle: number,
): { axisMin: number; axisMax: number; axisTicks: number[] } {
  const safeMin = Number.isFinite(minEle) ? minEle : 0;
  const safeMax = Number.isFinite(maxEle) ? maxEle : 100;
  const rawSpan = Math.max(10, safeMax - safeMin);

  // Anchor at 0 for coastal/lowland courses (like Boston Marathon starting at 476ft -> 16ft)
  // so the silhouette looks grounded and readable like classic marathon elevation charts.
  const anchorZero = safeMin >= 0 && safeMin <= rawSpan * 0.45;
  const effectiveMin = anchorZero ? 0 : safeMin;
  const effectiveSpan = Math.max(10, safeMax - effectiveMin);
  const step = chooseNiceStep(effectiveSpan, 4);

  const axisMin = anchorZero ? 0 : Math.floor(safeMin / step) * step;
  let axisMax = Math.ceil((safeMax + step * 0.08) / step) * step;
  if (axisMax <= axisMin) {
    axisMax = axisMin + step * 2;
  }

  const ticks: number[] = [];
  const maxSteps = 10;
  for (let i = 0; i <= maxSteps; i += 1) {
    const value = Math.round((axisMin + i * step) * 1000) / 1000;
    if (value > axisMax + step * 0.01) break;
    ticks.push(value);
  }
  if (ticks.length < 2) {
    ticks.push(axisMax);
  }

  return { axisMin, axisMax: ticks[ticks.length - 1]!, axisTicks: ticks };
}

function resampleAndSmoothMeters(
  distances: number[],
  elevations: number[],
  stepM: number,
  smoothWindowM: number,
): { distances: number[]; elevations: number[] } {
  const totalDist = distances[distances.length - 1] ?? 0;
  if (totalDist <= 0 || distances.length < 2) {
    return { distances: [0, 1], elevations: [elevations[0] ?? 0, elevations[0] ?? 0] };
  }

  const count = Math.min(20_000, Math.max(2, Math.floor(totalDist / stepM) + 1));
  const resampledD: number[] = new Array(count);
  const resampledE: number[] = new Array(count);

  let j = 0;
  for (let i = 0; i < count; i += 1) {
    const targetD = i === count - 1 ? totalDist : (i / (count - 1)) * totalDist;
    while (j < distances.length - 2 && distances[j + 1]! < targetD) {
      j += 1;
    }
    const d0 = distances[j]!;
    const d1 = distances[j + 1]!;
    const frac = d1 > d0 ? (targetD - d0) / (d1 - d0) : 0;
    resampledD[i] = targetD;
    resampledE[i] =
      elevations[j]! + frac * (elevations[j + 1]! - elevations[j]!);
  }

  const actualStep = totalDist / (count - 1);
  const sigma = Math.max(0.5, smoothWindowM / actualStep / 2);
  const radius = Math.min(40, Math.ceil(sigma * 2.5));
  const weights: number[] = new Array(radius * 2 + 1);
  for (let k = -radius; k <= radius; k += 1) {
    weights[k + radius] = Math.exp(-0.5 * (k / sigma) * (k / sigma));
  }

  const smoothedE: number[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    let wSum = 0;
    let vSum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const idx = i + k < 0 ? 0 : i + k >= count ? count - 1 : i + k;
      const w = weights[k + radius]!;
      wSum += w;
      vSum += resampledE[idx]! * w;
    }
    smoothedE[i] = vSum / wSum;
  }

  return { distances: resampledD, elevations: smoothedE };
}

function computeHysteresisGainMeters(
  elevations: number[],
  deadbandMeters: number,
): number {
  if (elevations.length < 2) return 0;
  let gain = 0;
  let ref = elevations[0]!;
  for (let i = 1; i < elevations.length; i += 1) {
    const e = elevations[i]!;
    if (e - ref >= deadbandMeters) {
      gain += e - ref;
      ref = e;
    } else if (ref - e >= deadbandMeters) {
      ref = e;
    }
  }
  return gain;
}

function interpolateAtDistance(
  distances: number[],
  elevations: number[],
  targetDist: number,
): number {
  if (distances.length === 0) return 0;
  if (targetDist <= distances[0]!) return elevations[0]!;
  const lastIdx = distances.length - 1;
  if (targetDist >= distances[lastIdx]!) return elevations[lastIdx]!;

  let lo = 0;
  let hi = lastIdx;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (distances[mid]! <= targetDist) lo = mid;
    else hi = mid;
  }
  const d0 = distances[lo]!;
  const d1 = distances[hi]!;
  const frac = d1 > d0 ? (targetDist - d0) / (d1 - d0) : 0;
  return elevations[lo]! + frac * (elevations[hi]! - elevations[lo]!);
}

/**
 * Computes smoothed profile points, mile/km marker dots, Y-axis ticks, and
 * calibrated Elevation Gain matching published race course figures.
 */
export function computeElevationProfileData(
  segments: Coordinate[][],
  unit: ElevationProfileUnit,
  source: ElevationDataSource,
  gainOverride = "",
): ElevationProfileData | null {
  const flat: Coordinate[] = [];
  for (const seg of segments) {
    for (const pt of seg) {
      if (
        Number.isFinite(pt.lat) &&
        Number.isFinite(pt.lon) &&
        typeof pt.ele === "number" &&
        Number.isFinite(pt.ele)
      ) {
        flat.push(pt);
      }
    }
  }

  if (flat.length < 2) return null;

  const rawDists: number[] = [0];
  const rawEles: number[] = [flat[0]!.ele!];
  let totalDist = 0;
  for (let i = 1; i < flat.length; i += 1) {
    const step = haversineMeters(flat[i - 1]!, flat[i]!);
    totalDist += step;
    rawDists.push(totalDist);
    rawEles.push(flat[i]!.ele!);
  }

  if (totalDist < 50) return null;

  // Calibrated smoothing + hysteresis parameters verified against published
  // marathon & ultra elevation gains (Boston, LA, Houston, Chicago, Philly,
  // Vermont City, CIM, UTMB).
  const smoothWindowM = source === "dem" ? 48 : 35;
  const deadbandM = source === "dem" ? 1.35 : 1.0;

  const smoothed = resampleAndSmoothMeters(
    rawDists,
    rawEles,
    20,
    smoothWindowM,
  );
  const gainMeters = computeHysteresisGainMeters(
    smoothed.elevations,
    deadbandM,
  );

  // Use a slightly gentler curve smoothing for visual plotting (~220 points)
  const plotCount = Math.min(240, Math.max(40, smoothed.distances.length));
  const unitScale = unit === "ft" ? METERS_TO_FEET : 1;

  const points: ElevationSamplePoint[] = [];
  let minEle = Infinity;
  let maxEle = -Infinity;

  for (let i = 0; i < plotCount; i += 1) {
    const t = i / (plotCount - 1);
    const d = t * totalDist;
    const eleMeters = interpolateAtDistance(
      smoothed.distances,
      smoothed.elevations,
      d,
    );
    const eleDisplay = eleMeters * unitScale;
    if (eleDisplay < minEle) minEle = eleDisplay;
    if (eleDisplay > maxEle) maxEle = eleDisplay;
    points.push({
      t,
      elevation: eleDisplay,
      distanceMeters: d,
    });
  }

  const startElevation = rawEles[0]! * unitScale;
  const finishElevation = rawEles[rawEles.length - 1]! * unitScale;
  if (startElevation < minEle) minEle = startElevation;
  if (startElevation > maxEle) maxEle = startElevation;
  if (finishElevation < minEle) minEle = finishElevation;
  if (finishElevation > maxEle) maxEle = finishElevation;

  const { axisMin, axisMax, axisTicks } = buildNiceAxis(minEle, maxEle);

  // Mile (ft) or km (m) dots along the profile curve
  const markerUnitMeters = unit === "ft" ? METERS_PER_MILE : METERS_PER_KM;
  const totalInUnit = totalDist / markerUnitMeters;
  let dotIntervalUnits = 1;
  if (totalInUnit > 140) dotIntervalUnits = 10;
  else if (totalInUnit > 65) dotIntervalUnits = 5;
  else if (totalInUnit > 34) dotIntervalUnits = 2;

  const mileDots: ElevationMileDot[] = [];
  for (
    let m = dotIntervalUnits;
    m * markerUnitMeters < totalDist - markerUnitMeters * 0.15;
    m += dotIntervalUnits
  ) {
    const d = m * markerUnitMeters;
    const t = d / totalDist;
    const eleDisplay =
      interpolateAtDistance(smoothed.distances, smoothed.elevations, d) *
      unitScale;
    mileDots.push({ t, elevation: eleDisplay, index: m });
  }

  const computedElevationGain = Math.round(gainMeters * unitScale);
  const parsedOverride = Number(gainOverride.replace(/,/g, "").trim());
  const elevationGain =
    gainOverride.trim().length > 0 &&
    Number.isFinite(parsedOverride) &&
    parsedOverride >= 0
      ? Math.round(parsedOverride)
      : computedElevationGain;

  return {
    unit,
    source,
    totalDistanceMeters: totalDist,
    startElevation: Math.round(startElevation),
    finishElevation: Math.round(finishElevation),
    minElevation: Math.round(minEle),
    maxElevation: Math.round(maxEle),
    elevationGain,
    computedElevationGain,
    axisMin,
    axisMax,
    axisTicks,
    points,
    mileDots,
    dotIntervalUnits,
  };
}

export interface ElevationProfileLayout {
  /** Outer band bounding box in poster coordinate space. */
  boxX: number;
  boxY: number;
  boxWidth: number;
  boxHeight: number;
  /** Chart plotting area inside the band. */
  plotX: number;
  plotY: number;
  plotWidth: number;
  plotHeight: number;
  /** Baseline Y coordinate (bottom of filled silhouette). */
  baselineY: number;
  /** Plotted curve vertices in poster coordinates. */
  curvePoints: { x: number; y: number }[];
  /** Mile/km dots in poster coordinates. */
  dotPoints: { x: number; y: number; index: number }[];
  /** Y-axis tick label positions. */
  ticks: { y: number; label: string }[];
  /** Stroke width for top curve line. */
  lineStrokeWidth: number;
  /** Stroke width for baseline & axis lines. */
  axisStrokeWidth: number;
  /** Mile dot radius. */
  dotRadius: number;
  /** Font sizes in poster coordinates. */
  labelFontSize: number;
  valueFontSize: number;
  tickFontSize: number;
  /** Footer Y coordinates for Start/Finish & Stats. */
  footerTopY: number;
  footerSubY: number;
  /** Formatted strings ready for rendering. */
  startLabel: string;
  startValue: string;
  finishLabel: string;
  finishValue: string;
  gainLabel: string;
  gainValue: string;
  maxLabel: string;
  maxValue: string;
  gainCenterX: number;
  maxCenterX: number;
  statsText: string;
  unitSuffix: string;
}

export function formatElevationNumber(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

/**
 * Shared deterministic pixel layout engine used identically by the live React SVG
 * preview, Canvas PNG/PDF export, and Vector SVG export.
 */
export function computeElevationProfileLayout(
  canvasWidth: number,
  canvasHeight: number,
  config: ElevationProfileConfig,
  data: ElevationProfileData,
  trimRect?: TrimRect,
): ElevationProfileLayout {
  const tx = trimRect?.x ?? 0;
  const ty = trimRect?.y ?? 0;
  const tw = trimRect?.width ?? canvasWidth;
  const th = trimRect?.height ?? canvasHeight;

  const sideMargin = tw * 0.055;
  const boxX = tx + sideMargin;
  const boxWidth = Math.max(40, tw - sideMargin * 2);
  const boxHeight = Math.max(24, (config.heightPercent / 100) * th);

  // positionY = 0 -> anchored near bottom (2% margin), 100 -> anchored near top (2% margin)
  const edgePad = th * 0.025;
  const usableTravel = Math.max(0, th - boxHeight - edgePad * 2);
  const posRatio = clampNumber(config.positionY, 0, 100) / 100;
  const boxY = ty + edgePad + (1 - posRatio) * usableTravel;

  const dimRef = Math.min(tw, th);
  const tickFontSize = Math.max(7, dimRef * 0.0125);
  const labelFontSize = Math.max(7.5, dimRef * 0.013);
  const valueFontSize = Math.max(8.5, dimRef * 0.0165);
  const lineStrokeWidth = Math.max(1.2, dimRef * 0.0028);
  const axisStrokeWidth = Math.max(0.75, dimRef * 0.0014);
  const dotRadius = Math.max(2.1, dimRef * 0.0044);

  const hasFooter = config.showStartFinish || config.showStats;
  const footerHeight = hasFooter ? labelFontSize * 1.35 + valueFontSize * 1.45 : 0;
  const topPad = Math.max(dotRadius * 1.8, tickFontSize * 0.7);
  const axisLeftWidth = config.showAxis ? tickFontSize * 4.1 : 0;
  const axisRightPad = config.showAxis ? tickFontSize * 0.6 : 0;

  const plotX = boxX + axisLeftWidth;
  const plotWidth = Math.max(20, boxWidth - axisLeftWidth - axisRightPad);
  const plotY = boxY + topPad;
  const plotHeight = Math.max(16, boxHeight - topPad - footerHeight);
  const baselineY = plotY + plotHeight;

  const eleSpan = Math.max(1, data.axisMax - data.axisMin);
  const mapY = (ele: number) => {
    const ratio = clampNumber((ele - data.axisMin) / eleSpan, 0, 1);
    return baselineY - ratio * plotHeight;
  };

  const curvePoints = data.points.map((pt) => ({
    x: plotX + pt.t * plotWidth,
    y: mapY(pt.elevation),
  }));

  const dotPoints = data.mileDots.map((dot) => ({
    x: plotX + dot.t * plotWidth,
    y: mapY(dot.elevation),
    index: dot.index,
  }));

  const ticks = data.axisTicks.map((val) => ({
    y: mapY(val),
    label: formatElevationNumber(val),
  }));

  const unitSuffix = data.unit === "ft" ? "FT" : "M";
  const footerTopY = baselineY + labelFontSize * 1.25;
  const footerSubY = footerTopY + valueFontSize * 1.15;
  const gainCenterX = config.showStartFinish
    ? plotX + plotWidth * 0.36
    : plotX + plotWidth * 0.38;
  const maxCenterX = config.showStartFinish
    ? plotX + plotWidth * 0.64
    : plotX + plotWidth * 0.62;

  return {
    boxX,
    boxY,
    boxWidth,
    boxHeight,
    plotX,
    plotY,
    plotWidth,
    plotHeight,
    baselineY,
    curvePoints,
    dotPoints,
    ticks,
    lineStrokeWidth,
    axisStrokeWidth,
    dotRadius,
    labelFontSize,
    valueFontSize,
    tickFontSize,
    footerTopY,
    footerSubY,
    startLabel: "START ELEVATION",
    startValue: `${formatElevationNumber(data.startElevation)} ${unitSuffix}`,
    finishLabel: "FINISH ELEVATION",
    finishValue: `${formatElevationNumber(data.finishElevation)} ${unitSuffix}`,
    gainLabel: "TOTAL GAIN",
    gainValue: `+${formatElevationNumber(data.elevationGain)} ${unitSuffix}`,
    maxLabel: "MAX ELEVATION",
    maxValue: `${formatElevationNumber(data.maxElevation)} ${unitSuffix}`,
    gainCenterX,
    maxCenterX,
    statsText: `GAIN +${formatElevationNumber(data.elevationGain)} ${unitSuffix}  ·  MAX ${formatElevationNumber(data.maxElevation)} ${unitSuffix}`,
    unitSuffix,
  };
}
