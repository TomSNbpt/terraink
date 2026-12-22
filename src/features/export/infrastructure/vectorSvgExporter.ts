import maplibregl from "maplibre-gl";
import { transformMapRequest } from "@/features/map/infrastructure/maplibreStyle";
import { MAP_MAX_PITCH } from "@/features/map/infrastructure/constants";
import type { Map as MaplibreMap } from "maplibre-gl";
import type {
  MarkerIconDefinition,
  MarkerItem,
  MarkerProjectionInput,
} from "@/features/markers/domain/types";
import { projectMarkerToCanvas } from "@/features/markers/infrastructure/projection";
import {
  buildNumberedCircleSvg,
  buildStrokedSvgIcon,
} from "@/features/markers/infrastructure/svgStroke";
import { ROUTE_DASH_PATTERN } from "@/features/routes/domain/constants";
import type { Route } from "@/features/routes/domain/types";
import {
  resolveRouteOutline,
  resolveRouteOutline2,
  routeEndpointMarkerItems,
} from "@/features/routes/infrastructure/helpers";
import { resolveProjectedRouteGeometry } from "@/features/routes/infrastructure/overlapSeparation";
import {
  createMaplibre3dRouteProjector,
  densifyRoutesFor3dTerrain,
  isLngLatOccludedByTerrain,
  isRoute3dLayerId,
} from "@/features/routes/infrastructure/maplibre3dRoutes";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import { formatCoordinates } from "@/shared/geo/posterBounds";
import {
  CITY_FONT_BASE_PX,
  COORDS_FONT_BASE_PX,
  COUNTRY_FONT_BASE_PX,
  TEXT_DIMENSION_REFERENCE_PX,
  computeCityFontScale,
  computePosterTextLayout,
  formatCityLabel,
  posterTextStrokeWidthToEm,
  resolvePosterTextStrokeColor,
  resolvePosterTextVisibility,
} from "@/features/poster/domain/textLayout";
import type { TrimRect } from "@/features/layout/domain/bleed";
import {
  createOffscreenContainer,
  resolveExportRenderParams,
  settleLiveMapForExport,
  waitForMapIdle,
  type ExportBleedRenderOptions,
} from "./exportUtils";

import {
  DEFAULT_OVERLAY_GRADIENTS,
  resolveEdgeGradientColor,
  type OverlayGradientsConfig,
} from "@/features/poster/domain/overlayGradient";
import type {
  ElevationProfileConfig,
  ElevationProfileData,
} from "@/features/poster/domain/elevationProfile";
import { buildElevationProfileSvgGroup } from "@/features/poster/infrastructure/renderer/elevationProfileRenderer";
import {
  getTextBoxSummaryTitle,
  resolveTextBoxColor,
  resolveTextBoxDisplayText,
  resolveTextBoxFontStack,
  resolveTextBoxStrokeColor,
  type PosterTextBox,
  type PosterTextMode,
} from "@/features/poster/domain/textBoxes";
import type { ArtisticRenderingConfig } from "@/features/map/domain/artisticRendering";
import {
  ARTISTIC_TARGET_LINE_LAYER_IDS,
  ARTISTIC_TRANSPORT_LAYER_ID,
  ARTISTIC_TRANSPORT_SOURCE_ID,
  ARTISTIC_WATERWAYS_LAYER_ID,
  ARTISTIC_WATERWAYS_SOURCE_ID,
  buildArtisticSvgLayerGroup,
} from "@/features/map/infrastructure/artisticLines";

interface VectorSvgOptions {
  map: MaplibreMap;
  exportWidth: number;
  exportHeight: number;
  theme: ResolvedTheme;
  center: { lat: number; lon: number };
  displayCity: string;
  displayCountry: string;
  fontFamily?: string;
  posterTextMode?: PosterTextMode;
  textBoxes?: PosterTextBox[];
  showPosterText: boolean;
  showPosterCity?: boolean;
  showPosterCountry?: boolean;
  showPosterCoords?: boolean;
  posterTextPositionEnabled?: boolean;
  posterTextPositionY?: number;
  posterTextScale?: number;
  posterTextStrokeEnabled?: boolean;
  posterTextStrokeWidth?: number;
  posterTextStrokeColor?: string;
  showOverlay: boolean;
  overlayGradients?: OverlayGradientsConfig;
  elevationProfile?: ElevationProfileConfig;
  elevationProfileData?: ElevationProfileData | null;
  elevationPrimaryRoute?: Route | null;
  includeCredits: boolean;
  markers: MarkerItem[];
  markerIcons: MarkerIconDefinition[];
  routes?: Route[];
  artisticRendering?: ArtisticRenderingConfig;
  trimRect?: TrimRect;
  bleedOptions?: ExportBleedRenderOptions;
}

interface Point2D {
  x: number;
  y: number;
}

interface ClipRect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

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

function sanitizeLayerId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "-");
}

function evaluateNumericStyleExpr(
  expr: unknown,
  zoom: number,
  fallback: number,
): number {
  if (typeof expr === "number" && Number.isFinite(expr)) {
    return expr;
  }

  if (!Array.isArray(expr) || expr.length === 0) {
    return fallback;
  }

  if (
    expr[0] === "interpolate" &&
    Array.isArray(expr[2]) &&
    expr[2][0] === "zoom"
  ) {
    const stops: [number, number][] = [];
    for (let i = 3; i + 1 < expr.length; i += 2) {
      const z = Number(expr[i]);
      const v = Number(expr[i + 1]);
      if (Number.isFinite(z) && Number.isFinite(v)) {
        stops.push([z, v]);
      }
    }
    if (stops.length === 0) return fallback;
    if (zoom <= stops[0]![0]) return stops[0]![1];
    for (let i = 1; i < stops.length; i += 1) {
      const [z0, v0] = stops[i - 1]!;
      const [z1, v1] = stops[i]!;
      if (zoom <= z1) {
        const span = z1 - z0;
        const t = span > 0 ? (zoom - z0) / span : 0;
        return v0 + (v1 - v0) * t;
      }
    }
    return stops[stops.length - 1]![1];
  }

  if (expr[0] === "step" && Array.isArray(expr[1]) && expr[1][0] === "zoom") {
    let result = Number.isFinite(Number(expr[2])) ? Number(expr[2]) : fallback;
    for (let i = 3; i + 1 < expr.length; i += 2) {
      const stopZoom = Number(expr[i]);
      const stopVal = Number(expr[i + 1]);
      if (Number.isFinite(stopZoom) && Number.isFinite(stopVal) && zoom >= stopZoom) {
        result = stopVal;
      }
    }
    return result;
  }

  return fallback;
}

function evaluateStringStyleExpr(expr: unknown, fallback: string): string {
  if (typeof expr === "string" && expr.trim()) {
    return expr.trim();
  }
  return fallback;
}

function parseSvgColorWithOpacity(color: string): {
  color: string;
  opacity: number | null;
} {
  const rgbaMatch = color
    .trim()
    .match(
      /^rgba\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*([0-9]*\.?[0-9]+)\s*\)$/i,
    );
  if (rgbaMatch) {
    const r = Number(rgbaMatch[1]);
    const g = Number(rgbaMatch[2]);
    const b = Number(rgbaMatch[3]);
    const a = Number(rgbaMatch[4]);
    if (
      Number.isFinite(r) &&
      Number.isFinite(g) &&
      Number.isFinite(b) &&
      Number.isFinite(a)
    ) {
      return {
        color: `rgb(${r}, ${g}, ${b})`,
        opacity: Math.max(0, Math.min(1, a)),
      };
    }
  }
  return { color, opacity: null };
}

function rectsOverlap(a: ClipRect, b: ClipRect): boolean {
  return (
    a.minX < b.maxX &&
    a.maxX > b.minX &&
    a.minY < b.maxY &&
    a.maxY > b.minY
  );
}

