import maplibregl from "maplibre-gl";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import { MAP_OVERZOOM_SCALE } from "@/features/map/infrastructure/constants";
import {
  DEFAULT_ARTISTIC_BLEND_STRENGTH,
  normalizeArtisticBlendMode,
  normalizeArtisticLineStyle,
  normalizeArtisticLineWeight,
  normalizeArtisticPercent,
  type ArtisticBlendMode,
  type ArtisticLineStyle,
  type ArtisticRenderingConfig,
} from "@/features/map/domain/artisticRendering";
import {
  getOrRenderPapercutLandSurface,
  resolvePapercutRampColors,
  type PapercutLandSurfaceSample,
  type PapercutPalette,
} from "@/features/map/infrastructure/papercutTerrain";
import {
  getOrRenderWatercolorLandSurface,
  normalizeWatercolorBrushStyle,
  type WatercolorBrushStyle,
} from "@/features/map/infrastructure/watercolorTerrain";

export const ARTISTIC_LINES_PROTOCOL_ID = "tommap-artistic-lines";
export const ARTISTIC_WATERWAYS_SOURCE_ID = "tommap-artistic-waterways-source";
export const ARTISTIC_WATERWAYS_LAYER_ID = "tommap-artistic-waterways-layer";
export const ARTISTIC_TRANSPORT_SOURCE_ID = "tommap-artistic-transport-source";
export const ARTISTIC_TRANSPORT_LAYER_ID = "tommap-artistic-transport-layer";

const SOURCE_MAX_ZOOM = 14;
const TILE_DISPLAY_PX = 256;
const TILE_RENDER_SCALE = 2; // 512x512 HiDPI tiles for crisp ink/graphite detail
const TILE_PX = TILE_DISPLAY_PX * TILE_RENDER_SCALE;
const TILE_CLIP_PAD = 28;
const OVERZOOM_LINE_WIDTH_SCALE = Math.pow(MAP_OVERZOOM_SCALE, 0.8);

const RAW_VECTOR_TILE_CACHE_LIMIT = 96;
const RENDERED_PNG_CACHE_LIMIT = 200;

type ArtisticLayerGroup = "waterways" | "transport";
type PathStyleMode = "solid" | "dashed" | "dotted";

export interface ArtisticPoint2D {
  x: number;
  y: number;
}

interface DecodedLineBucket {
  waterway: ArtisticPoint2D[][];
  rail: ArtisticPoint2D[][];
  path: ArtisticPoint2D[][];
  minorLow: ArtisticPoint2D[][];
  minorMid: ArtisticPoint2D[][];
  minorHigh: ArtisticPoint2D[][];
  major: ArtisticPoint2D[][];
  extent: number;
}

const EMPTY_BUCKET: DecodedLineBucket = {
  waterway: [],
  rail: [],
  path: [],
  minorLow: [],
  minorMid: [],
  minorHigh: [],
  major: [],
  extent: 4096,
};

const WATERWAY_CLASSES = new Set(["river", "canal", "stream", "ditch"]);
const RAIL_CLASSES = new Set(["rail", "transit"]);
const PATH_CLASSES = new Set(["path", "pedestrian", "cycleway", "track"]);
const MAJOR_CLASSES = new Set(["motorway"]);
const MINOR_HIGH_CLASSES = new Set([
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "motorway_link",
  "trunk",
  "trunk_link",
]);
const MINOR_MID_CLASSES = new Set(["tertiary", "tertiary_link", "minor"]);
const MINOR_LOW_CLASSES = new Set([
  "residential",
  "living_street",
  "unclassified",
  "road",
  "street",
  "street_limited",
  "service",
]);

// Zoom width curves matching maplibreStyle.ts so road/path/rail/waterway
// relative visual hierarchy stays 100% faithful to Standard mode.
const WATERWAY_WIDTH_STOPS: [number, number][] = [
  [0, 0.2],
  [6, 0.34],
  [12, 0.8],
  [18, 2.4],
];
const RAIL_WIDTH_STOPS: [number, number][] = [
  [3, 0.4],
  [6, 0.7],
  [10, 1.0],
  [18, 1.5],
];
const PATH_OVERVIEW_WIDTH_STOPS: [number, number][] = [
  [5, 0.06],
  [8, 0.1],
  [11, 0.2],
];
const PATH_DETAIL_WIDTH_STOPS: [number, number][] = [
  [8, 0.2],
  [12, 0.42],
  [16, 0.85],
  [18, 1.3],
];
const MINOR_LOW_OVERVIEW_WIDTH_STOPS: [number, number][] = [
  [0, 0.06],
  [4, 0.1],
  [8, 0.18],
  [11, 0.3],
];
const MINOR_LOW_DETAIL_WIDTH_STOPS: [number, number][] = [
  [6, 0.24],
  [10, 0.44],
  [14, 0.84],
  [18, 1.65],
];
const MINOR_MID_OVERVIEW_WIDTH_STOPS: [number, number][] = [
  [0, 0.08],
  [4, 0.14],
  [8, 0.24],
  [11, 0.36],
];
const MINOR_MID_DETAIL_WIDTH_STOPS: [number, number][] = [
  [6, 0.34],
  [10, 0.62],
  [14, 1.2],
  [18, 2.35],
];
const MINOR_HIGH_OVERVIEW_WIDTH_STOPS: [number, number][] = [
  [0, 0.1],
  [4, 0.18],
  [8, 0.3],
  [11, 0.46],
];
const MINOR_HIGH_DETAIL_WIDTH_STOPS: [number, number][] = [
  [6, 0.46],
  [10, 0.8],
  [14, 1.48],
  [18, 2.7],
];
const MAJOR_WIDTH_STOPS: [number, number][] = [
  [0, 0.36],
  [3, 0.52],
  [9, 1.1],
  [14, 2.05],
  [18, 3.3],
];

const decodedTileCache = new Map<string, DecodedLineBucket>();
const inFlightTileDecode = new Map<string, Promise<DecodedLineBucket>>();
const renderedPngCache = new Map<string, ArrayBuffer>();

let cachedTileTemplate: string | null = null;
let inFlightTileTemplate: Promise<string | null> | null = null;
let artisticProtocolRegistered = false;

function lruGet<K, V>(map: Map<K, V>, key: K): V | undefined {
  const existing = map.get(key);
  if (existing !== undefined) {
    map.delete(key);
    map.set(key, existing);
  }
  return existing;
}

function lruSet<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= limit) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

function evalStops(stops: [number, number][], zoom: number): number {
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

function encodeColorHex(hex: string): string {
  return hex.replace(/^#/, "").trim().toLowerCase();
}

function decodeColorHex(param: string | null, fallback: string): string {
  if (!param) return fallback;
  const clean = param.replace(/^#/, "").trim();
  if (/^[0-9a-f]{6}$/i.test(clean)) return `#${clean}`;
  return fallback;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace(/^#/, "").trim();
  if (!/^[0-9a-f]{6}$/i.test(clean)) {
    return `rgba(20,24,30,${alpha.toFixed(3)})`;
  }
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function darkenHex(hex: string, factor = 0.78): string {
  const clean = hex.replace(/^#/, "").trim();
  if (!/^[0-9a-f]{6}$/i.test(clean)) return hex;
  const r = Math.round(Number.parseInt(clean.slice(0, 2), 16) * factor);
  const g = Math.round(Number.parseInt(clean.slice(2, 4), 16) * factor);
  const b = Math.round(Number.parseInt(clean.slice(4, 6), 16) * factor);
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Fast deterministic 2D world-space value noise (seamless across tile seams!)
 * ────────────────────────────────────────────────────────────────────────── */

function hash2i(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function smoothNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash2i(ix, iy, seed);
  const b = hash2i(ix + 1, iy, seed);
  const c = hash2i(ix, iy + 1, seed);
  const d = hash2i(ix + 1, iy + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Signed smooth noise in [-1, 1] continuous in world-pixel coordinates. */
function signedNoise2D(wx: number, wy: number, freq: number, seed: number): number {
  return smoothNoise2D(wx * freq, wy * freq, seed) * 2 - 1;
}

/** Two-octave fBm in [-1, 1] for organic hand tremor & pressure drift. */
function fbm2D(wx: number, wy: number, freq: number, seed: number): number {
  return (
    signedNoise2D(wx, wy, freq, seed) * 0.68 +
    signedNoise2D(wx, wy, freq * 2.15, seed + 31) * 0.32
  );
}

/* ──────────────────────────────────────────────────────────────────────────
 * Shared Polyline Resampling, Organic Wobble, Dash Slicing & Ribbon Builder
 * ────────────────────────────────────────────────────────────────────────── */

interface SampledVertex {
  x: number;
  y: number;
  wx: number;
  wy: number;
  nx: number; // unit normal x
  ny: number; // unit normal y
  tx: number; // unit tangent x
  ty: number; // unit tangent y
  t: number; // 0..1 along polyline
  dist: number; // cumulative px distance
  turnSharpness: number; // 0 = straight, 1 = sharp corner
}

function resamplePolyline(
  rawPts: ArtisticPoint2D[],
  stepPx: number,
  worldOffsetX: number,
  worldOffsetY: number,
): SampledVertex[] {
  if (rawPts.length < 2) return [];

  // Measure total length and collect corner sharpness at original vertices
  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 1; i < rawPts.length; i += 1) {
    const dx = rawPts[i]!.x - rawPts[i - 1]!.x;
    const dy = rawPts[i]!.y - rawPts[i - 1]!.y;
    const len = Math.hypot(dx, dy);
    segLens.push(len);
    totalLen += len;
  }
  if (totalLen < 0.35) return [];

  const dense: { x: number; y: number; dist: number; sharp: number }[] = [];
  let accDist = 0;

  for (let i = 0; i < rawPts.length - 1; i += 1) {
    const p0 = rawPts[i]!;
    const p1 = rawPts[i + 1]!;
    const len = segLens[i]!;
    if (len < 0.05) continue;

    let cornerSharp = 0;
    if (i > 0 && segLens[i - 1]! > 0.2) {
      const prev = rawPts[i - 1]!;
      const ux0 = (p0.x - prev.x) / segLens[i - 1]!;
      const uy0 = (p0.y - prev.y) / segLens[i - 1]!;
      const ux1 = (p1.x - p0.x) / len;
      const uy1 = (p1.y - p0.y) / len;
      const dot = Math.max(-1, Math.min(1, ux0 * ux1 + uy0 * uy1));
      cornerSharp = Math.max(0, (1 - dot) * 0.5);
    }

    const steps = Math.max(1, Math.ceil(len / stepPx));
    for (let s = 0; s < steps; s += 1) {
      if (i > 0 && s === 0) {
        if (dense.length > 0) {
          dense[dense.length - 1]!.sharp = Math.max(
            dense[dense.length - 1]!.sharp,
            cornerSharp,
          );
        }
        continue;
      }
      const frac = s / steps;
      dense.push({
        x: p0.x + (p1.x - p0.x) * frac,
        y: p0.y + (p1.y - p0.y) * frac,
        dist: accDist + len * frac,
        sharp: s === 0 ? cornerSharp : 0,
      });
    }
    accDist += len;
  }

  const last = rawPts[rawPts.length - 1]!;
  dense.push({ x: last.x, y: last.y, dist: totalLen, sharp: 0 });
  if (dense.length < 2) return [];

  const out: SampledVertex[] = new Array(dense.length);
  const invTotal = totalLen > 0 ? 1 / totalLen : 0;

  for (let i = 0; i < dense.length; i += 1) {
    const cur = dense[i]!;
    const prev = dense[Math.max(0, i - 1)]!;
    const next = dense[Math.min(dense.length - 1, i + 1)]!;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const mag = Math.hypot(dx, dy) || 1;
    const tx = dx / mag;
    const ty = dy / mag;
    out[i] = {
      x: cur.x,
      y: cur.y,
      wx: worldOffsetX + cur.x,
      wy: worldOffsetY + cur.y,
      tx,
      ty,
      nx: -ty,
      ny: tx,
      t: cur.dist * invTotal,
      dist: cur.dist,
      turnSharpness: cur.sharp,
    };
  }

  return out;
}

/** Splits a polyline into dashed/dotted sub-polylines when a layer uses dashes (e.g. trails/rail). */
function slicePolylineIntoDashes(
  pts: ArtisticPoint2D[],
  dashPx: number,
  gapPx: number,
): ArtisticPoint2D[][] {
  if (pts.length < 2 || dashPx <= 0 || gapPx <= 0) return [pts];
  const cycle = dashPx + gapPx;
  const result: ArtisticPoint2D[][] = [];
  let current: ArtisticPoint2D[] = [];
  let cursor = 0;

  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    if (segLen < 0.05) continue;

    let pos = 0;
    while (pos < segLen) {
      const phase = cursor % cycle;
      const inDash = phase < dashPx;
      const remainInPhase = inDash ? dashPx - phase : cycle - phase;
      const step = Math.min(remainInPhase, segLen - pos);
      const t0 = pos / segLen;
      const t1 = (pos + step) / segLen;

      if (inDash) {
        const p0 = { x: a.x + (b.x - a.x) * t0, y: a.y + (b.y - a.y) * t0 };
        const p1 = { x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 };
        if (current.length === 0) {
          current.push(p0, p1);
        } else {
          const tail = current[current.length - 1]!;
          if (Math.hypot(tail.x - p0.x, tail.y - p0.y) > 0.5) {
            if (current.length >= 2) result.push(current);
            current = [p0, p1];
          } else {
            current.push(p1);
          }
        }
      } else if (current.length >= 2) {
        result.push(current);
        current = [];
      }

      pos += step;
      cursor += step;
    }
  }

  if (current.length >= 2) result.push(current);
  return result;
}

/** Displaces vertices organically along their normals using continuous world-space noise. */
function displaceVertices(
  verts: SampledVertex[],
  ampPx: number,
  freq: number,
  seed: number,
  lateralBiasPx = 0,
): ArtisticPoint2D[] {
  const pts: ArtisticPoint2D[] = new Array(verts.length);
  for (let i = 0; i < verts.length; i += 1) {
    const v = verts[i]!;
    const offset =
      (ampPx > 0.001 ? fbm2D(v.wx, v.wy, freq, seed) * ampPx : 0) +
      lateralBiasPx;
    pts[i] = {
      x: v.x + v.nx * offset,
      y: v.y + v.ny * offset,
    };
  }
  return pts;
}

/** Builds a smooth variable-width closed ribbon outline (left edge + rounded end + right edge). */
function buildVariableWidthRibbon(
  centerPts: ArtisticPoint2D[],
  verts: SampledVertex[],
  halfWidths: number[],
): ArtisticPoint2D[] {
  const n = centerPts.length;
  if (n < 2) return [];

  const left: ArtisticPoint2D[] = [];
  const right: ArtisticPoint2D[] = [];

  for (let i = 0; i < n; i += 1) {
    const p = centerPts[i]!;
    const v = verts[i]!;
    const hw = Math.max(0.08, halfWidths[i]!);
    left.push({ x: p.x + v.nx * hw, y: p.y + v.ny * hw });
    right.push({ x: p.x - v.nx * hw, y: p.y - v.ny * hw });
  }

  // Add subtle rounded start/end tip vertices so ribbons never look clipped flat
  const startP = centerPts[0]!;
  const startV = verts[0]!;
  const startHw = Math.max(0.08, halfWidths[0]!);
  const endP = centerPts[n - 1]!;
  const endV = verts[n - 1]!;
  const endHw = Math.max(0.08, halfWidths[n - 1]!);

  const polygon: ArtisticPoint2D[] = [];
  polygon.push({
    x: startP.x - startV.tx * startHw * 0.65,
    y: startP.y - startV.ty * startHw * 0.65,
  });
  for (let i = 0; i < n; i += 1) polygon.push(left[i]!);
  polygon.push({
    x: endP.x + endV.tx * endHw * 0.65,
    y: endP.y + endV.ty * endHw * 0.65,
  });
  for (let i = n - 1; i >= 0; i -= 1) polygon.push(right[i]!);

  return polygon;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Shared 6-Style Procedural Stroke Generator (emits primitives for BOTH Canvas & SVG!)
 * ────────────────────────────────────────────────────────────────────────── */

interface ArtisticStrokeDrawTarget {
  strokePolyline: (
    pts: ArtisticPoint2D[],
    width: number,
    color: string,
    alpha: number,
    cap?: "round" | "butt" | "square",
    role?: "bleed" | "main" | "accent",
  ) => void;
  fillPolygon: (
    pts: ArtisticPoint2D[],
    color: string,
    alpha: number,
    role?: "bleed" | "main" | "accent",
  ) => void;
  fillDot: (
    x: number,
    y: number,
    radius: number,
    color: string,
    alpha: number,
    role?: "bleed" | "main" | "accent",
  ) => void;
}

interface DrawArtisticLineParams {
  rawPts: ArtisticPoint2D[];
  baseWidthPx: number;
  color: string;
  baseOpacity: number;
  config: ArtisticRenderingConfig;
  worldOffsetX: number;
  worldOffsetY: number;
  scaleFactor: number; // 2 on 512px tile canvas, or export strokeScale in SVG
  stepPx: number;
  dashPx?: number;
  gapPx?: number;
  isRail?: boolean;
  seedOffset?: number;
}

function renderSingleArtisticPolyline(
  target: ArtisticStrokeDrawTarget,
  pts: ArtisticPoint2D[],
  params: DrawArtisticLineParams,
): void {
  const {
    baseWidthPx,
    color,
    baseOpacity,
    config,
    worldOffsetX,
    worldOffsetY,
    scaleFactor,
    stepPx,
    seedOffset = 0,
  } = params;

  const width = Math.max(0.35 * scaleFactor, baseWidthPx * config.lineWeight);
  const vNorm = config.variation / 100;
  const tNorm = config.texture / 100;
  const bNorm = config.bleed / 100;

  const verts = resamplePolyline(pts, stepPx, worldOffsetX, worldOffsetY);
  if (verts.length < 2) return;

  const style = config.style;
  const darkInk = darkenHex(color, 0.82);

  /* ── 1. BALLPOINT PEN ── */
  if (style === "ballpoint") {
    const wobbleAmp = (0.18 + vNorm * 0.95) * scaleFactor * Math.min(1.5, 0.65 + width * 0.14);
    const corePts = displaceVertices(verts, wobbleAmp, 0.045 / scaleFactor, 11 + seedOffset);
    const coreWidth = width * 0.9;

    // Slight waxy edge halo on high pooling
    if (bNorm > 0.15) {
      target.strokePolyline(
        corePts,
        coreWidth * (1.2 + bNorm * 0.4),
        color,
        baseOpacity * (0.08 + bNorm * 0.12),
        "round",
        "bleed",
      );
    }

    // Ink Skip & Grain: break stroke into micro-segments with realistic dry-ball skips
    if (tNorm > 0.12 && corePts.length >= 4) {
      let seg: ArtisticPoint2D[] = [corePts[0]!];
      for (let i = 1; i < corePts.length; i += 1) {
        const v = verts[i]!;
        const grain = smoothNoise2D(v.wx * (0.16 / scaleFactor), v.wy * (0.16 / scaleFactor), 23 + seedOffset);
        const skipThreshold = tNorm * 0.28;
        if (grain < skipThreshold && seg.length >= 2) {
          target.strokePolyline(seg, coreWidth, color, baseOpacity * 0.92, "round", "main");
          // Faint dry roller trace across the skip
          target.strokePolyline(
            [corePts[i - 1]!, corePts[i]!],
            coreWidth * 0.55,
            color,
            baseOpacity * 0.25,
            "round",
            "accent",
          );
          seg = [corePts[i]!];
        } else {
          seg.push(corePts[i]!);
        }
      }
      if (seg.length >= 2) {
        target.strokePolyline(seg, coreWidth, color, baseOpacity * 0.92, "round", "main");
      }
    } else {
      target.strokePolyline(corePts, coreWidth, color, baseOpacity * 0.94, "round", "main");
    }

    // Waxy ballpoint ink pooling at sharp corners and stroke endpoints
    if (bNorm > 0.12) {
      const poolRadius = Math.max(coreWidth * (0.58 + bNorm * 0.34), 0.7 * scaleFactor);
      const poolAlpha = baseOpacity * (0.28 + bNorm * 0.42);
      target.fillDot(corePts[0]!.x, corePts[0]!.y, poolRadius * 0.92, darkInk, poolAlpha, "accent");
      const lastPt = corePts[corePts.length - 1]!;
      target.fillDot(lastPt.x, lastPt.y, poolRadius * 0.92, darkInk, poolAlpha, "accent");
      for (let i = 1; i < verts.length - 1; i += 1) {
        if (verts[i]!.turnSharpness > 0.24) {
          const p = corePts[i]!;
          target.fillDot(p.x, p.y, poolRadius, darkInk, poolAlpha * 0.85, "accent");
        }
      }
    }
    return;
  }

  /* ── 2. GRAPHITE PENCIL ── */
  if (style === "pencil") {
    const sketchAmp = (0.32 + vNorm * 1.65) * scaleFactor * Math.min(1.6, 0.7 + width * 0.16);
    const passes = vNorm >= 0.45 ? 3 : 2;
    const freq = 0.032 / scaleFactor;

    for (let pass = 0; pass < passes; pass += 1) {
      const isPrimary = pass === 0;
      const passBias = isPrimary
        ? 0
        : (pass === 1 ? 1 : -1) * (0.25 + vNorm * 0.55) * Math.max(width * 0.36, 0.65 * scaleFactor);
      const passPts = displaceVertices(
        verts,
        sketchAmp * (isPrimary ? 0.72 : 1.15),
        freq * (isPrimary ? 1.0 : 1.3),
        41 + pass * 19 + seedOffset,
        passBias,
      );

      // Modulate graphite pressure and dry paper-tooth grain along chunks
      const chunkLen = Math.max(2, Math.round(4 - tNorm * 2));
      for (let i = 0; i < passPts.length - 1; i += chunkLen) {
        const end = Math.min(passPts.length, i + chunkLen + 1);
        const slice = passPts.slice(i, end);
        if (slice.length < 2) continue;
        const midV = verts[Math.min(verts.length - 1, i + Math.floor(chunkLen / 2))]!;

        const tooth = smoothNoise2D(
          midV.wx * (0.14 / scaleFactor),
          midV.wy * (0.14 / scaleFactor),
          77 + pass * 13 + seedOffset,
        );
        // Dry paper tooth skips faintest valleys on high grain
        if (!isPrimary && tooth < tNorm * 0.42) continue;

        const pressureNoise = smoothNoise2D(
          midV.wx * (0.018 / scaleFactor),
          midV.wy * (0.018 / scaleFactor),
          97 + seedOffset,
        );
        const pressureMod = 1 - bNorm * 0.55 + bNorm * 0.95 * pressureNoise;
        const grainMod = 1 - tNorm * 0.48 + tNorm * 0.55 * tooth;

        const strokeW = Math.max(
          0.3 * scaleFactor,
          width * (isPrimary ? 0.76 : 0.44) * (0.75 + 0.45 * pressureMod),
        );
        const strokeAlpha =
          baseOpacity *
          (isPrimary ? 0.74 : 0.42) *
          Math.max(0.18, Math.min(1.15, pressureMod * grainMod));

        target.strokePolyline(
          slice,
          strokeW,
          color,
          strokeAlpha,
          "round",
          isPrimary ? "main" : "accent",
        );
      }
    }
    return;
  }

  /* ── 3. FOUNTAIN PEN (Calligraphic Flat Nib + Capillary Bleed) ── */
  if (style === "fountain") {
    const wobbleAmp = (0.15 + tNorm * 1.1) * scaleFactor * Math.min(1.4, 0.65 + width * 0.14);
    const centerPts = displaceVertices(verts, wobbleAmp, 0.032 / scaleFactor, 131 + seedOffset);

    // Classic 42-degree fountain pen italic/stub nib
    const nibAngle = (42 * Math.PI) / 180;
    const minRatio = 1 - vNorm * 0.66; // down to 0.34x hairline
    const maxRatio = 1 + vNorm * 0.46; // up to 1.46x thick downstroke

    const halfWidths: number[] = new Array(verts.length);
    for (let i = 0; i < verts.length; i += 1) {
      const v = verts[i]!;
      const theta = Math.atan2(v.ty, v.tx);
      const nibContrast = Math.abs(Math.sin(theta - nibAngle));
      const pressureRipple =
        0.92 + 0.16 * smoothNoise2D(v.wx * (0.025 / scaleFactor), v.wy * (0.025 / scaleFactor), 149 + seedOffset);
      // Slight subtle taper right at endpoints
      const endEase =
        verts.length > 5
          ? Math.min(1, Math.min(v.t, 1 - v.t) * 14 + 0.55)
          : 1;
      const w = width * (minRatio + (maxRatio - minRatio) * nibContrast) * pressureRipple * endEase;
      halfWidths[i] = Math.max(0.2 * scaleFactor, w * 0.5);
    }

    // Feathered ink bleed soaked into paper fibers beneath the crisp calligraphic ink
    if (bNorm > 0.08) {
      const bleedW = width * (1.3 + bNorm * 1.15);
      target.strokePolyline(
        centerPts,
        bleedW,
        color,
        baseOpacity * (0.09 + bNorm * 0.2),
        "round",
        "bleed",
      );
      if (bNorm > 0.45) {
        target.strokePolyline(
          centerPts,
          bleedW * 1.38,
          color,
          baseOpacity * (bNorm - 0.35) * 0.12,
          "round",
          "bleed",
        );
      }
    }

    // Main calligraphic ribbon polygon (fast stroke fallback for ultra-thin hairline streets)
    if (width >= 0.75 * scaleFactor) {
      const ribbon = buildVariableWidthRibbon(centerPts, verts, halfWidths);
      if (ribbon.length >= 4) {
        target.fillPolygon(ribbon, color, baseOpacity * 0.96, "main");
      }
    } else {
      target.strokePolyline(centerPts, width * 0.95, color, baseOpacity * 0.92, "round", "main");
    }

    // Subtle rich ink pooling at stroke starts/ends
    if (bNorm > 0.2) {
      const tipR = Math.max(halfWidths[0]! * 1.12, 0.55 * scaleFactor);
      target.fillDot(centerPts[0]!.x, centerPts[0]!.y, tipR, darkInk, baseOpacity * (0.2 + bNorm * 0.28), "accent");
      const endPt = centerPts[centerPts.length - 1]!;
      const endR = Math.max(halfWidths[halfWidths.length - 1]! * 1.12, 0.55 * scaleFactor);
      target.fillDot(endPt.x, endPt.y, endR, darkInk, baseOpacity * (0.2 + bNorm * 0.28), "accent");
    }
    return;
  }

  /* ── 4. MARKER (Broad Translucent Felt-Tip / Chisel + Overlap Darkening) ── */
  if (style === "marker") {
    const wobbleAmp = (0.14 + vNorm * 0.45) * scaleFactor;
    const centerPts = displaceVertices(verts, wobbleAmp, 0.022 / scaleFactor, 181 + seedOffset);
    const markerBaseW = width * 1.24;

    // Translucency: higher texture => more translucent ink that layers darker at crossings
    const inkAlpha = baseOpacity * (0.9 - tNorm * 0.46);

    // Soft capillary paper bleed halo
    if (bNorm > 0.08) {
      target.strokePolyline(
        centerPts,
        markerBaseW * (1.22 + bNorm * 0.72),
        color,
        inkAlpha * (0.16 + bNorm * 0.22),
        "round",
        "bleed",
      );
    }

    // Chisel angle width modulation (30 deg broad marker tip)
    if (vNorm > 0.12 && markerBaseW >= 1.1 * scaleFactor) {
      const chiselAngle = (30 * Math.PI) / 180;
      const minRatio = 1 - vNorm * 0.45;
      const maxRatio = 1 + vNorm * 0.34;
      const halfWidths: number[] = new Array(verts.length);
      for (let i = 0; i < verts.length; i += 1) {
        const v = verts[i]!;
        const theta = Math.atan2(v.ty, v.tx);
        const chisel = Math.abs(Math.sin(theta - chiselAngle));
        halfWidths[i] = markerBaseW * (minRatio + (maxRatio - minRatio) * chisel) * 0.5;
      }
      const ribbon = buildVariableWidthRibbon(centerPts, verts, halfWidths);
      if (ribbon.length >= 4) {
        target.fillPolygon(ribbon, color, inkAlpha, "main");
      }
    } else {
      target.strokePolyline(centerPts, markerBaseW, color, inkAlpha, "round", "main");
    }

    // Subtle darker wet-edge pooling at stroke start/stop
    if (bNorm > 0.25) {
      const endR = markerBaseW * 0.48;
      target.fillDot(centerPts[0]!.x, centerPts[0]!.y, endR, darkInk, inkAlpha * (0.22 + bNorm * 0.2), "accent");
      const last = centerPts[centerPts.length - 1]!;
      target.fillDot(last.x, last.y, endR, darkInk, inkAlpha * (0.22 + bNorm * 0.2), "accent");
    }
    return;
  }

  /* ── 5. TECHNICAL FINELINER (Architectural Drafting Micron + Corner Overdraw) ── */
  if (style === "fineliner") {
    const wobbleAmp = (0.08 + vNorm * 0.72) * scaleFactor * Math.min(1.25, 0.6 + width * 0.12);
    const centerPts = displaceVertices(verts, wobbleAmp, 0.038 / scaleFactor, 223 + seedOffset);
    const penW = width * 0.92;

    if (bNorm > 0.12) {
      target.strokePolyline(
        centerPts,
        penW * (1.2 + bNorm * 0.55),
        color,
        baseOpacity * (0.08 + bNorm * 0.16),
        "round",
        "bleed",
      );
    }

    // Extend endpoints slightly for crisp architectural overdraw ticks
    let drawnPts = centerPts;
    if (tNorm > 0.12 && verts.length >= 2) {
      const overdrawPx =
        Math.min(7.5 * scaleFactor, (1.4 + tNorm * 4.2) * scaleFactor * Math.min(1.5, 0.65 + width * 0.2));
      const v0 = verts[0]!;
      const vn = verts[verts.length - 1]!;
      const p0 = centerPts[0]!;
      const pn = centerPts[centerPts.length - 1]!;
      drawnPts = [
        { x: p0.x - v0.tx * overdrawPx, y: p0.y - v0.ty * overdrawPx },
        ...centerPts,
        { x: pn.x + vn.tx * overdrawPx, y: pn.y + vn.ty * overdrawPx },
      ];

      // Subtle architectural tick overshoot at sharp bends
      for (let i = 1; i < verts.length - 1; i += 1) {
        if (verts[i]!.turnSharpness > 0.32) {
          const prevV = verts[i - 1]!;
          const p = centerPts[i]!;
          const tickLen = overdrawPx * 0.72;
          target.strokePolyline(
            [
              p,
              { x: p.x + prevV.tx * tickLen, y: p.y + prevV.ty * tickLen },
            ],
            penW * 0.78,
            color,
            baseOpacity * 0.62,
            "round",
            "accent",
          );
        }
      }
    }

    target.strokePolyline(drawnPts, penW, color, baseOpacity * 0.95, "round", "main");
    return;
  }

  /* ── 6. BRUSH INK (Sumi-e Pressure Swells, Tapered Ends & Dry-Brush Bristles) ── */
  const wobbleAmp = (0.28 + vNorm * 1.15) * scaleFactor * Math.min(1.5, 0.7 + width * 0.14);
  const centerPts = displaceVertices(verts, wobbleAmp, 0.026 / scaleFactor, 263 + seedOffset);
  const brushW = width * 1.18;

  // Expressive pressure swells + pointed entry/exit tapers
  const halfWidths: number[] = new Array(verts.length);
  for (let i = 0; i < verts.length; i += 1) {
    const v = verts[i]!;
    const swellNoise = smoothNoise2D(
      v.wx * (0.022 / scaleFactor),
      v.wy * (0.022 / scaleFactor),
      277 + seedOffset,
    );
    const pressureSwell = 1 - vNorm * 0.35 + vNorm * 0.92 * swellNoise;
    // Taper entry and exit to sharp brush points
    const edgeDist = Math.min(v.t, 1 - v.t);
    const taperZone = 0.16 + vNorm * 0.12;
    const taper =
      edgeDist < taperZone
        ? 0.22 + 0.78 * Math.sin((edgeDist / taperZone) * (Math.PI * 0.5))
        : 1;
    halfWidths[i] = Math.max(0.14 * scaleFactor, brushW * pressureSwell * taper * 0.5);
  }

  // Wet ink bleed wash beneath the brush body
  if (bNorm > 0.1) {
    target.strokePolyline(
      centerPts,
      brushW * (1.28 + bNorm * 0.95),
      color,
      baseOpacity * (0.1 + bNorm * 0.22),
      "round",
      "bleed",
    );
  }

  // Primary expressive brush body ribbon
  if (brushW >= 0.85 * scaleFactor) {
    const ribbon = buildVariableWidthRibbon(centerPts, verts, halfWidths);
    if (ribbon.length >= 4) {
      target.fillPolygon(ribbon, color, baseOpacity * 0.94, "main");
    }
  } else {
    target.strokePolyline(centerPts, brushW, color, baseOpacity * 0.92, "round", "main");
  }

  // Dry-brush split-hair bristle streaks along outer edges
  if (tNorm > 0.14 && verts.length >= 3) {
    const bristleCount = tNorm >= 0.55 ? 3 : 2;
    for (let b = 0; b < bristleCount; b += 1) {
      const side = b % 2 === 0 ? 1 : -1;
      const offsetMul = 0.62 + b * 0.24;
      let run: ArtisticPoint2D[] = [];

      for (let i = 0; i < verts.length; i += 1) {
        const v = verts[i]!;
        const p = centerPts[i]!;
        const dryGate = smoothNoise2D(
          v.wx * (0.09 / scaleFactor),
          v.wy * (0.09 / scaleFactor),
          311 + b * 29 + seedOffset,
        );
        // Bristles appear selectively like hair splitting on dry paper
        if (dryGate > 1 - tNorm * 0.72) {
          const offset = side * (halfWidths[i]! * offsetMul + 0.35 * scaleFactor);
          run.push({ x: p.x + v.nx * offset, y: p.y + v.ny * offset });
        } else if (run.length >= 2) {
          target.strokePolyline(
            run,
            Math.max(0.28 * scaleFactor, brushW * 0.17),
            color,
            baseOpacity * (0.36 + tNorm * 0.35),
            "round",
            "accent",
          );
          run = [];
        } else {
          run = [];
        }
      }
      if (run.length >= 2) {
        target.strokePolyline(
          run,
          Math.max(0.28 * scaleFactor, brushW * 0.17),
          color,
          baseOpacity * (0.36 + tNorm * 0.35),
          "round",
          "accent",
        );
      }
    }
  }
}

function renderArtisticFeaturePolyline(
  target: ArtisticStrokeDrawTarget,
  params: DrawArtisticLineParams,
): void {
  const { rawPts, dashPx, gapPx, isRail, scaleFactor, baseWidthPx, color, baseOpacity, config } = params;
  if (rawPts.length < 2) return;

  if (dashPx && gapPx && dashPx > 0 && gapPx > 0) {
    const pieces = slicePolylineIntoDashes(rawPts, dashPx, gapPx);
    for (let i = 0; i < pieces.length; i += 1) {
      renderSingleArtisticPolyline(target, pieces[i]!, {
        ...params,
        seedOffset: (params.seedOffset ?? 0) + (i % 7) * 5,
      });
    }
  } else {
    renderSingleArtisticPolyline(target, rawPts, params);
  }

  // Hand-drawn railway crossties along rail lines for authentic cartographic clarity
  if (isRail && baseWidthPx >= 0.75 * scaleFactor) {
    const tieSpacing = Math.max(6 * scaleFactor, baseWidthPx * 5.2);
    const tieHalf = Math.max(1.8 * scaleFactor, baseWidthPx * config.lineWeight * 1.45);
    const verts = resamplePolyline(rawPts, tieSpacing, params.worldOffsetX, params.worldOffsetY);
    const tieW = Math.max(0.45 * scaleFactor, baseWidthPx * config.lineWeight * 0.52);
    for (let i = 1; i < verts.length - 1; i += 1) {
      const v = verts[i]!;
      const tilt = signedNoise2D(v.wx, v.wy, 0.08 / scaleFactor, 409) * 0.25;
      const nx = v.nx + v.tx * tilt;
      const ny = v.ny + v.ty * tilt;
      target.strokePolyline(
        [
          { x: v.x - nx * tieHalf, y: v.y - ny * tieHalf },
          { x: v.x + nx * tieHalf, y: v.y + ny * tieHalf },
        ],
        tieW,
        color,
        baseOpacity * 0.72,
        "round",
        "accent",
      );
    }
  }
}

/* ──────────────────────────────────────────────────────────────────────────
 * OpenFreeMap Vector Tile Fetching & Decoding (Cached for Instant Style Tweaks)
 * ────────────────────────────────────────────────────────────────────────── */

async function resolveOpenFreeMapTileTemplate(): Promise<string | null> {
  if (cachedTileTemplate) return cachedTileTemplate;
  if (!inFlightTileTemplate) {
    inFlightTileTemplate = (async () => {
      try {
        const origin =
          typeof window !== "undefined" && window.location?.origin
            ? window.location.origin
            : "";
        const planetUrl = origin
          ? `${origin}/api/openfreemap/planet`
          : "https://tiles.openfreemap.org/planet";
        const res = await fetch(planetUrl);
        if (!res.ok) return null;
        const json = (await res.json()) as { tiles?: unknown };
        if (Array.isArray(json.tiles) && typeof json.tiles[0] === "string") {
          let tpl = json.tiles[0];
          if (origin && tpl.startsWith("/")) {
            tpl = `${origin}${tpl}`;
          } else if (origin) {
            try {
              const parsed = new URL(tpl);
              if (
                parsed.pathname.startsWith("/api/openfreemap/") &&
                parsed.origin !== origin
              ) {
                tpl = `${origin}${parsed.pathname}${parsed.search}`;
              }
            } catch {
              // Keep template as-is
            }
          }
          cachedTileTemplate = tpl;
          return tpl;
        }
        return null;
      } catch {
        return null;
      }
    })().finally(() => {
      inFlightTileTemplate = null;
    });
  }
  return inFlightTileTemplate;
}

async function fetchDecodedLineBucket(
  srcZ: number,
  srcX: number,
  srcY: number,
): Promise<DecodedLineBucket> {
  const n = 1 << srcZ;
  const wrappedX = ((srcX % n) + n) % n;
  if (srcY < 0 || srcY >= n) return EMPTY_BUCKET;

  const key = `${srcZ}/${wrappedX}/${srcY}`;
  const cached = lruGet(decodedTileCache, key);
  if (cached) return cached;

  let pending = inFlightTileDecode.get(key);
  if (!pending) {
    pending = (async () => {
      try {
        const template = await resolveOpenFreeMapTileTemplate();
        if (!template) return EMPTY_BUCKET;
        const url = template
          .replace("{z}", String(srcZ))
          .replace("{x}", String(wrappedX))
          .replace("{y}", String(srcY));
        const res = await fetch(url);
        if (res.status === 204 || res.status === 404 || !res.ok) {
          lruSet(decodedTileCache, key, EMPTY_BUCKET, RAW_VECTOR_TILE_CACHE_LIMIT);
          return EMPTY_BUCKET;
        }
        const buffer = await res.arrayBuffer();
        if (buffer.byteLength === 0) {
          lruSet(decodedTileCache, key, EMPTY_BUCKET, RAW_VECTOR_TILE_CACHE_LIMIT);
          return EMPTY_BUCKET;
        }

        const tile = new VectorTile(new PbfReader(new Uint8Array(buffer)));
        const bucket: DecodedLineBucket = {
          waterway: [],
          rail: [],
          path: [],
          minorLow: [],
          minorMid: [],
          minorHigh: [],
          major: [],
          extent: 4096,
        };

        const waterwayLayer = tile.layers.waterway;
        if (waterwayLayer) {
          bucket.extent = waterwayLayer.extent || 4096;
          for (let i = 0; i < waterwayLayer.length; i += 1) {
            const feat = waterwayLayer.feature(i);
            if (feat.type !== 2) continue; // LineString only
            const cls = String(feat.properties?.class ?? "");
            if (!WATERWAY_CLASSES.has(cls)) continue;
            const lines = feat.loadGeometry();
            for (const line of lines) {
              if (line.length >= 2) {
                bucket.waterway.push(line.map((pt) => ({ x: pt.x, y: pt.y })));
              }
            }
          }
        }

        const transportLayer = tile.layers.transportation;
        if (transportLayer) {
          bucket.extent = transportLayer.extent || bucket.extent;
          for (let i = 0; i < transportLayer.length; i += 1) {
            const feat = transportLayer.feature(i);
            if (feat.type !== 2) continue;
            const cls = String(feat.properties?.class ?? "");
            let targetArr: ArtisticPoint2D[][] | null = null;
            if (MAJOR_CLASSES.has(cls)) targetArr = bucket.major;
            else if (MINOR_HIGH_CLASSES.has(cls)) targetArr = bucket.minorHigh;
            else if (MINOR_MID_CLASSES.has(cls)) targetArr = bucket.minorMid;
            else if (MINOR_LOW_CLASSES.has(cls)) targetArr = bucket.minorLow;
            else if (PATH_CLASSES.has(cls)) targetArr = bucket.path;
            else if (RAIL_CLASSES.has(cls)) targetArr = bucket.rail;
            if (!targetArr) continue;

            const lines = feat.loadGeometry();
            for (const line of lines) {
              if (line.length >= 2) {
                targetArr.push(line.map((pt) => ({ x: pt.x, y: pt.y })));
              }
            }
          }
        }

        lruSet(decodedTileCache, key, bucket, RAW_VECTOR_TILE_CACHE_LIMIT);
        return bucket;
      } catch {
        return EMPTY_BUCKET;
      }
    })().finally(() => {
      inFlightTileDecode.delete(key);
    });
    inFlightTileDecode.set(key, pending);
  }
  return pending;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Tile-Space Canvas 2D Renderer (512x512 HiDPI Seamless Raster Tiles)
 * ────────────────────────────────────────────────────────────────────────── */

function projectLinesToTileSpace(
  rawLines: ArtisticPoint2D[][],
  extent: number,
  subScale: number,
  subOffsetX: number,
  subOffsetY: number,
): ArtisticPoint2D[][] {
  if (rawLines.length === 0) return [];
  const scale = (TILE_PX * subScale) / extent;
  const minBound = -TILE_CLIP_PAD;
  const maxBound = TILE_PX + TILE_CLIP_PAD;
  const projected: ArtisticPoint2D[][] = [];

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i]!;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const pts: ArtisticPoint2D[] = new Array(line.length);
    for (let j = 0; j < line.length; j += 1) {
      const x = line[j]!.x * scale - subOffsetX;
      const y = line[j]!.y * scale - subOffsetY;
      pts[j] = { x, y };
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (maxX < minBound || minX > maxBound || maxY < minBound || minY > maxBound) {
      continue;
    }
    projected.push(pts);
  }

  return projected;
}

function createCanvasDrawTarget(ctx: CanvasRenderingContext2D): ArtisticStrokeDrawTarget {
  return {
    strokePolyline(pts, width, color, alpha, cap = "round") {
      if (pts.length < 2 || alpha <= 0.004 || width <= 0.05) return;
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(pts[i]!.x, pts[i]!.y);
      }
      ctx.strokeStyle = hexToRgba(color, alpha);
      ctx.lineWidth = width;
      ctx.lineCap = cap;
      ctx.lineJoin = "round";
      ctx.stroke();
    },
    fillPolygon(pts, color, alpha) {
      if (pts.length < 3 || alpha <= 0.004) return;
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(pts[i]!.x, pts[i]!.y);
      }
      ctx.closePath();
      ctx.fillStyle = hexToRgba(color, alpha);
      ctx.fill();
    },
    fillDot(x, y, radius, color, alpha) {
      if (radius <= 0.1 || alpha <= 0.004) return;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = hexToRgba(color, alpha);
      ctx.fill();
    },
  };
}

function encodeCanvasToPngBuffer(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Could not encode artistic line tile PNG"));
        return;
      }
      blob.arrayBuffer().then(resolve, reject);
    }, "image/png");
  });
}

let reusableTileCanvas: HTMLCanvasElement | null = null;
let emptyTilePngPromise: Promise<ArrayBuffer> | null = null;

function getTileCanvas(): HTMLCanvasElement {
  if (!reusableTileCanvas) {
    reusableTileCanvas = document.createElement("canvas");
    reusableTileCanvas.width = TILE_PX;
    reusableTileCanvas.height = TILE_PX;
  }
  return reusableTileCanvas;
}

function getEmptyTilePngBuffer(): Promise<ArrayBuffer> {
  if (!emptyTilePngPromise) {
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 4;
    emptyTilePngPromise = encodeCanvasToPngBuffer(c);
  }
  return emptyTilePngPromise;
}

interface TileRenderLayerSpec {
  lines: ArtisticPoint2D[][];
  widthPx: number;
  color: string;
  opacity: number;
  dashPx?: number;
  gapPx?: number;
  isRail?: boolean;
  seedOffset: number;
}

function parseProtocolUrl(url: string): {
  z: number;
  x: number;
  y: number;
  params: URLSearchParams;
} {
  const withoutScheme = url.replace(`${ARTISTIC_LINES_PROTOCOL_ID}://`, "");
  const [pathPart, queryPart = ""] = withoutScheme.split("?");
  const [zStr, xStr, yStr] = pathPart.split("/");
  return {
    z: Number.parseInt(zStr ?? "0", 10),
    x: Number.parseInt(xStr ?? "0", 10),
    y: Number.parseInt(yStr ?? "0", 10),
    params: new URLSearchParams(queryPart),
  };
}

function ensureArtisticLinesProtocol(): void {
  if (artisticProtocolRegistered) return;
  artisticProtocolRegistered = true;

  maplibregl.addProtocol(
    ARTISTIC_LINES_PROTOCOL_ID,
    async (request, abortController) => {
      const { z, x, y, params } = parseProtocolUrl(request.url);
      const cacheKey = request.url;
      const cached = lruGet(renderedPngCache, cacheKey);
      if (cached) {
        return { data: cached.slice(0) };
      }

      const layerGroup: ArtisticLayerGroup =
        params.get("group") === "waterways" ? "waterways" : "transport";

      const config: ArtisticRenderingConfig = {
        mode: "artistic",
        style: normalizeArtisticLineStyle(params.get("style")),
        variation: normalizeArtisticPercent(params.get("var"), 50),
        texture: normalizeArtisticPercent(params.get("tex"), 40),
        bleed: normalizeArtisticPercent(params.get("bleed"), 40),
        lineWeight: normalizeArtisticLineWeight(params.get("weight"), 1.0),
        blendMode: normalizeArtisticBlendMode(params.get("blend")),
        blendStrength: normalizeArtisticPercent(
          params.get("bStr"),
          DEFAULT_ARTISTIC_BLEND_STRENGTH,
        ),
      };

      const needsSurfaceBlend =
        config.blendMode !== "normal" && config.blendStrength > 0;
      const hasWatercolorBackdrop = params.get("wc") === "1";
      const hasPapercutBackdrop = params.get("pc") === "1";

      const papercutSurfacePromise =
        needsSurfaceBlend && hasWatercolorBackdrop
          ? getOrRenderWatercolorLandSurface({
              z,
              x,
              y,
              steps: Number(params.get("wcSteps") ?? 5),
              smoothing: Number(params.get("wcSmooth") ?? 55),
              brushStyle: normalizeWatercolorBrushStyle(params.get("wcBrush")),
              edgeBleed: Number(params.get("wcBleed") ?? 55),
              pigmentPooling: Number(params.get("wcPool") ?? 60),
              paperGrain: Number(params.get("wcGrain") ?? 70),
              exaggeration: Number(params.get("wcExag") ?? 1),
              paperHex: params.get("wcPaper") ?? "f5f1e8",
              rampParam: params.get("wcRamp") ?? "",
              abortController,
            })
          : needsSurfaceBlend && hasPapercutBackdrop
            ? getOrRenderPapercutLandSurface({
                z,
                x,
                y,
                steps: Number(params.get("pcSteps") ?? 5),
                smoothing: Number(params.get("pcSmooth") ?? 55),
                shadowDepth: Number(params.get("pcShadow") ?? 65),
                paperGrain: Number(params.get("pcGrain") ?? 75),
                exaggeration: Number(params.get("pcExag") ?? 1),
                rampParam: params.get("pcRamp") ?? "",
                abortController,
              })
            : Promise.resolve(null);

      const srcZ = Math.min(z, SOURCE_MAX_ZOOM);
      const shift = Math.max(0, z - srcZ);
      const srcX = x >> shift;
      const srcY = y >> shift;
      const subScale = 1 << shift;
      const subOffsetX = (x - (srcX << shift)) * TILE_PX;
      const subOffsetY = (y - (srcY << shift)) * TILE_PX;

      const bucket = await fetchDecodedLineBucket(srcZ, srcX, srcY);
      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const scaleW = OVERZOOM_LINE_WIDTH_SCALE * TILE_RENDER_SCALE;
      const specs: TileRenderLayerSpec[] = [];

      if (layerGroup === "waterways") {
        const waterwayColor = decodeColorHex(params.get("cWater"), "#3b7ea1");
        const lines = projectLinesToTileSpace(
          bucket.waterway,
          bucket.extent,
          subScale,
          subOffsetX,
          subOffsetY,
        );
        if (lines.length > 0) {
          specs.push({
            lines,
            widthPx: evalStops(WATERWAY_WIDTH_STOPS, z) * scaleW,
            color: waterwayColor,
            opacity: 0.94,
            seedOffset: 7,
          });
        }
      } else {
        const showRoads = params.get("roads") !== "0";
        const showPath = params.get("path") !== "0";
        const showRail = params.get("rail") !== "0";
        const showMinorLow = params.get("minorLow") !== "0";
        const showOutline = params.get("outline") === "1";
        const pathStyle: PathStyleMode =
          params.get("pathStyle") === "dashed"
            ? "dashed"
            : params.get("pathStyle") === "dotted"
              ? "dotted"
              : "solid";
        const pathThick = Math.max(
          0.5,
          Math.min(3, Number(params.get("pathThick") ?? 1) || 1),
        );

        const cRail = decodeColorHex(params.get("cRail"), "#666666");
        const cPath = decodeColorHex(params.get("cPath"), "#888888");
        const cLow = decodeColorHex(params.get("cLow"), "#777777");
        const cMid = decodeColorHex(params.get("cMid"), "#555555");
        const cHigh = decodeColorHex(params.get("cHigh"), "#333333");
        const cMajor = decodeColorHex(params.get("cMajor"), "#111111");
        const cOutline = decodeColorHex(params.get("cOut"), "#ffffff");

        // 1. Rail
        if (showRail && bucket.rail.length > 0) {
          const lines = projectLinesToTileSpace(
            bucket.rail,
            bucket.extent,
            subScale,
            subOffsetX,
            subOffsetY,
          );
          if (lines.length > 0) {
            const w = evalStops(RAIL_WIDTH_STOPS, z) * scaleW;
            specs.push({
              lines,
              widthPx: w,
              color: cRail,
              opacity: evalStops([[0, 0.62], [12, 0.72], [18, 0.82]], z),
              isRail: true,
              seedOffset: 17,
            });
          }
        }

        // Helper to compute road/path width at zoom z (overview below z=11, detail above)
        const pathLines =
          showPath && bucket.path.length > 0 && z >= 5
            ? projectLinesToTileSpace(
                bucket.path,
                bucket.extent,
                subScale,
                subOffsetX,
                subOffsetY,
              )
            : [];
        const minorLowLines =
          showRoads && showMinorLow && bucket.minorLow.length > 0
            ? projectLinesToTileSpace(
                bucket.minorLow,
                bucket.extent,
                subScale,
                subOffsetX,
                subOffsetY,
              )
            : [];
        const minorMidLines =
          showRoads && bucket.minorMid.length > 0
            ? projectLinesToTileSpace(
                bucket.minorMid,
                bucket.extent,
                subScale,
                subOffsetX,
                subOffsetY,
              )
            : [];
        const minorHighLines =
          showRoads && bucket.minorHigh.length > 0
            ? projectLinesToTileSpace(
                bucket.minorHigh,
                bucket.extent,
                subScale,
                subOffsetX,
                subOffsetY,
              )
            : [];
        const majorLines =
          showRoads && bucket.major.length > 0
            ? projectLinesToTileSpace(
                bucket.major,
                bucket.extent,
                subScale,
                subOffsetX,
                subOffsetY,
              )
            : [];

        const pathW =
          (z >= 8
            ? evalStops(PATH_DETAIL_WIDTH_STOPS, z)
            : evalStops(PATH_OVERVIEW_WIDTH_STOPS, z)) *
          pathThick *
          scaleW;
        const lowW =
          (z >= 6
            ? evalStops(MINOR_LOW_DETAIL_WIDTH_STOPS, z)
            : evalStops(MINOR_LOW_OVERVIEW_WIDTH_STOPS, z)) * scaleW;
        const midW =
          (z >= 6
            ? evalStops(MINOR_MID_DETAIL_WIDTH_STOPS, z)
            : evalStops(MINOR_MID_OVERVIEW_WIDTH_STOPS, z)) * scaleW;
        const highW =
          (z >= 6
            ? evalStops(MINOR_HIGH_DETAIL_WIDTH_STOPS, z)
            : evalStops(MINOR_HIGH_OVERVIEW_WIDTH_STOPS, z)) * scaleW;
        const majorW = evalStops(MAJOR_WIDTH_STOPS, z) * scaleW;

        const pathDashPx =
          pathStyle === "dashed"
            ? Math.max(3.5, pathW * 2.8)
            : pathStyle === "dotted"
              ? Math.max(1.2, pathW * 0.9)
              : undefined;
        const pathGapPx =
          pathStyle === "dashed"
            ? Math.max(3.0, pathW * 2.1)
            : pathStyle === "dotted"
              ? Math.max(2.6, pathW * 2.1)
              : undefined;

        // Optional road outlines drawn beneath fills
        if (showOutline) {
          if (minorMidLines.length > 0 && z >= 6) {
            specs.push({
              lines: minorMidLines,
              widthPx: midW + 0.55 * scaleW,
              color: cOutline,
              opacity: 0.52,
              seedOffset: 29,
            });
          }
          if (minorHighLines.length > 0 && z >= 6) {
            specs.push({
              lines: minorHighLines,
              widthPx: highW + 0.72 * scaleW,
              color: cOutline,
              opacity: 0.78,
              seedOffset: 37,
            });
          }
          if (majorLines.length > 0) {
            specs.push({
              lines: majorLines,
              widthPx: majorW + 0.9 * scaleW,
              color: cOutline,
              opacity: 0.88,
              seedOffset: 43,
            });
          }
        }

        // 2. Paths & Trails
        if (pathLines.length > 0) {
          specs.push({
            lines: pathLines,
            widthPx: pathW,
            color: cPath,
            opacity: z >= 8 ? evalStops([[8, 0.72], [12, 0.84], [18, 0.95]], z) : 0.55,
            dashPx: pathDashPx,
            gapPx: pathGapPx,
            seedOffset: 53,
          });
        }
        // 3. Minor Low Roads
        if (minorLowLines.length > 0) {
          specs.push({
            lines: minorLowLines,
            widthPx: lowW,
            color: cLow,
            opacity: z >= 6 ? evalStops([[6, 0.42], [10, 0.54], [18, 0.68]], z) : 0.34,
            seedOffset: 61,
          });
        }
        // 4. Minor Mid Roads
        if (minorMidLines.length > 0) {
          specs.push({
            lines: minorMidLines,
            widthPx: midW,
            color: cMid,
            opacity: z >= 6 ? evalStops([[6, 0.66], [10, 0.78], [18, 0.9]], z) : 0.54,
            seedOffset: 71,
          });
        }
        // 5. Minor High Roads
        if (minorHighLines.length > 0) {
          specs.push({
            lines: minorHighLines,
            widthPx: highW,
            color: cHigh,
            opacity: z >= 6 ? evalStops([[6, 0.86], [10, 0.94], [18, 1.0]], z) : 0.74,
            seedOffset: 83,
          });
        }
        // 6. Major Roads (topmost for crisp hierarchy)
        if (majorLines.length > 0) {
          specs.push({
            lines: majorLines,
            widthPx: majorW,
            color: cMajor,
            opacity: 1.0,
            seedOffset: 97,
          });
        }
      }

      if (specs.length === 0) {
        const emptyPng = await getEmptyTilePngBuffer();
        lruSet(renderedPngCache, cacheKey, emptyPng, RENDERED_PNG_CACHE_LIMIT);
        return { data: emptyPng.slice(0) };
      }

      const totalFeatures = specs.reduce((acc, s) => acc + s.lines.length, 0);
      const adaptiveStepPx = Math.max(
        4.2,
        Math.min(10, 4.2 + totalFeatures / 360),
      );

      const canvas = getTileCanvas();
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        const emptyPng = await getEmptyTilePngBuffer();
        return { data: emptyPng.slice(0) };
      }
      ctx.clearRect(0, 0, TILE_PX, TILE_PX);

      const target = createCanvasDrawTarget(ctx);
      const worldOffsetX = x * TILE_PX;
      const worldOffsetY = y * TILE_PX;

      for (const spec of specs) {
        for (let i = 0; i < spec.lines.length; i += 1) {
          renderArtisticFeaturePolyline(target, {
            rawPts: spec.lines[i]!,
            baseWidthPx: spec.widthPx,
            color: spec.color,
            baseOpacity: spec.opacity,
            config,
            worldOffsetX,
            worldOffsetY,
            scaleFactor: TILE_RENDER_SCALE,
            stepPx: adaptiveStepPx,
            dashPx: spec.dashPx,
            gapPx: spec.gapPx,
            isRail: spec.isRail,
            seedOffset: spec.seedOffset,
          });
        }
      }

      if (needsSurfaceBlend) {
        const papercutSample = await papercutSurfacePromise;
        if (abortController.signal.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        const fallbackBgHex =
          layerGroup === "waterways"
            ? decodeColorHex(params.get("bgWater"), "#cad8e0")
            : decodeColorHex(params.get("bgLand"), "#f2efe9");
        applyArtisticTileBlendPass(
          ctx,
          config.blendMode,
          config.blendStrength,
          fallbackBgHex,
          papercutSample,
        );
      }

      const pngBuf = await encodeCanvasToPngBuffer(canvas);
      lruSet(renderedPngCache, cacheKey, pngBuf, RENDERED_PNG_CACHE_LIMIT);
      return { data: pngBuf.slice(0) };
    },
  );
}

function blendChannelW3C(
  mode: "multiply" | "overlay" | "soft-light" | "screen",
  b: number,
  s: number,
): number {
  if (mode === "multiply") {
    return b * s;
  }
  if (mode === "screen") {
    return 1 - (1 - b) * (1 - s);
  }
  if (mode === "overlay") {
    return b < 0.5 ? 2 * b * s : 1 - 2 * (1 - b) * (1 - s);
  }
  // W3C Compositing Level 1 Soft Light
  if (s <= 0.5) {
    return b - (1 - 2 * s) * b * (1 - b);
  }
  const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
  return b + (2 * s - 1) * (d - b);
}

function parseHexRgbUnit(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "");
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r / 255, g / 255, b / 255];
    }
  }
  return [0.94, 0.93, 0.9];
}