function extractSymbolAnchorPoint(
  geometry: GeoJSON.Geometry | null | undefined,
  exportMap: MaplibreMap,
  scaleX: number,
  scaleY: number,
): Point2D | null {
  if (!geometry) return null;

  if (geometry.type === "Point") {
    return projectCoordPair(geometry.coordinates, exportMap, scaleX, scaleY);
  }

  if (geometry.type === "MultiPoint") {
    return geometry.coordinates.length > 0
      ? projectCoordPair(geometry.coordinates[0], exportMap, scaleX, scaleY)
      : null;
  }

  if (geometry.type === "LineString" && geometry.coordinates.length > 0) {
    const mid = geometry.coordinates[Math.floor(geometry.coordinates.length / 2)];
    return projectCoordPair(mid, exportMap, scaleX, scaleY);
  }

  if (geometry.type === "MultiLineString" && geometry.coordinates.length > 0) {
    let longest = geometry.coordinates[0]!;
    for (const line of geometry.coordinates) {
      if (line.length > longest.length) longest = line;
    }
    if (longest.length === 0) return null;
    const mid = longest[Math.floor(longest.length / 2)];
    return projectCoordPair(mid, exportMap, scaleX, scaleY);
  }

  const ring =
    geometry.type === "Polygon"
      ? geometry.coordinates[0]
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates[0]?.[0]
        : null;

  if (ring && ring.length > 0) {
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    for (const coord of ring) {
      const pt = projectCoordPair(coord, exportMap, scaleX, scaleY);
      if (pt) {
        sumX += pt.x;
        sumY += pt.y;
        count += 1;
      }
    }
    if (count > 0) {
      return { x: sumX / count, y: sumY / count };
    }
  }

  return null;
}

function extractFeatureLabelText(
  properties: Record<string, unknown> | null | undefined,
  textTransform: string,
): string {
  if (!properties) return "";
  const candidates = [
    properties["name:en"],
    properties["name:latin"],
    properties["name"],
  ];
  let raw = "";
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      raw = candidate.trim();
      break;
    }
  }
  if (!raw) return "";
  if (textTransform === "uppercase") return raw.toUpperCase();
  if (textTransform === "lowercase") return raw.toLowerCase();
  return raw;
}

function clipSegmentToRect(
  p0: Point2D,
  p1: Point2D,
  rect: ClipRect,
): [Point2D, Point2D] | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  let t0 = 0;
  let t1 = 1;

  const checks: [number, number][] = [
    [-dx, p0.x - rect.minX],
    [dx, rect.maxX - p0.x],
    [-dy, p0.y - rect.minY],
    [dy, rect.maxY - p0.y],
  ];

  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }

  return [
    { x: p0.x + t0 * dx, y: p0.y + t0 * dy },
    { x: p0.x + t1 * dx, y: p0.y + t1 * dy },
  ];
}

function clipPolylineToRect(points: Point2D[], rect: ClipRect): Point2D[][] {
  if (points.length < 2) return [];

  const polylines: Point2D[][] = [];
  let current: Point2D[] = [];

  for (let i = 1; i < points.length; i += 1) {
    const clipped = clipSegmentToRect(points[i - 1]!, points[i]!, rect);
    if (!clipped) {
      if (current.length >= 2) {
        polylines.push(current);
      }
      current = [];
      continue;
    }

    const [a, b] = clipped;
    if (current.length === 0) {
      current.push(a, b);
    } else {
      const last = current[current.length - 1]!;
      const sameStart =
        Math.abs(last.x - a.x) < 0.01 && Math.abs(last.y - a.y) < 0.01;
      if (sameStart) {
        current.push(b);
      } else {
        if (current.length >= 2) {
          polylines.push(current);
        }
        current = [a, b];
      }
    }
  }

  if (current.length >= 2) {
    polylines.push(current);
  }

  return polylines;
}

function clipPolygonRingToRect(ring: Point2D[], rect: ClipRect): Point2D[] {
  if (ring.length < 3) return [];

  // Strip closing vertex if repeated before clipping
  let output =
    ring.length > 3 &&
    ring[0]!.x === ring[ring.length - 1]!.x &&
    ring[0]!.y === ring[ring.length - 1]!.y
      ? ring.slice(0, -1)
      : ring.slice();

  const edges: {
    inside: (p: Point2D) => boolean;
    intersect: (a: Point2D, b: Point2D) => Point2D;
  }[] = [
    {
      inside: (p) => p.x >= rect.minX,
      intersect: (a, b) => {
        const dx = b.x - a.x;
        const t = dx !== 0 ? (rect.minX - a.x) / dx : 0;
        return { x: rect.minX, y: a.y + t * (b.y - a.y) };
      },
    },
    {
      inside: (p) => p.x <= rect.maxX,
      intersect: (a, b) => {
        const dx = b.x - a.x;
        const t = dx !== 0 ? (rect.maxX - a.x) / dx : 0;
        return { x: rect.maxX, y: a.y + t * (b.y - a.y) };
      },
    },
    {
      inside: (p) => p.y >= rect.minY,
      intersect: (a, b) => {
        const dy = b.y - a.y;
        const t = dy !== 0 ? (rect.minY - a.y) / dy : 0;
        return { x: a.x + t * (b.x - a.x), y: rect.minY };
      },
    },
    {
      inside: (p) => p.y <= rect.maxY,
      intersect: (a, b) => {
        const dy = b.y - a.y;
        const t = dy !== 0 ? (rect.maxY - a.y) / dy : 0;
        return { x: a.x + t * (b.x - a.x), y: rect.maxY };
      },
    },
  ];

  for (const edge of edges) {
    if (output.length === 0) return [];
    const input = output;
    output = [];
    let s = input[input.length - 1]!;
    for (const e of input) {
      const eIn = edge.inside(e);
      const sIn = edge.inside(s);
      if (eIn) {
        if (!sIn) {
          output.push(edge.intersect(s, e));
        }
        output.push(e);
      } else if (sIn) {
        output.push(edge.intersect(s, e));
      }
      s = e;
    }
  }

  return output.length >= 3 ? output : [];
}

function polylineToPathData(points: Point2D[]): string {
  if (points.length < 2) return "";
  const parts = [`M${fmt(points[0]!.x)} ${fmt(points[0]!.y)}`];
  for (let i = 1; i < points.length; i += 1) {
    parts.push(`L${fmt(points[i]!.x)} ${fmt(points[i]!.y)}`);
  }
  return parts.join("");
}

function polygonRingToPathData(ring: Point2D[]): string {
  if (ring.length < 3) return "";
  const parts = [`M${fmt(ring[0]!.x)} ${fmt(ring[0]!.y)}`];
  for (let i = 1; i < ring.length; i += 1) {
    parts.push(`L${fmt(ring[i]!.x)} ${fmt(ring[i]!.y)}`);
  }
  parts.push("Z");
  return parts.join("");
}