function applyArtisticTileBlendPass(
  ctx: CanvasRenderingContext2D,
  blendMode: ArtisticBlendMode,
  blendStrength: number,
  fallbackBgHex: string,
  papercutSample: {
    surface: PapercutLandSurfaceSample;
    subScale: number;
    subOffsetX: number;
    subOffsetY: number;
  } | null,
): void {
  const strength = Math.max(0, Math.min(1, blendStrength / 100));
  if (blendMode === "normal" || strength <= 0.001) return;

  const opticalMode: "multiply" | "overlay" | "soft-light" | "screen" | null =
    blendMode === "multiply" || blendMode === "papercut-printed"
      ? "multiply"
      : blendMode === "overlay"
        ? "overlay"
        : blendMode === "soft-light"
          ? "soft-light"
          : blendMode === "screen"
            ? "screen"
            : null;
  const applyPapercutShadow =
    (blendMode === "papercut-shadow" || blendMode === "papercut-printed") &&
    papercutSample !== null;

  if (!opticalMode && !applyPapercutShadow) return;

  const imgData = ctx.getImageData(0, 0, TILE_PX, TILE_PX);
  const data = imgData.data;
  const [fallbackR, fallbackG, fallbackB] = parseHexRgbUnit(fallbackBgHex);

  const surface = papercutSample?.surface ?? null;
  const surfSize = surface?.size ?? 256;
  const surfMax = surfSize - 1;
  const subScale = papercutSample?.subScale ?? 1;
  const subOffsetX = papercutSample?.subOffsetX ?? 0;
  const subOffsetY = papercutSample?.subOffsetY ?? 0;
  const stepPerPx = surfSize / (TILE_PX * subScale);

  const surfRgb = surface?.rgb ?? null;
  const surfShadow = surface?.shadowAlpha ?? null;
  const surfBevel = surface?.bevelAlpha ?? null;
  const surfCutEdge = surface?.cutEdge ?? null;

  for (let py = 0; py < TILE_PX; py += 1) {
    const syFloat = surface ? subOffsetY + (py + 0.5) * stepPerPx - 0.5 : 0;
    const sy0 = surface ? Math.max(0, Math.min(surfMax, Math.floor(syFloat))) : 0;
    const sy1 = surface ? Math.min(surfMax, sy0 + 1) : 0;
    const ty = surface ? Math.max(0, Math.min(1, syFloat - sy0)) : 0;
    const row0 = sy0 * surfSize;
    const row1 = sy1 * surfSize;
    const rowOut = py * TILE_PX;

    for (let px = 0; px < TILE_PX; px += 1) {
      const idx = (rowOut + px) * 4;
      const aByte = data[idx + 3]!;
      if (aByte === 0) continue;

      let sr = data[idx]! / 255;
      let sg = data[idx + 1]! / 255;
      let sb = data[idx + 2]! / 255;
      let sa = aByte / 255;

      let br = fallbackR;
      let bg = fallbackG;
      let bb = fallbackB;
      let shadowA = 0;
      let bevelA = 0;
      let cutEdge = 0;

      if (surface && surfRgb && surfShadow && surfBevel && surfCutEdge) {
        const sxFloat = subOffsetX + (px + 0.5) * stepPerPx - 0.5;
        const sx0 = Math.max(0, Math.min(surfMax, Math.floor(sxFloat)));
        const sx1 = Math.min(surfMax, sx0 + 1);
        const tx = Math.max(0, Math.min(1, sxFloat - sx0));

        const i00 = row0 + sx0;
        const i10 = row0 + sx1;
        const i01 = row1 + sx0;
        const i11 = row1 + sx1;

        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;

        const r00 = i00 * 3;
        const r10 = i10 * 3;
        const r01 = i01 * 3;
        const r11 = i11 * 3;

        br =
          (surfRgb[r00]! * w00 +
            surfRgb[r10]! * w10 +
            surfRgb[r01]! * w01 +
            surfRgb[r11]! * w11) /
          255;
        bg =
          (surfRgb[r00 + 1]! * w00 +
            surfRgb[r10 + 1]! * w10 +
            surfRgb[r01 + 1]! * w01 +
            surfRgb[r11 + 1]! * w11) /
          255;
        bb =
          (surfRgb[r00 + 2]! * w00 +
            surfRgb[r10 + 2]! * w10 +
            surfRgb[r01 + 2]! * w01 +
            surfRgb[r11 + 2]! * w11) /
          255;

        if (applyPapercutShadow) {
          shadowA =
            (surfShadow[i00]! * w00 +
              surfShadow[i10]! * w10 +
              surfShadow[i01]! * w01 +
              surfShadow[i11]! * w11) /
            255;
          bevelA =
            (surfBevel[i00]! * w00 +
              surfBevel[i10]! * w10 +
              surfBevel[i01]! * w01 +
              surfBevel[i11]! * w11) /
            255;
          cutEdge =
            (surfCutEdge[i00]! * w00 +
              surfCutEdge[i10]! * w10 +
              surfCutEdge[i01]! * w01 +
              surfCutEdge[i11]! * w11) /
            255;
        }
      }

      if (opticalMode) {
        const cr = blendChannelW3C(opticalMode, br, sr);
        const cg = blendChannelW3C(opticalMode, bg, sg);
        const cb = blendChannelW3C(opticalMode, bb, sb);
        sr = sr + (cr - sr) * strength;
        sg = sg + (cg - sg) * strength;
        sb = sb + (cb - sb) * strength;
      }

      if (applyPapercutShadow) {
        // Cast upper paper sheet's drop shadow physically across the road/line
        if (shadowA > 0.005) {
          const shadowCatch = Math.min(
            0.88,
            shadowA * (0.95 + 0.35 * strength) * strength,
          );
          const shade = 1 - shadowCatch;
          sr *= shade;
          sg *= shade;
          sb *= shade;
        }
        // Subtle cut-edge tuck & contact crease right on the elevation cut-off seam
        if (cutEdge > 0.04) {
          const tuckShade = 1 - cutEdge * 0.36 * strength;
          sr *= tuckShade;
          sg *= tuckShade;
          sb *= tuckShade;
          sa *= 1 - cutEdge * 0.22 * strength;
        }
        // Sunlit NW cut-paper lip glint across the line edge
        if (bevelA > 0.005) {
          const rimLift = Math.min(0.55, bevelA * 0.62 * strength);
          sr = sr + (1 - sr) * rimLift;
          sg = sg + (1 - sg) * rimLift;
          sb = sb + (1 - sb) * rimLift;
        }
      }

      data[idx] = Math.max(0, Math.min(255, Math.round(sr * 255)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(sg * 255)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(sb * 255)));
      data[idx + 3] = Math.max(0, Math.min(255, Math.round(sa * 255)));
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

export function getArtisticLinesTileUrl(options: {
  group: ArtisticLayerGroup;
  theme: ResolvedTheme;
  config: ArtisticRenderingConfig;
  includeRoads: boolean;
  includeRoadPath: boolean;
  includeRail: boolean;
  includeRoadMinorLow: boolean;
  includeRoadOutline: boolean;
  roadPathStyle: PathStyleMode;
  roadPathThickness: number;
  roadColors: {
    major: string;
    minorHigh: string;
    minorMid: string;
    minorLow: string;
    path: string;
    outline: string;
  };
  papercutBackdrop?: {
    enabled: boolean;
    palette: PapercutPalette;
    steps: number;
    smoothing: number;
    shadowDepth: number;
    paperGrain: number;
    exaggeration: number;
    lowColor?: string;
    highColor?: string;
  };
  watercolorBackdrop?: {
    enabled: boolean;
    palette: PapercutPalette;
    steps: number;
    smoothing: number;
    brushStyle: WatercolorBrushStyle;
    edgeBleed: number;
    pigmentPooling: number;
    paperGrain: number;
    exaggeration: number;
    lowColor?: string;
    highColor?: string;
  };
}): string {
  ensureArtisticLinesProtocol();
  const blendMode = normalizeArtisticBlendMode(options.config.blendMode);
  const blendStrength = normalizeArtisticPercent(
    options.config.blendStrength,
    DEFAULT_ARTISTIC_BLEND_STRENGTH,
  );
  const params = new URLSearchParams({
    group: options.group,
    style: options.config.style,
    var: String(Math.round(options.config.variation)),
    tex: String(Math.round(options.config.texture)),
    bleed: String(Math.round(options.config.bleed)),
    weight: options.config.lineWeight.toFixed(2),
    blend: blendMode,
    bStr: String(blendStrength),
  });

  if (blendMode !== "normal" && blendStrength > 0) {
    params.set("bgLand", encodeColorHex(options.theme.map.land));
    params.set("bgWater", encodeColorHex(options.theme.map.water));
    if (options.watercolorBackdrop?.enabled) {
      const wc = options.watercolorBackdrop;
      const rampHexes = resolvePapercutRampColors(
        options.theme,
        wc.palette,
        wc.lowColor,
        wc.highColor,
      ).map((hex) => hex.replace(/^#/, ""));
      params.set("wc", "1");
      params.set("wcSteps", String(wc.steps));
      params.set("wcSmooth", String(wc.smoothing));
      params.set("wcBrush", normalizeWatercolorBrushStyle(wc.brushStyle));
      params.set("wcBleed", String(wc.edgeBleed));
      params.set("wcPool", String(wc.pigmentPooling));
      params.set("wcGrain", String(wc.paperGrain));
      params.set("wcExag", String(wc.exaggeration));
      params.set("wcPaper", encodeColorHex(options.theme.map.land));
      params.set("wcRamp", rampHexes.join(","));
    } else if (options.papercutBackdrop?.enabled) {
      const pc = options.papercutBackdrop;
      const rampHexes = resolvePapercutRampColors(
        options.theme,
        pc.palette,
        pc.lowColor,
        pc.highColor,
      ).map((hex) => hex.replace(/^#/, ""));
      params.set("pc", "1");
      params.set("pcSteps", String(pc.steps));
      params.set("pcSmooth", String(pc.smoothing));
      params.set("pcShadow", String(pc.shadowDepth));
      params.set("pcGrain", String(pc.paperGrain));
      params.set("pcExag", String(pc.exaggeration));
      params.set("pcRamp", rampHexes.join(","));
    }
  }

  if (options.group === "waterways") {
    params.set("cWater", encodeColorHex(options.theme.map.waterway));
  } else {
    params.set("roads", options.includeRoads ? "1" : "0");
    params.set("path", options.includeRoadPath ? "1" : "0");
    params.set("rail", options.includeRail ? "1" : "0");
    params.set("minorLow", options.includeRoadMinorLow ? "1" : "0");
    params.set("outline", options.includeRoadOutline ? "1" : "0");
    params.set("pathStyle", options.roadPathStyle);
    params.set("pathThick", options.roadPathThickness.toFixed(2));
    params.set("cRail", encodeColorHex(options.theme.map.rail));
    params.set("cPath", encodeColorHex(options.roadColors.path));
    params.set("cLow", encodeColorHex(options.roadColors.minorLow));
    params.set("cMid", encodeColorHex(options.roadColors.minorMid));
    params.set("cHigh", encodeColorHex(options.roadColors.minorHigh));
    params.set("cMajor", encodeColorHex(options.roadColors.major));
    params.set("cOut", encodeColorHex(options.roadColors.outline));
  }

  return `${ARTISTIC_LINES_PROTOCOL_ID}://{z}/{x}/{y}?${params.toString()}`;
}

/* ──────────────────────────────────────────────────────────────────────────
 * Vector SVG Artistic Stroke Exporter (Real Stylized SVG Artwork!)
 * ────────────────────────────────────────────────────────────────────────── */

function svgFmt(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function pointsToSvgPolylinePath(pts: ArtisticPoint2D[]): string {
  if (pts.length < 2) return "";
  const parts: string[] = [`M${svgFmt(pts[0]!.x)} ${svgFmt(pts[0]!.y)}`];
  for (let i = 1; i < pts.length; i += 1) {
    parts.push(`L${svgFmt(pts[i]!.x)} ${svgFmt(pts[i]!.y)}`);
  }
  return parts.join(" ");
}

function pointsToSvgPolygonPath(pts: ArtisticPoint2D[]): string {
  if (pts.length < 3) return "";
  const parts: string[] = [`M${svgFmt(pts[0]!.x)} ${svgFmt(pts[0]!.y)}`];
  for (let i = 1; i < pts.length; i += 1) {
    parts.push(`L${svgFmt(pts[i]!.x)} ${svgFmt(pts[i]!.y)}`);
  }
  parts.push("Z");
  return parts.join(" ");
}

/**
 * Renders an array of projected screen-space polylines into a clean, grouped
 * SVG `<g>` using the exact same 6 artistic mediums (calligraphic ribbons,
 * multi-pass pencil sketches, translucent marker passes, ink bleed halos,
 * fineliner overdraw, dry-brush bristles, and ballpoint ink pooling).
 */
export function buildArtisticSvgLayerGroup(options: {
  groupId: string;
  polylines: ArtisticPoint2D[][];
  baseWidthPx: number;
  color: string;
  opacity: number;
  strokeScale: number;
  config: ArtisticRenderingConfig;
  dashPx?: number;
  gapPx?: number;
  isRail?: boolean;
}): string | null {
  const {
    groupId,
    polylines,
    baseWidthPx,
    color,
    opacity,
    strokeScale,
    config,
    dashPx,
    gapPx,
    isRail,
  } = options;
  if (polylines.length === 0) return null;

  // Bucket elements by (role, kind, quantized style key) so the exported SVG
  // stays super clean, editable, and compact instead of creating 50,000 tiny nodes.
  type RoleKey = "bleed" | "main" | "accent";
  const strokeBuckets: Record<RoleKey, Map<string, { color: string; width: number; alpha: number; cap: string; d: string[] }>> = {
    bleed: new Map(),
    main: new Map(),
    accent: new Map(),
  };
  const fillBuckets: Record<RoleKey, Map<string, { color: string; alpha: number; d: string[] }>> = {
    bleed: new Map(),
    main: new Map(),
    accent: new Map(),
  };

  const target: ArtisticStrokeDrawTarget = {
    strokePolyline(pts, w, c, alpha, cap = "round", role = "main") {
      const d = pointsToSvgPolylinePath(pts);
      if (!d || alpha <= 0.004 || w <= 0.05) return;
      const qW = Math.round(w * 4) / 4;
      const qA = Math.round(alpha * 20) / 20;
      const key = `${c}|${qW}|${qA}|${cap}`;
      const map = strokeBuckets[role];
      let entry = map.get(key);
      if (!entry) {
        entry = { color: c, width: qW, alpha: qA, cap, d: [] };
        map.set(key, entry);
      }
      entry.d.push(d);
    },
    fillPolygon(pts, c, alpha, role = "main") {
      const d = pointsToSvgPolygonPath(pts);
      if (!d || alpha <= 0.004) return;
      const qA = Math.round(alpha * 20) / 20;
      const key = `${c}|${qA}`;
      const map = fillBuckets[role];
      let entry = map.get(key);
      if (!entry) {
        entry = { color: c, alpha: qA, d: [] };
        map.set(key, entry);
      }
      entry.d.push(d);
    },
    fillDot(x, y, radius, c, alpha, role = "accent") {
      if (radius <= 0.1 || alpha <= 0.004) return;
      const r = svgFmt(radius);
      const d = `M${svgFmt(x - radius)} ${svgFmt(y)} A${r} ${r} 0 1 0 ${svgFmt(x + radius)} ${svgFmt(y)} A${r} ${r} 0 1 0 ${svgFmt(x - radius)} ${svgFmt(y)} Z`;
      const qA = Math.round(alpha * 20) / 20;
      const key = `${c}|${qA}`;
      const map = fillBuckets[role];
      let entry = map.get(key);
      if (!entry) {
        entry = { color: c, alpha: qA, d: [] };
        map.set(key, entry);
      }
      entry.d.push(d);
    },
  };

  const adaptiveStep = Math.max(
    4 * strokeScale,
    Math.min(14 * strokeScale, (4 + polylines.length / 260) * strokeScale),
  );

  for (let i = 0; i < polylines.length; i += 1) {
    renderArtisticFeaturePolyline(target, {
      rawPts: polylines[i]!,
      baseWidthPx,
      color,
      baseOpacity: opacity,
      config,
      worldOffsetX: 0,
      worldOffsetY: 0,
      scaleFactor: strokeScale,
      stepPx: adaptiveStep,
      dashPx,
      gapPx,
      isRail,
      seedOffset: 13,
    });
  }

  const lines: string[] = [];
  for (const role of ["bleed", "main", "accent"] as RoleKey[]) {
    for (const entry of strokeBuckets[role].values()) {
      const opacityAttr =
        entry.alpha < 0.999 ? ` stroke-opacity="${svgFmt(entry.alpha)}"` : "";
      lines.push(
        `  <path d="${entry.d.join(" ")}" fill="none" stroke="${escapeXmlAttr(entry.color)}" stroke-width="${svgFmt(entry.width)}" stroke-linecap="${entry.cap}" stroke-linejoin="round"${opacityAttr} />`,
      );
    }
    for (const entry of fillBuckets[role].values()) {
      const opacityAttr =
        entry.alpha < 0.999 ? ` fill-opacity="${svgFmt(entry.alpha)}"` : "";
      lines.push(
        `  <path d="${entry.d.join(" ")}" fill="${escapeXmlAttr(entry.color)}" stroke="none"${opacityAttr} />`,
      );
    }
  }

  if (lines.length === 0) return null;
  const cssBlendMode =
    config.blendStrength > 0
      ? config.blendMode === "multiply" ||
        config.blendMode === "papercut-printed"
        ? "multiply"
        : config.blendMode === "overlay"
          ? "overlay"
          : config.blendMode === "soft-light"
            ? "soft-light"
            : config.blendMode === "screen"
              ? "screen"
              : null
      : null;
  const blendStyleAttr = cssBlendMode
    ? ` style="mix-blend-mode:${cssBlendMode}"`
    : "";
  const blendDataAttr =
    config.blendMode !== "normal"
      ? ` data-blend-mode="${escapeXmlAttr(config.blendMode)}" data-blend-strength="${Math.round(config.blendStrength)}"`
      : "";
  return `<g id="map-layer-${escapeXmlAttr(groupId)}" data-artistic-style="${escapeXmlAttr(config.style)}"${blendDataAttr}${blendStyleAttr}>\n${lines.join("\n")}\n</g>`;
}

export const ARTISTIC_TARGET_LINE_LAYER_IDS = new Set([
  "waterway",
  "rail",
  "road-path-overview",
  "road-minor-overview-low",
  "road-minor-overview-mid",
  "road-minor-overview-high",
  "road-path-casing",
  "road-minor-mid-casing",
  "road-minor-high-casing",
  "road-major-casing",
  "road-path",
  "road-minor-low",
  "road-minor-mid",
  "road-minor-high",
  "road-major",
]);