function projectCoordPair(
  coord: unknown,
  exportMap: MaplibreMap,
  scaleX: number,
  scaleY: number,
): Point2D | null {
  if (!Array.isArray(coord) || coord.length < 2) return null;
  const lng = Number(coord[0]);
  const lat = Number(coord[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  const projected = exportMap.project([lng, lat]);
  return {
    x: projected.x * scaleX,
    y: projected.y * scaleY,
  };
}

function extractLinePolylinesFromGeometry(
  geometry: GeoJSON.Geometry | null | undefined,
  exportMap: MaplibreMap,
  scaleX: number,
  scaleY: number,
  clipRect: ClipRect,
): Point2D[][] {
  if (!geometry) return [];

  const lineStrings: number[][][] =
    geometry.type === "LineString"
      ? [geometry.coordinates]
      : geometry.type === "MultiLineString"
        ? geometry.coordinates
        : [];

  const polylines: Point2D[][] = [];
  for (const coords of lineStrings) {
    const projected: Point2D[] = [];
    for (const pair of coords) {
      const pt = projectCoordPair(pair, exportMap, scaleX, scaleY);
      if (pt) projected.push(pt);
    }
    const clippedPolylines = clipPolylineToRect(projected, clipRect);
    for (const poly of clippedPolylines) {
      if (poly.length >= 2) {
        polylines.push(poly);
      }
    }
  }
  return polylines;
}

function extractLinePathsFromGeometry(
  geometry: GeoJSON.Geometry | null | undefined,
  exportMap: MaplibreMap,
  scaleX: number,
  scaleY: number,
  clipRect: ClipRect,
): string[] {
  const polylines = extractLinePolylinesFromGeometry(
    geometry,
    exportMap,
    scaleX,
    scaleY,
    clipRect,
  );
  const paths: string[] = [];
  for (const poly of polylines) {
    const d = polylineToPathData(poly);
    if (d) paths.push(d);
  }
  return paths;
}

function polygonRingSignedArea(ring: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

function normalizeRingWinding(
  ring: Point2D[],
  clockwise: boolean,
): Point2D[] | null {
  const area = polygonRingSignedArea(ring);
  if (Math.abs(area) < 1e-6) return null;
  const isClockwise = area > 0;
  return isClockwise === clockwise ? ring : ring.slice().reverse();
}

function extractPolygonPathsFromGeometry(
  geometry: GeoJSON.Geometry | null | undefined,
  exportMap: MaplibreMap,
  scaleX: number,
  scaleY: number,
  clipRect: ClipRect,
): string[] {
  if (!geometry) return [];

  const polygons: number[][][][] =
    geometry.type === "Polygon"
      ? [geometry.coordinates]
      : geometry.type === "MultiPolygon"
        ? geometry.coordinates
        : [];

  const paths: string[] = [];
  for (const polygonRings of polygons) {
    if (polygonRings.length === 0) continue;

    // Outer ring (index 0) normalized clockwise in SVG coordinates (+y down)
    const outerProjected: Point2D[] = [];
    for (const pair of polygonRings[0]!) {
      const pt = projectCoordPair(pair, exportMap, scaleX, scaleY);
      if (pt) outerProjected.push(pt);
    }
    const clippedOuter = clipPolygonRingToRect(outerProjected, clipRect);
    if (clippedOuter.length < 3) continue;
    const normalizedOuter = normalizeRingWinding(clippedOuter, true);
    if (!normalizedOuter) continue;

    const ringParts: string[] = [polygonRingToPathData(normalizedOuter)];

    // Inner hole rings (index >= 1) normalized counter-clockwise so nonzero
    // fill preserves cutouts while keeping overlapping outer polygons solid
    for (let ringIdx = 1; ringIdx < polygonRings.length; ringIdx += 1) {
      const projected: Point2D[] = [];
      for (const pair of polygonRings[ringIdx]!) {
        const pt = projectCoordPair(pair, exportMap, scaleX, scaleY);
        if (pt) projected.push(pt);
      }
      const clippedRing = clipPolygonRingToRect(projected, clipRect);
      if (clippedRing.length < 3) continue;
      const normalizedHole = normalizeRingWinding(clippedRing, false);
      if (normalizedHole) {
        ringParts.push(polygonRingToPathData(normalizedHole));
      }
    }

    paths.push(ringParts.join(" "));
  }
  return paths;
}

const fetchedSvgCache = new Map<string, string>();

async function fetchSvgText(url: string): Promise<string | null> {
  if (fetchedSvgCache.has(url)) {
    return fetchedSvgCache.get(url) ?? null;
  }
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const text = await response.text();
    fetchedSvgCache.set(url, text);
    return text;
  } catch {
    return null;
  }
}

function parseSvgDataUrl(dataUrl: string): string | null {
  if (!dataUrl.startsWith("data:image/svg+xml")) return null;
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  try {
    if (header.includes(";base64")) {
      return atob(payload);
    }
    return decodeURIComponent(payload);
  } catch {
    return null;
  }
}

function serializeInlineSvgIcon(
  rawSvg: string,
  centerX: number,
  centerY: number,
  size: number,
  tintColor: string | null,
  strokeColor?: string,
  strokeWidthPx?: number,
  outerStrokeColor?: string,
  outerStrokeWidthPx?: number,
): string | null {
  const result = buildStrokedSvgIcon(
    rawSvg,
    size,
    tintColor,
    strokeColor,
    strokeWidthPx,
    outerStrokeColor,
    outerStrokeWidthPx,
  );
  if (!result) return null;

  const x = centerX - result.boxSize / 2;
  const y = centerY - result.boxSize / 2;
  const colorAttrs =
    tintColor && !(strokeColor && strokeWidthPx && strokeWidthPx > 0)
      ? ` color="${escapeXml(tintColor)}" fill="${escapeXml(tintColor)}"`
      : "";

  return `<svg x="${fmt(x)}" y="${fmt(y)}" width="${fmt(result.boxSize)}" height="${fmt(result.boxSize)}" viewBox="${escapeXml(result.viewBox)}"${colorAttrs}>${result.innerMarkup}</svg>`;
}

async function renderMarkerItemsToSvgGroup(
  groupId: string,
  items: MarkerItem[],
  icons: MarkerIconDefinition[],
  markerProjection: MarkerProjectionInput,
  scaleX: number,
  scaleY: number,
  sizeScale: number,
  projectPoint?: (lat: number, lon: number) => { x: number; y: number } | null,
): Promise<string | null> {
  if (items.length === 0 || icons.length === 0) return null;

  const elements: string[] = [];
  const strokeScale = ((scaleX + scaleY) / 2) * sizeScale;

  for (const marker of items) {
    const icon = icons.find((entry) => entry.id === marker.iconId);
    if (!icon) continue;

    let x: number;
    let y: number;
    if (projectPoint) {
      const projected = projectPoint(marker.lat, marker.lon);
      if (!projected) continue;
      x = projected.x + (marker.offsetX ?? 0);
      y = projected.y + (marker.offsetY ?? 0);
    } else {
      const point = projectMarkerToCanvas(marker.lat, marker.lon, markerProjection);
      x = point.x * scaleX + (marker.offsetX ?? 0);
      y = point.y * scaleY + (marker.offsetY ?? 0);
    }
    const size = marker.size * Math.max(scaleX, scaleY) * sizeScale;
    const imageX = x - size / 2;
    const imageY = y - size / 2;
    const strokeWidthPx =
      marker.strokeColor &&
      typeof marker.strokeWidth === "number" &&
      marker.strokeWidth > 0
        ? marker.strokeWidth * strokeScale
        : 0;
    const outerStrokeWidthPx =
      strokeWidthPx > 0 &&
      marker.outerStrokeColor &&
      typeof marker.outerStrokeWidth === "number" &&
      marker.outerStrokeWidth > 0
        ? marker.outerStrokeWidth * strokeScale
        : 0;

    if (marker.labelText) {
      const numbered = buildNumberedCircleSvg({
        size,
        fillColor: marker.color,
        labelText: marker.labelText,
        labelColor: marker.labelColor || marker.strokeColor || "#ffffff",
        strokeColor: strokeWidthPx > 0 ? marker.strokeColor : undefined,
        strokeWidthPx: strokeWidthPx > 0 ? strokeWidthPx : undefined,
        outerStrokeColor:
          outerStrokeWidthPx > 0 ? marker.outerStrokeColor : undefined,
        outerStrokeWidthPx:
          outerStrokeWidthPx > 0 ? outerStrokeWidthPx : undefined,
      });
      const svgX = x - numbered.boxSize / 2;
      const svgY = y - numbered.boxSize / 2;
      elements.push(
        `  <svg x="${fmt(svgX)}" y="${fmt(svgY)}" width="${fmt(numbered.boxSize)}" height="${fmt(numbered.boxSize)}" viewBox="${escapeXml(numbered.viewBox)}">${numbered.innerMarkup}</svg>`,
      );
      continue;
    }

    if (icon.kind === "svg" && icon.svgMarkup) {
      const serialized = serializeInlineSvgIcon(
        icon.svgMarkup,
        x,
        y,
        size,
        marker.color,
        marker.strokeColor,
        strokeWidthPx,
        marker.outerStrokeColor,
        outerStrokeWidthPx,
      );
      if (serialized) {
        elements.push(`  ${serialized}`);
        continue;
      }
    }

    if (icon.dataUrl) {
      let svgSource = parseSvgDataUrl(icon.dataUrl);
      if (!svgSource && icon.dataUrl.toLowerCase().endsWith(".svg")) {
        svgSource = await fetchSvgText(icon.dataUrl);
      }
      if (svgSource) {
        const serialized = serializeInlineSvgIcon(
          svgSource,
          x,
          y,
          size,
          icon.tintWithMarkerColor ? marker.color : null,
          marker.strokeColor,
          strokeWidthPx,
          marker.outerStrokeColor,
          outerStrokeWidthPx,
        );
        if (serialized) {
          elements.push(`  ${serialized}`);
          continue;
        }
      }

      // Raster custom icon fallback
      elements.push(
        `  <image href="${escapeXml(icon.dataUrl)}" x="${fmt(imageX)}" y="${fmt(imageY)}" width="${fmt(size)}" height="${fmt(size)}" preserveAspectRatio="xMidYMid meet" />`,
      );
    }
  }

  if (elements.length === 0) return null;

  return `<g id="overlay-layer-${sanitizeLayerId(groupId)}">\n${elements.join("\n")}\n</g>`;
}

export async function createVectorSvgBlobFromMap({
  map,
  exportWidth,
  exportHeight,
  theme,
  center,
  displayCity,
  displayCountry,
  fontFamily,
  posterTextMode = "classic",
  textBoxes = [],
  showPosterText,
  showPosterCity,
  showPosterCountry,
  showPosterCoords,
  posterTextPositionEnabled,
  posterTextPositionY,
  posterTextScale,
  posterTextStrokeEnabled,
  posterTextStrokeWidth,
  posterTextStrokeColor,
  showOverlay,
  overlayGradients = DEFAULT_OVERLAY_GRADIENTS,
  elevationProfile,
  elevationProfileData,
  elevationPrimaryRoute,
  includeCredits: _includeCredits,
  markers,
  markerIcons,
  routes = [],
  artisticRendering,
  trimRect,
  bleedOptions,
}: VectorSvgOptions): Promise<Blob> {
  await settleLiveMapForExport(map);

  const {
    center: mapCenter,
    zoom,
    pitch,
    bearing,
    style,
    renderWidth,
    renderHeight,
    pixelRatio,
    markerProjection,
    markerScaleX,
    markerScaleY,
    markerSizeScale,
  } = resolveExportRenderParams(map, exportWidth, exportHeight, bleedOptions);

  const isArtisticSvg = artisticRendering?.mode === "artistic";
  let effectiveStyle = style;
  if (isArtisticSvg) {
    const clonedStyle = JSON.parse(JSON.stringify(style)) as typeof style;
    if (clonedStyle.sources) {
      delete clonedStyle.sources[ARTISTIC_WATERWAYS_SOURCE_ID];
      delete clonedStyle.sources[ARTISTIC_TRANSPORT_SOURCE_ID];
    }
    if (Array.isArray(clonedStyle.layers)) {
      clonedStyle.layers = clonedStyle.layers
        .filter(
          (l) =>
            l.id !== ARTISTIC_WATERWAYS_LAYER_ID &&
            l.id !== ARTISTIC_TRANSPORT_LAYER_ID,
        )
        .map((l) => {
          const meta = (l as { metadata?: Record<string, unknown> }).metadata;
          if (meta?.artisticOriginalVisible === true) {
            return {
              ...l,
              layout: {
                ...((l as { layout?: Record<string, unknown> }).layout ?? {}),
                visibility: "visible" as const,
              },
            };
          }
          return l;
        });
    }
    effectiveStyle = clonedStyle;
  }

  const offscreenContainer = createOffscreenContainer(renderWidth, renderHeight);
  document.body.appendChild(offscreenContainer);

  const exportMap = new maplibregl.Map({
    container: offscreenContainer,
    style: effectiveStyle,
    center: [mapCenter.lng, mapCenter.lat],
    zoom,
    pitch,
    maxPitch: MAP_MAX_PITCH,
    bearing,
    interactive: false,
    attributionControl: false,
    pixelRatio,
    transformRequest: transformMapRequest,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  exportMap.on("error", () => {});

  try {
    await waitForMapIdle(exportMap);

    const activeZoom = exportMap.getZoom();
    const scaleX = exportWidth / renderWidth;
    const scaleY = exportHeight / renderHeight;
    const strokeScale = (scaleX + scaleY) / 2;
    const artboardClip: ClipRect = {
      minX: 0,
      minY: 0,
      maxX: exportWidth,
      maxY: exportHeight,
    };

    const exportStyle = exportMap.getStyle();
    const layers = exportStyle.layers ?? [];
    const mapLayerGroups: string[] = [];
    const rasterBackdropSlots: { layerId: string; slotIndex: number }[] = [];
    const symbolLayerSlots: {
      layer: (typeof layers)[number];
      slotIndex: number;
    }[] = [];

    for (const layer of layers) {
      if (isRoute3dLayerId(layer.id)) continue;
      const visibility = String(
        exportMap.getLayoutProperty(layer.id, "visibility") ?? "visible",
      );
      if (visibility === "none") continue;

      if (layer.type === "hillshade" || layer.type === "raster") {
        rasterBackdropSlots.push({
          layerId: layer.id,
          slotIndex: mapLayerGroups.length,
        });
        mapLayerGroups.push("");
        continue;
      }

      if (layer.type === "symbol") {
        symbolLayerSlots.push({
          layer,
          slotIndex: mapLayerGroups.length,
        });
        mapLayerGroups.push("");
        continue;
      }

      if (layer.type === "background") {
        const paint = (layer.paint ?? {}) as Record<string, unknown>;
        const bgColor = evaluateStringStyleExpr(
          exportMap.getPaintProperty(layer.id, "background-color") ??
            paint["background-color"],
          theme.map.land || "#ffffff",
        );
        const bgOpacity = evaluateNumericStyleExpr(
          exportMap.getPaintProperty(layer.id, "background-opacity") ??
            paint["background-opacity"],
          activeZoom,
          1,
        );
        if (bgOpacity <= 0) continue;
        const opacityAttr =
          bgOpacity < 0.999 ? ` opacity="${fmt(bgOpacity)}"` : "";
        mapLayerGroups.push(
          `<g id="map-layer-${sanitizeLayerId(layer.id)}"${opacityAttr}>\n  <rect x="0" y="0" width="${fmt(exportWidth)}" height="${fmt(exportHeight)}" fill="${escapeXml(bgColor)}" />\n</g>`,
        );
        continue;
      }

      if (layer.type === "fill") {
        const paint = (layer.paint ?? {}) as Record<string, unknown>;
        const fillOpacity = evaluateNumericStyleExpr(
          exportMap.getPaintProperty(layer.id, "fill-opacity") ??
            paint["fill-opacity"],
          activeZoom,
          1,
        );
        if (fillOpacity <= 0.001) continue;

        const fillColor = evaluateStringStyleExpr(
          exportMap.getPaintProperty(layer.id, "fill-color") ??
            paint["fill-color"],
          "#000000",
        );

        const features = exportMap.queryRenderedFeatures({
          layers: [layer.id],
        });
        if (features.length === 0) continue;

        const subpaths: string[] = [];
        for (const feature of features) {
          const paths = extractPolygonPathsFromGeometry(
            feature.geometry,
            exportMap,
            scaleX,
            scaleY,
            artboardClip,
          );
          for (const d of paths) {
            if (d) subpaths.push(d);
          }
        }
        if (subpaths.length === 0) continue;

        const opacityAttr =
          fillOpacity < 0.999 ? ` opacity="${fmt(fillOpacity)}"` : "";
        mapLayerGroups.push(
          `<g id="map-layer-${sanitizeLayerId(layer.id)}" fill="${escapeXml(fillColor)}" fill-rule="nonzero" stroke="none"${opacityAttr}>\n  <path d="${subpaths.join(" ")}" />\n</g>`,
        );
        continue;
      }

      if (layer.type === "line") {
        const paint = (layer.paint ?? {}) as Record<string, unknown>;
        const lineOpacity = evaluateNumericStyleExpr(
          exportMap.getPaintProperty(layer.id, "line-opacity") ??
            paint["line-opacity"],
          activeZoom,
          1,
        );
        if (lineOpacity <= 0.001) continue;

        const rawLineWidth = evaluateNumericStyleExpr(
          exportMap.getPaintProperty(layer.id, "line-width") ??
            paint["line-width"],
          activeZoom,
          1,
        );
        const lineWidth = rawLineWidth * strokeScale;
        if (lineWidth <= 0) continue;

        const lineColor = evaluateStringStyleExpr(
          exportMap.getPaintProperty(layer.id, "line-color") ??
            paint["line-color"],
          "#000000",
        );
        const lineCap = String(
          exportMap.getLayoutProperty(layer.id, "line-cap") ?? "butt",
        );
        const lineJoin = String(
          exportMap.getLayoutProperty(layer.id, "line-join") ?? "miter",
        );

        const rawDasharray =
          exportMap.getPaintProperty(layer.id, "line-dasharray") ??
          paint["line-dasharray"];
        let dashAttr = "";
        if (Array.isArray(rawDasharray) && rawDasharray.length >= 2) {
          const scaledDash = rawDasharray
            .map((v) => Number(v) * lineWidth)
            .filter((v) => Number.isFinite(v) && v >= 0);
          if (scaledDash.length >= 2) {
            dashAttr = ` stroke-dasharray="${scaledDash.map(fmt).join(" ")}"`;
          }
        }

        const useArtisticStrokes =
          isArtisticSvg &&
          Boolean(artisticRendering) &&
          ARTISTIC_TARGET_LINE_LAYER_IDS.has(layer.id);

        const pad = useArtisticStrokes
          ? Math.ceil(lineWidth * 3 + 12 * strokeScale)
          : Math.ceil(lineWidth) + 2;
        const lineClipRect: ClipRect = {
          minX: -pad,
          minY: -pad,
          maxX: exportWidth + pad,
          maxY: exportHeight + pad,
        };

        const features = exportMap.queryRenderedFeatures({
          layers: [layer.id],
        });
        if (features.length === 0) continue;

        if (useArtisticStrokes && artisticRendering) {
          const polylines: Point2D[][] = [];
          for (const feature of features) {
            const extracted = extractLinePolylinesFromGeometry(
              feature.geometry,
              exportMap,
              scaleX,
              scaleY,
              lineClipRect,
            );
            for (const poly of extracted) {
              polylines.push(poly);
            }
          }
          if (polylines.length === 0) continue;

          const isRailLayer = layer.id === "rail";
          let dashPx: number | undefined;
          let gapPx: number | undefined;
          if (
            !isRailLayer &&
            Array.isArray(rawDasharray) &&
            rawDasharray.length >= 2
          ) {
            const d0 = Number(rawDasharray[0]) * lineWidth;
            const d1 = Number(rawDasharray[1]) * lineWidth;
            if (Number.isFinite(d0) && Number.isFinite(d1) && d1 > 0) {
              dashPx = Math.max(1.2 * strokeScale, d0);
              gapPx = Math.max(1.8 * strokeScale, d1);
            }
          }

          const artisticGroup = buildArtisticSvgLayerGroup({
            groupId: sanitizeLayerId(layer.id),
            polylines,
            baseWidthPx: lineWidth,
            color: lineColor,
            opacity: lineOpacity,
            strokeScale,
            config: artisticRendering,
            dashPx,
            gapPx,
            isRail: isRailLayer,
          });
          if (artisticGroup) {
            mapLayerGroups.push(artisticGroup);
          }
          continue;
        }

        const subpaths: string[] = [];
        for (const feature of features) {
          const paths = extractLinePathsFromGeometry(
            feature.geometry,
            exportMap,
            scaleX,
            scaleY,
            lineClipRect,
          );
          for (const d of paths) {
            if (d) subpaths.push(d);
          }
        }
        if (subpaths.length === 0) continue;

        const opacityAttr =
          lineOpacity < 0.999 ? ` opacity="${fmt(lineOpacity)}"` : "";
        mapLayerGroups.push(
          `<g id="map-layer-${sanitizeLayerId(layer.id)}" fill="none" stroke="${escapeXml(lineColor)}" stroke-width="${fmt(lineWidth)}" stroke-linecap="${escapeXml(lineCap)}" stroke-linejoin="${escapeXml(lineJoin)}"${dashAttr}${opacityAttr}>\n  <path d="${subpaths.join(" ")}" />\n</g>`,
        );
      }
    }

    if (symbolLayerSlots.length > 0) {
      const placedLabelBoxes: ClipRect[] = [];
      const seenLabels: { key: string; x: number; y: number }[] = [];
      const labelFontStack = fontFamily
        ? `'${fontFamily}', 'Open Sans', 'Noto Sans', sans-serif`
        : "'Open Sans', 'Noto Sans', sans-serif";

      // Process symbol layers in reverse order (topmost layer first) to match
      // MapLibre's collision priority so higher-hierarchy labels always win.
      for (let idx = symbolLayerSlots.length - 1; idx >= 0; idx -= 1) {
        const { layer, slotIndex } = symbolLayerSlots[idx]!;
        const paint = ((layer as { paint?: Record<string, unknown> }).paint ??
          {}) as Record<string, unknown>;
        const layout = ((layer as { layout?: Record<string, unknown> })
          .layout ?? {}) as Record<string, unknown>;

        const textOpacity = evaluateNumericStyleExpr(
          exportMap.getPaintProperty(layer.id, "text-opacity") ??
            paint["text-opacity"],
          activeZoom,
          1,
        );
        if (textOpacity <= 0.001) continue;

        const rawTextSize = evaluateNumericStyleExpr(
          exportMap.getLayoutProperty(layer.id, "text-size") ??
            layout["text-size"],
          activeZoom,
          12,
        );
        const fontSize = rawTextSize * strokeScale;
        if (fontSize <= 0.5) continue;

        const textColor = evaluateStringStyleExpr(
          exportMap.getPaintProperty(layer.id, "text-color") ??
            paint["text-color"],
          theme.ui.text || "#111111",
        );
        const rawHaloColor = evaluateStringStyleExpr(
          exportMap.getPaintProperty(layer.id, "text-halo-color") ??
            paint["text-halo-color"],
          "",
        );
        const rawHaloWidth = evaluateNumericStyleExpr(
          exportMap.getPaintProperty(layer.id, "text-halo-width") ??
            paint["text-halo-width"],
          activeZoom,
          0,
        );
        const haloStrokeWidth = rawHaloWidth * strokeScale * 2;
        const parsedHalo = rawHaloColor
          ? parseSvgColorWithOpacity(rawHaloColor)
          : null;

        const letterSpacingEm = evaluateNumericStyleExpr(
          exportMap.getLayoutProperty(layer.id, "text-letter-spacing") ??
            layout["text-letter-spacing"],
          activeZoom,
          0,
        );
        const rawPadding = evaluateNumericStyleExpr(
          exportMap.getLayoutProperty(layer.id, "text-padding") ??
            layout["text-padding"],
          activeZoom,
          4,
        );
        const labelPadding = rawPadding * strokeScale;
        const textTransform = evaluateStringStyleExpr(
          exportMap.getLayoutProperty(layer.id, "text-transform") ??
            layout["text-transform"],
          "none",
        );

        const rawTextFont =
          exportMap.getLayoutProperty(layer.id, "text-font") ??
          layout["text-font"];
        const primaryFont = Array.isArray(rawTextFont)
          ? String(rawTextFont[0] ?? "")
          : "";
        const fontWeight = /bold/i.test(primaryFont) ? "700" : "400";
        const fontStyle = /italic/i.test(primaryFont) ? "italic" : "normal";

        const features = exportMap
          .queryRenderedFeatures({ layers: [layer.id] })
          .slice()
          .sort((a, b) => {
            const rankA = Number(a.properties?.rank);
            const rankB = Number(b.properties?.rank);
            const safeA = Number.isFinite(rankA) ? rankA : 999;
            const safeB = Number.isFinite(rankB) ? rankB : 999;
            return safeA - safeB;
          });
        if (features.length === 0) continue;

        const svgTexts: string[] = [];
        const dedupeRadius = Math.max(fontSize * 9, 96 * strokeScale);
        const dedupeRadiusSq = dedupeRadius * dedupeRadius;

        for (const feature of features) {
          const label = extractFeatureLabelText(
            feature.properties as Record<string, unknown> | undefined,
            textTransform,
          );
          if (!label) continue;

          const anchor = extractSymbolAnchorPoint(
            feature.geometry,
            exportMap,
            scaleX,
            scaleY,
          );
          if (!anchor) continue;
          if (
            anchor.x < artboardClip.minX ||
            anchor.x > artboardClip.maxX ||
            anchor.y < artboardClip.minY ||
            anchor.y > artboardClip.maxY
          ) {
            continue;
          }

          const dedupeKey = `${layer.id}:${label.toLowerCase()}`;
          let isDuplicate = false;
          for (const prev of seenLabels) {
            if (prev.key !== dedupeKey) continue;
            const dx = prev.x - anchor.x;
            const dy = prev.y - anchor.y;
            if (dx * dx + dy * dy < dedupeRadiusSq) {
              isDuplicate = true;
              break;
            }
          }
          if (isDuplicate) continue;

          const charWidthFactor =
            (textTransform === "uppercase" ? 0.68 : 0.58) + letterSpacingEm;
          const estWidth =
            Math.max(label.length, 2) * fontSize * charWidthFactor;
          const estHeight = fontSize * 1.2;
          const box: ClipRect = {
            minX: anchor.x - estWidth / 2 - labelPadding,
            maxX: anchor.x + estWidth / 2 + labelPadding,
            minY: anchor.y - estHeight / 2 - labelPadding,
            maxY: anchor.y + estHeight / 2 + labelPadding,
          };

          let collides = false;
          for (const placed of placedLabelBoxes) {
            if (rectsOverlap(box, placed)) {
              collides = true;
              break;
            }
          }
          if (collides) continue;

          placedLabelBoxes.push(box);
          seenLabels.push({ key: dedupeKey, x: anchor.x, y: anchor.y });

          svgTexts.push(
            `  <text x="${fmt(anchor.x)}" y="${fmt(anchor.y)}" dy="0.35em">${escapeXml(label)}</text>`,
          );
        }

        if (svgTexts.length === 0) continue;

        const opacityAttr =
          textOpacity < 0.999 ? ` opacity="${fmt(textOpacity)}"` : "";
        const styleAttr =
          fontStyle === "italic" ? ` font-style="italic"` : "";
        const trackingAttr =
          letterSpacingEm > 0.001
            ? ` letter-spacing="${fmt(letterSpacingEm)}em"`
            : "";
        const haloAttrs =
          parsedHalo && haloStrokeWidth > 0.05
            ? ` stroke="${escapeXml(parsedHalo.color)}"${
                parsedHalo.opacity !== null && parsedHalo.opacity < 0.999
                  ? ` stroke-opacity="${fmt(parsedHalo.opacity)}"`
                  : ""
              } stroke-width="${fmt(haloStrokeWidth)}" stroke-linejoin="round" paint-order="stroke fill"`
            : "";

        mapLayerGroups[slotIndex] =
          `<g id="map-layer-${sanitizeLayerId(layer.id)}" fill="${escapeXml(textColor)}" font-family="${escapeXml(labelFontStack)}" font-size="${fmt(fontSize)}" font-weight="${fontWeight}"${styleAttr}${trackingAttr} text-anchor="middle"${haloAttrs}${opacityAttr}>\n${svgTexts.join("\n")}\n</g>`;
      }
    }

    if (rasterBackdropSlots.length > 0) {
      for (const layer of layers) {
        exportMap.setLayoutProperty(layer.id, "visibility", "none");
      }
      await waitForMapIdle(exportMap);

      for (const { layerId, slotIndex } of rasterBackdropSlots) {
        exportMap.setLayoutProperty(layerId, "visibility", "visible");
        await waitForMapIdle(exportMap);

        const backdropCanvas = document.createElement("canvas");
        backdropCanvas.width = exportWidth;
        backdropCanvas.height = exportHeight;
        const backdropCtx = backdropCanvas.getContext("2d");
        if (backdropCtx) {
          backdropCtx.clearRect(0, 0, exportWidth, exportHeight);
          backdropCtx.drawImage(
            exportMap.getCanvas(),
            0,
            0,
            exportWidth,
            exportHeight,
          );
          const dataUrl = backdropCanvas.toDataURL("image/png");
          mapLayerGroups[slotIndex] =
            `<g id="map-layer-${sanitizeLayerId(layerId)}">\n  <image href="${dataUrl}" x="0" y="0" width="${fmt(exportWidth)}" height="${fmt(exportHeight)}" preserveAspectRatio="none" />\n</g>`;
        }

        exportMap.setLayoutProperty(layerId, "visibility", "none");
      }
    }

    const renderedMapLayerGroups = mapLayerGroups.filter(Boolean);
    mapLayerGroups.length = 0;
    mapLayerGroups.push(...renderedMapLayerGroups);

    const defs: string[] = [
      `  <clipPath id="poster-bounds">\n    <rect x="0" y="0" width="${fmt(exportWidth)}" height="${fmt(exportHeight)}" />\n  </clipPath>`,
    ];
    const overlayGroups: string[] = [];

    const tx = trimRect?.x ?? 0;
    const ty = trimRect?.y ?? 0;
    const tw = trimRect?.width ?? exportWidth;
    const th = trimRect?.height ?? exportHeight;

    if (showOverlay) {
      const fadeRects: string[] = [];
      const fallbackBg = theme.ui.bg || "#ffffff";
      const bottomTrimEdge = ty + th;
      const { top, bottom } = overlayGradients;

      if (top.enabled && top.end > top.start) {
        const topColor = escapeXml(resolveEdgeGradientColor(top, fallbackBg));
        const yStart = ty + (top.start / 100) * th;
        const yMiddle = ty + (top.middle / 100) * th;
        const yEnd = ty + (top.end / 100) * th;

        if (ty > 0 && top.start === 0) {
          fadeRects.push(
            `  <rect x="0" y="0" width="${fmt(exportWidth)}" height="${fmt(ty)}" fill="${topColor}" />`,
          );
        }
        if (yMiddle > yStart) {
          fadeRects.push(
            `  <rect x="0" y="${fmt(yStart)}" width="${fmt(exportWidth)}" height="${fmt(yMiddle - yStart)}" fill="${topColor}" />`,
          );
        }
        if (yEnd > yMiddle) {
          defs.push(
            `  <linearGradient id="poster-fade-top" x1="0" y1="0" x2="0" y2="1">\n    <stop offset="0%" stop-color="${topColor}" stop-opacity="1" />\n    <stop offset="100%" stop-color="${topColor}" stop-opacity="0" />\n  </linearGradient>`,
          );
          fadeRects.push(
            `  <rect x="0" y="${fmt(yMiddle)}" width="${fmt(exportWidth)}" height="${fmt(yEnd - yMiddle)}" fill="url(#poster-fade-top)" />`,
          );
        }
      }

      if (bottom.enabled && bottom.end > bottom.start) {
        const bottomColor = escapeXml(
          resolveEdgeGradientColor(bottom, fallbackBg),
        );
        const yStart = bottomTrimEdge - (bottom.start / 100) * th;
        const yMiddle = bottomTrimEdge - (bottom.middle / 100) * th;
        const yEnd = bottomTrimEdge - (bottom.end / 100) * th;

        if (bottomTrimEdge < exportHeight && bottom.start === 0) {
          fadeRects.push(
            `  <rect x="0" y="${fmt(bottomTrimEdge)}" width="${fmt(exportWidth)}" height="${fmt(exportHeight - bottomTrimEdge)}" fill="${bottomColor}" />`,
          );
        }
        if (yStart > yMiddle) {
          fadeRects.push(
            `  <rect x="0" y="${fmt(yMiddle)}" width="${fmt(exportWidth)}" height="${fmt(yStart - yMiddle)}" fill="${bottomColor}" />`,
          );
        }
        if (yMiddle > yEnd) {
          defs.push(
            `  <linearGradient id="poster-fade-bottom" x1="0" y1="1" x2="0" y2="0">\n    <stop offset="0%" stop-color="${bottomColor}" stop-opacity="1" />\n    <stop offset="100%" stop-color="${bottomColor}" stop-opacity="0" />\n  </linearGradient>`,
          );
          fadeRects.push(
            `  <rect x="0" y="${fmt(yEnd)}" width="${fmt(exportWidth)}" height="${fmt(yMiddle - yEnd)}" fill="url(#poster-fade-bottom)" />`,
          );
        }
      }

      if (fadeRects.length > 0) {
        overlayGroups.push(
          `<g id="overlay-layer-fades">\n${fadeRects.join("\n")}\n</g>`,
        );
      }
    }

    const visibleRoutes = routes.filter(
      (route) => route.visible && route.segments.length > 0,
    );
    const useMapProjector = pitch > 0.01 || Boolean(exportMap.getTerrain());
    const projectExportUnoccluded = useMapProjector
      ? (lat: number, lon: number) => {
          try {
            const pt = exportMap.project([lon, lat]);
            if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
            return { x: pt.x * markerScaleX, y: pt.y * markerScaleY };
          } catch {
            return null;
          }
        }
      : undefined;
    const projectExportWithOcclusion = useMapProjector
      ? (lat: number, lon: number) => {
          if (isLngLatOccludedByTerrain(exportMap, lat, lon)) return null;
          return projectExportUnoccluded ? projectExportUnoccluded(lat, lon) : null;
        }
      : undefined;

    if (visibleRoutes.length > 0) {
      const widthScale = ((markerScaleX + markerScaleY) / 2) * markerSizeScale;
      const usedRouteLayerIds = new Set<string>();

      for (let routeIdx = 0; routeIdx < visibleRoutes.length; routeIdx += 1) {
        const route = visibleRoutes[routeIdx];
        const routeSubpaths: string[] = [];

        const width = Math.max(0.5, route.strokeWidth * widthScale);
        const outline = resolveRouteOutline(route);
        const outline2 = resolveRouteOutline2(route);
        const hasOutline = outline.enabled && outline.width > 0;
        const outlineTotalWidth = hasOutline
          ? width + outline.width * widthScale * 2
          : width;
        const outline2TotalWidth = outline2.active
          ? width + (outline.width + outline2.width) * widthScale * 2
          : outlineTotalWidth;
        const pad = Math.ceil(outline2TotalWidth) + 2;
        const routeClip: ClipRect = {
          minX: -pad,
          minY: -pad,
          maxX: exportWidth + pad,
          maxY: exportHeight + pad,
        };
        const dashAttr =
          route.lineStyle === "dashed"
            ? ` stroke-dasharray="${fmt(ROUTE_DASH_PATTERN[0] * width)} ${fmt(ROUTE_DASH_PATTERN[1] * width)}"`
            : "";
        const opacityAttr =
          route.opacity < 0.999 ? ` stroke-opacity="${fmt(route.opacity)}"` : "";

        const isTerrain3d = Boolean(exportMap.getTerrain());
        const routeForProjection = isTerrain3d
          ? densifyRoutesFor3dTerrain([route], exportMap, { maxEdgePx: 12 })[0]!
          : route;
        const routeProjector = useMapProjector
          ? createMaplibre3dRouteProjector(exportMap, {
              scaleX: markerScaleX,
              scaleY: markerScaleY,
              viewportWidth: exportWidth,
              viewportHeight: exportHeight,
              checkOcclusion: isTerrain3d,
              occlusionStridePx: 4,
            })
          : (lat: number, lon: number) => {
              const pt = projectMarkerToCanvas(lat, lon, markerProjection);
              return { x: pt.x * markerScaleX, y: pt.y * markerScaleY };
            };

        const { segments: projectedSegments } = resolveProjectedRouteGeometry(
          routeForProjection,
          routeProjector,
          widthScale,
        );

        for (const projected of projectedSegments) {
          if (projected.length < 2) continue;
          const clipped = clipPolylineToRect(projected, routeClip);
          for (const poly of clipped) {
            const d = polylineToPathData(poly);
            if (d) {
              routeSubpaths.push(d);
            }
          }
        }

        if (routeSubpaths.length > 0) {
          const combinedD = routeSubpaths.join(" ");
          const combinedPaths: string[] = [];
          if (outline2.active) {
            combinedPaths.push(
              `  <path d="${combinedD}" fill="none" stroke="${escapeXml(outline2.color)}" stroke-width="${fmt(outline2TotalWidth)}" stroke-linecap="round" stroke-linejoin="round"${opacityAttr} />`,
            );
          }
          if (hasOutline) {
            combinedPaths.push(
              `  <path d="${combinedD}" fill="none" stroke="${escapeXml(outline.color)}" stroke-width="${fmt(outlineTotalWidth)}" stroke-linecap="round" stroke-linejoin="round"${opacityAttr} />`,
            );
          }
          combinedPaths.push(
            `  <path d="${combinedD}" fill="none" stroke="${escapeXml(route.color)}" stroke-width="${fmt(width)}" stroke-linecap="round" stroke-linejoin="round"${dashAttr}${opacityAttr} />`,
          );

          const baseLabel = route.label?.trim() || `Route ${routeIdx + 1}`;
          const baseSlug = sanitizeLayerId(baseLabel) || `route-${routeIdx + 1}`;
          let layerId = `overlay-layer-route-${routeIdx + 1}-${baseSlug}`;
          let suffix = 2;
          while (usedRouteLayerIds.has(layerId)) {
            layerId = `overlay-layer-route-${routeIdx + 1}-${baseSlug}-${suffix}`;
            suffix += 1;
          }
          usedRouteLayerIds.add(layerId);

          const layerLabel = escapeXml(`Route: ${baseLabel}`);
          overlayGroups.push(
            `<g id="${layerId}" inkscape:groupmode="layer" inkscape:label="${layerLabel}" data-name="${layerLabel}">\n${combinedPaths.join("\n")}\n</g>`,
          );
        }
      }
    }

    if (visibleRoutes.length > 0 && markerIcons.length > 0) {
      for (let routeIdx = 0; routeIdx < visibleRoutes.length; routeIdx += 1) {
        const route = visibleRoutes[routeIdx];
        const endpointItems = routeEndpointMarkerItems(
          [route],
          {
            project:
              projectExportUnoccluded ??
              ((lat, lon) => {
                const p = projectMarkerToCanvas(lat, lon, markerProjection);
                return { x: p.x * markerScaleX, y: p.y * markerScaleY };
              }),
            sizeScale: Math.max(markerScaleX, markerScaleY) * markerSizeScale,
            strokeScale: ((markerScaleX + markerScaleY) / 2) * markerSizeScale,
          },
          elevationProfile?.unit ?? "ft",
        );
        if (endpointItems.length === 0) continue;
        const baseLabel = route.label?.trim() || `Route ${routeIdx + 1}`;
        const baseSlug = sanitizeLayerId(baseLabel) || `route-${routeIdx + 1}`;
        const endpointGroup = await renderMarkerItemsToSvgGroup(
          `route-endpoints-${routeIdx + 1}-${baseSlug}`,
          endpointItems,
          markerIcons,
          markerProjection,
          markerScaleX,
          markerScaleY,
          markerSizeScale,
          projectExportWithOcclusion,
        );
        if (endpointGroup) {
          const layerLabel = escapeXml(`Route Endpoints: ${baseLabel}`);
          overlayGroups.push(
            endpointGroup.replace(
              /^<g /,
              `<g inkscape:groupmode="layer" inkscape:label="${layerLabel}" data-name="${layerLabel}" `,
            ),
          );
        }
      }
    }

    if (markers.length > 0 && markerIcons.length > 0) {
      const markerGroup = await renderMarkerItemsToSvgGroup(
        "markers",
        markers,
        markerIcons,
        markerProjection,
        markerScaleX,
        markerScaleY,
        markerSizeScale,
        projectExportWithOcclusion,
      );
      if (markerGroup) overlayGroups.push(markerGroup);
    }

    // Typography layer — native editable <text> and <line> elements
    const textElements: string[] = [];
    const textColor = theme.ui?.text || "#111111";
    const titleFontFamily = fontFamily
      ? `'${fontFamily}', 'Open Sans', sans-serif`
      : "'Open Sans', sans-serif";
    const bodyFontFamily = fontFamily
      ? `'${fontFamily}', 'Open Sans', sans-serif`
      : "'Open Sans', sans-serif";

    const dimScale = Math.max(
      0.45,
      Math.min(tw, th) / TEXT_DIMENSION_REFERENCE_PX,
    );

    if (posterTextMode === "custom") {
      const measureCanvas =
        typeof document !== "undefined"
          ? document.createElement("canvas")
          : null;
      const measureCtx = measureCanvas?.getContext("2d") ?? null;

      textBoxes.forEach((box, boxIdx) => {
        if (!box.visible) return;
        const displayText = resolveTextBoxDisplayText(box);
        const lines = displayText.split(/\r?\n/);
        if (lines.every((line) => line.length === 0)) return;

        const fontSizePx = box.fontSize * dimScale;
        const svgFontFamily = resolveTextBoxFontStack(box.fontFamily, "'");
        const canvasFontFamily = resolveTextBoxFontStack(box.fontFamily, '"');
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

        let maxLineWidth = 0;
        if (measureCtx) {
          measureCtx.font = `${box.fontWeight} ${fontSizePx}px ${canvasFontFamily}`;
          for (const line of lines) {
            if (!line) continue;
            const chars = Array.from(line);
            const rawWidth =
              Math.abs(letterSpacingPx) < 0.01 || chars.length <= 1
                ? measureCtx.measureText(line).width
                : chars.reduce(
                    (sum, ch) => sum + measureCtx.measureText(ch).width,
                    0,
                  ) +
                  (chars.length - 1) * letterSpacingPx;
            if (rawWidth > maxLineWidth) maxLineWidth = rawWidth;
          }
        } else {
          for (const line of lines) {
            const est =
              line.length * (fontSizePx * 0.56 + Math.max(0, letterSpacingPx));
            if (est > maxLineWidth) maxLineWidth = est;
          }
        }

        const anchor =
          box.align === "left"
            ? "start"
            : box.align === "right"
              ? "end"
              : "middle";
        const anchorX =
          box.align === "left"
            ? -maxLineWidth / 2
            : box.align === "right"
              ? maxLineWidth / 2
              : 0;

        const cx = tx + tw * box.x;
        const cy = ty + th * box.y;
        const transform =
          Math.abs(box.rotation) > 0.01
            ? `translate(${fmt(cx)}, ${fmt(cy)}) rotate(${fmt(box.rotation)})`
            : `translate(${fmt(cx)}, ${fmt(cy)})`;

        const opacityAttr =
          box.opacity < 0.999 ? ` opacity="${fmt(box.opacity)}"` : "";
        const strokeAttr =
          strokeActive && strokePx > 0
            ? ` stroke="${escapeXml(strokeColor)}" stroke-width="${fmt(strokePx)}" stroke-linejoin="round" paint-order="stroke fill"`
            : "";
        const letterSpacingAttr =
          Math.abs(letterSpacingPx) >= 0.05
            ? ` letter-spacing="${fmt(letterSpacingPx)}"`
            : "";

        const label = escapeXml(getTextBoxSummaryTitle(box, boxIdx));
        const lineNodes: string[] = [];
        lines.forEach((line, lineIdx) => {
          if (!line) return;
          const lineY = -totalHeight / 2 + lineIdx * lineStep;
          lineNodes.push(
            `    <text x="${fmt(anchorX)}" y="${fmt(lineY)}" dy="0.35em" text-anchor="${anchor}" fill="${escapeXml(fillColor)}"${strokeAttr}${letterSpacingAttr} font-family="${escapeXml(svgFontFamily)}" font-size="${fmt(fontSizePx)}" font-weight="${box.fontWeight}" xml:space="preserve">${escapeXml(line)}</text>`,
          );
        });

        if (lineNodes.length > 0) {
          textElements.push(
            `  <g id="textbox-${boxIdx + 1}" inkscape:label="${label}" data-name="${label}" transform="${transform}"${opacityAttr}>\n${lineNodes.join("\n")}\n  </g>`,
          );
        }
      });
    } else {
      const textLayout = computePosterTextLayout(
        resolvePosterTextVisibility(showPosterText, {
          showCity: showPosterCity,
          showCountry: showPosterCountry,
          showCoords: showPosterCoords,
        }),
        {
          enabled: Boolean(posterTextPositionEnabled),
          positionY: posterTextPositionY ?? 0,
        },
        posterTextScale,
      );

      if (textLayout.hasAnyText) {
        const cityLabel = formatCityLabel(displayCity);
        const cityFontSize =
          CITY_FONT_BASE_PX *
          dimScale *
          computeCityFontScale(displayCity) *
          textLayout.fontScale;
        const countryFontSize =
          COUNTRY_FONT_BASE_PX * dimScale * textLayout.fontScale;
        const coordinateFontSize =
          COORDS_FONT_BASE_PX * dimScale * textLayout.fontScale;
        const centerX = tx + tw * 0.5;
        const cityY = ty + th * textLayout.cityYRatio;
        const lineY = ty + th * textLayout.dividerYRatio;
        const countryY = ty + th * textLayout.countryYRatio;
        const coordinatesY = ty + th * textLayout.coordsYRatio;

        const strokeActive = Boolean(posterTextStrokeEnabled);
        const strokeEm = strokeActive
          ? posterTextStrokeWidthToEm(posterTextStrokeWidth)
          : 0;
        const strokeColor = strokeActive
          ? resolvePosterTextStrokeColor(posterTextStrokeColor, theme.ui?.bg)
          : "";
        const strokeAttrs = (fontSize: number) =>
          strokeActive
            ? ` stroke="${escapeXml(strokeColor)}" stroke-width="${fmt(fontSize * strokeEm)}" stroke-linejoin="round" paint-order="stroke fill"`
            : "";

        if (textLayout.showCity) {
          textElements.push(
            `  <text x="${fmt(centerX)}" y="${fmt(cityY)}" dy="0.35em" text-anchor="middle" fill="${escapeXml(textColor)}"${strokeAttrs(cityFontSize)} font-family="${escapeXml(titleFontFamily)}" font-size="${fmt(cityFontSize)}" font-weight="700">${escapeXml(cityLabel)}</text>`,
          );
        }
        if (textLayout.showDivider) {
          textElements.push(
            `  <line x1="${fmt(tx + tw * 0.4)}" y1="${fmt(lineY)}" x2="${fmt(tx + tw * 0.6)}" y2="${fmt(lineY)}" stroke="${escapeXml(textColor)}" stroke-width="${fmt(3 * dimScale * Math.sqrt(textLayout.fontScale))}" />`,
          );
        }
        if (textLayout.showCountry) {
          textElements.push(
            `  <text x="${fmt(centerX)}" y="${fmt(countryY)}" dy="0.35em" text-anchor="middle" fill="${escapeXml(textColor)}"${strokeAttrs(countryFontSize)} font-family="${escapeXml(titleFontFamily)}" font-size="${fmt(countryFontSize)}" font-weight="300">${escapeXml(displayCountry.toUpperCase())}</text>`,
          );
        }
        if (textLayout.showCoords) {
          textElements.push(
            `  <text x="${fmt(centerX)}" y="${fmt(coordinatesY)}" dy="0.35em" text-anchor="middle" fill="${escapeXml(textColor)}"${strokeAttrs(coordinateFontSize)} opacity="0.75" font-family="${escapeXml(bodyFontFamily)}" font-size="${fmt(coordinateFontSize)}" font-weight="400">${escapeXml(formatCoordinates(center.lat, center.lon))}</text>`,
          );
        }
      }
    }

    if (textElements.length > 0) {
      overlayGroups.push(
        `<g id="overlay-layer-text">\n${textElements.join("\n")}\n</g>`,
      );
    }

    if (elevationProfile?.enabled && elevationProfileData) {
      const elevationGroup = buildElevationProfileSvgGroup(
        exportWidth,
        exportHeight,
        elevationProfile,
        elevationProfileData,
        theme,
        fontFamily ?? "",
        elevationPrimaryRoute ?? visibleRoutes[0] ?? routes[0] ?? null,
        trimRect,
      );
      if (elevationGroup) {
        overlayGroups.push(elevationGroup);
      }
    }

    const hasBleedArea =
      Boolean(trimRect) &&
      ((bleedOptions?.bleedRatioX ?? 0) > 0 ||
        (bleedOptions?.bleedRatioY ?? 0) > 0 ||
        tx > 0.01 ||
        ty > 0.01 ||
        tw < exportWidth - 0.01 ||
        th < exportHeight - 0.01);

    if (hasBleedArea) {
      overlayGroups.push(
        `<g id="TRIM_AREA" data-name="TRIM AREA">\n  <rect x="${fmt(tx)}" y="${fmt(ty)}" width="${fmt(tw)}" height="${fmt(th)}" fill="none" stroke="none" />\n</g>`,
      );
    }

    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${fmt(exportWidth)}" height="${fmt(exportHeight)}" viewBox="0 0 ${fmt(exportWidth)} ${fmt(exportHeight)}">
<defs>
${defs.join("\n")}
</defs>
<g id="poster-artboard" inkscape:groupmode="layer" inkscape:label="Poster" clip-path="url(#poster-bounds)">
${mapLayerGroups.join("\n")}
${overlayGroups.join("\n")}
</g>
</svg>`;

    return new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  } finally {
    exportMap.remove();
    offscreenContainer.remove();
  }
}
