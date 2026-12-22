import maplibregl from "maplibre-gl";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import {
  applyTerrainElevationCurve,
  encodeImageDataToPngBuffer,
  normalizeTerrainExaggeration,
} from "@/features/map/infrastructure/terrainDem";
import {
  PAPERCUT_MAX_ZOOM,
  PAPERCUT_PAD,
  PAPERCUT_PADDED_SIZE,
  PAPERCUT_TILE_SIZE,
  buildPaddedBathymetrySourceGrid,
  buildPaddedNativeGrid,
  buildPaddedVectorWaterMask,
  computeShoreDistanceGrid,
  depthToRampT,
  elevationToRampT,
  forwardDepthWarp,
  forwardLandWarp,
  getPapercutBathySourceVersion,
  inverseDepthWarp,
  inverseLandWarp,
  loadPaperGrainTexture,
  normalizePapercutBathyMaxDepth,
  normalizePapercutBathyMinDepth,
  normalizePapercutBathyPalette,
  normalizePapercutPalette,
  normalizePapercutSmoothing,
  normalizePapercutSteps,
  onPapercutBathySourceVersionBump,
  parsePapercutHexTriplet,
  resolveBandScale,
  resolveBathyBandScale,
  resolvePapercutBathyRampColors,
  resolvePapercutRampColors,
  samplePapercutColorRamp,
  smoothScalarGrid,
  type PapercutBathyPalette,
  type PapercutLandSurfaceSample,
  type PapercutPalette,
  type PapercutPaperTextureData,
} from "@/features/map/infrastructure/papercutTerrain";
import { normalizeHexColor, parseHex, rgbToHsl } from "@/shared/utils/color";

export type TerrainStyle = "none" | "satellite" | "papercut" | "watercolor";

export const TERRAIN_STYLE_OPTIONS: {
  value: TerrainStyle;
  label: string;
}[] = [
  { value: "none", label: "None (Theme default)" },
  { value: "satellite", label: "Satellite Land Coloring" },
  { value: "papercut", label: "Papercut" },
  { value: "watercolor", label: "Watercolor" },
];

export const DEFAULT_TERRAIN_STYLE: TerrainStyle = "none";

export function normalizeTerrainStyle(value: unknown): TerrainStyle {
  if (
    value === "none" ||
    value === "satellite" ||
    value === "papercut" ||
    value === "watercolor"
  ) {
    return value;
  }
  return DEFAULT_TERRAIN_STYLE;
}

export function inferTerrainStyleFromFlags(flags: {
  terrainStyle?: unknown;
  includeSatelliteLand?: boolean;
  includePapercut?: boolean;
  includePapercutBathy?: boolean;
  includeWatercolor?: boolean;
  includeWatercolorBathy?: boolean;
}): TerrainStyle {
  if (
    flags.terrainStyle === "none" ||
    flags.terrainStyle === "satellite" ||
    flags.terrainStyle === "papercut" ||
    flags.terrainStyle === "watercolor"
  ) {
    return flags.terrainStyle;
  }
  if (flags.includeWatercolor || flags.includeWatercolorBathy) {
    return "watercolor";
  }
  if (flags.includePapercut || flags.includePapercutBathy) {
    return "papercut";
  }
  if (flags.includeSatelliteLand) {
    return "satellite";
  }
  return "none";
}

export type WatercolorBrushStyle =
  | "wet-on-wet"
  | "layered-wash"
  | "dry-brush"
  | "granulating";

export interface WatercolorBrushStyleOption {
  value: WatercolorBrushStyle;
  label: string;
  description: string;
}

export const WATERCOLOR_BRUSH_STYLE_OPTIONS: WatercolorBrushStyleOption[] = [
  {
    value: "wet-on-wet",
    label: "Wet-on-Wet",
    description:
      "Soft blooming washes that diffuse and bleed organically across elevation transitions.",
  },
  {
    value: "layered-wash",
    label: "Layered Wash",
    description:
      "Translucent glazed elevation bands with delicate pigment pooling along wash edges.",
  },
  {
    value: "dry-brush",
    label: "Dry Brush",
    description:
      "Textured broken strokes that skim across cold-press paper peaks and ridges.",
  },
  {
    value: "granulating",
    label: "Granulating Wash",
    description:
      "Mineral pigment settling into paper valleys and terrain creases for rich sedimentary depth.",
  },
];

export const DEFAULT_WATERCOLOR_BRUSH_STYLE: WatercolorBrushStyle =
  "layered-wash";
export const DEFAULT_WATERCOLOR_EDGE_BLEED = "55";
export const DEFAULT_WATERCOLOR_PIGMENT_POOLING = "60";
export const DEFAULT_WATERCOLOR_PAPER_GRAIN = "70";

export const WATERCOLOR_SOURCE_ID = "watercolor-terrain-source";
export const WATERCOLOR_LAYER_ID = "watercolor-terrain";
export const WATERCOLOR_BATHY_SOURCE_ID = "watercolor-bathy-source";
export const WATERCOLOR_BATHY_LAYER_ID = "watercolor-bathy";
export const WATERCOLOR_MAX_ZOOM = PAPERCUT_MAX_ZOOM;

const WATERCOLOR_PROTOCOL_ID = "tommap-watercolor";
const WATERCOLOR_BATHY_PROTOCOL_ID = "tommap-watercolor-bathy";

const TILE_SIZE = PAPERCUT_TILE_SIZE;
const PAD = PAPERCUT_PAD;
const PADDED_SIZE = PAPERCUT_PADDED_SIZE;
const FALLBACK_WATER_INNER_DIST_PX = 8.0;
const RENDERED_TILE_CACHE_LIMIT = 220;
const LAND_SURFACE_CACHE_LIMIT = 140;

const renderedWatercolorTileCache = new Map<string, ArrayBuffer>();
const watercolorLandSurfaceCache = new Map<string, PapercutLandSurfaceSample>();
const inFlightWatercolorSurface = new Map<
  string,
  Promise<PapercutLandSurfaceSample | null>
>();
let watercolorProtocolsRegistered = false;

onPapercutBathySourceVersionBump(() => {
  for (const key of Array.from(renderedWatercolorTileCache.keys())) {
    if (key.startsWith("wc-bathy|")) {
      renderedWatercolorTileCache.delete(key);
    }
  }
});

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-6) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / denom, 0, 1);
  return t * t * (3 - 2 * t);
}

function lruGet<K, V>(map: Map<K, V>, key: K): V | undefined {
  const value = map.get(key);
  if (value !== undefined) {
    map.delete(key);
    map.set(key, value);
  }
  return value;
}

function lruSet<K, V>(
  map: Map<K, V>,
  key: K,
  value: V,
  maxSize: number,
): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) {
      map.delete(oldest);
    }
  }
  map.set(key, value);
}

export function normalizeWatercolorBrushStyle(
  value: unknown,
): WatercolorBrushStyle {
  if (
    value === "wet-on-wet" ||
    value === "layered-wash" ||
    value === "dry-brush" ||
    value === "granulating"
  ) {
    return value;
  }
  return DEFAULT_WATERCOLOR_BRUSH_STYLE;
}

export function normalizeWatercolorPercent(
  value: unknown,
  fallback: string,
): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(fallback);
  return Math.round(clamp(num, 0, 100) / 5) * 5;
}

export function normalizeWatercolorEdgeBleed(value: unknown): number {
  return normalizeWatercolorPercent(value, DEFAULT_WATERCOLOR_EDGE_BLEED);
}

export function normalizeWatercolorPigmentPooling(value: unknown): number {
  return normalizeWatercolorPercent(value, DEFAULT_WATERCOLOR_PIGMENT_POOLING);
}

export function normalizeWatercolorPaperGrain(value: unknown): number {
  return normalizeWatercolorPercent(value, DEFAULT_WATERCOLOR_PAPER_GRAIN);
}

/* ──────────────────────────────────────────────────────────────────────────
 * Seamless World-Space Procedural Watercolor Noise (Zero Tile Seams)
 * ────────────────────────────────────────────────────────────────────────── */

function hash2D(ix: number, iy: number, seed: number): number {
  let h =
    Math.imul(ix | 0, 374761393) +
    Math.imul(iy | 0, 668265263) +
    Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);
  const top = a + (b - a) * ux;
  const bot = c + (d - c) * ux;
  return top + (bot - top) * uy;
}

function fbm3(x: number, y: number, seed: number): number {
  const n0 = valueNoise2D(x, y, seed);
  const n1 = valueNoise2D(x * 2.07 + 13.7, y * 2.07 - 9.3, seed + 19);
  const n2 = valueNoise2D(x * 4.21 - 21.1, y * 4.21 + 17.5, seed + 47);
  return n0 * 0.56 + n1 * 0.3 + n2 * 0.14;
}

/**
 * Computes a warm cold-press cotton paper base RGB suited to the active theme
 * (bright cotton cream on light themes; deep rag paper on dark themes).
 */
function resolvePaperBaseRgb(
  themeLandHex: string,
): [number, number, number] {
  const clean = normalizeHexColor(themeLandHex) || "#f5f1e8";
  const rgb = parseHex(clean);
  if (!rgb) return [247, 243, 234];
  const hsl = rgbToHsl(rgb);
  if (hsl.l < 0.42) {
    // Dark theme: deep matte rag paper slightly lighter than background for dry-brush show-through
    return [
      clamp(Math.round(rgb.r + (235 - rgb.r) * 0.16), 0, 255),
      clamp(Math.round(rgb.g + (232 - rgb.g) * 0.16), 0, 255),
      clamp(Math.round(rgb.b + (225 - rgb.b) * 0.16), 0, 255),
    ];
  }
  // Light theme: bright cold-press cotton white softly harmonized with theme land
  return [
    clamp(Math.round(rgb.r * 0.32 + 252 * 0.68), 0, 255),
    clamp(Math.round(rgb.g * 0.32 + 249 * 0.68), 0, 255),
    clamp(Math.round(rgb.b * 0.32 + 242 * 0.68), 0, 255),
  ];
}

/**
 * Deepens and slightly enriches pigment saturation for authentic watercolor
 * capillary pooling along drying edges and sedimentary granulation valleys.
 */
function applyPigmentDeepening(
  r: number,
  g: number,
  b: number,
  amount: number,
): [number, number, number] {
  if (amount <= 0.001) return [r, g, b];
  const a = clamp(amount, 0, 0.85);
  // Multiplicative self-glaze deepens darker channels faster -> richer hue & darker edge
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const glazeR = rn * (0.58 + 0.42 * rn);
  const glazeG = gn * (0.56 + 0.44 * gn);
  const glazeB = bn * (0.58 + 0.42 * bn);
  return [
    (rn + (glazeR - rn) * a) * 255,
    (gn + (glazeG - gn) * a) * 255,
    (bn + (glazeB - bn) * a) * 255,
  ];
}

/**
 * Mixes translucent watercolor pigment over a paper substrate using a
 * Kubelka-Munk-inspired wet glaze curve (softer and more luminous than flat alpha).
 */
function glazeOverPaper(
  pigmentR: number,
  pigmentG: number,
  pigmentB: number,
  paperR: number,
  paperG: number,
  paperB: number,
  coverage: number,
): [number, number, number] {
  const c = clamp(coverage, 0, 1);
  // Blend linear mix with multiplicative tint so wet glazes glow over cotton paper
  const mulR = (pigmentR * paperR) / 255;
  const mulG = (pigmentG * paperG) / 255;
  const mulB = (pigmentB * paperB) / 255;
  const targetR = pigmentR * 0.72 + mulR * 0.28;
  const targetG = pigmentG * 0.72 + mulG * 0.28;
  const targetB = pigmentB * 0.72 + mulB * 0.28;
  return [
    paperR + (targetR - paperR) * c,
    paperG + (targetG - paperG) * c,
    paperB + (targetB - paperB) * c,
  ];
}

interface WatercolorBrushEvalResult {
  r: number;
  g: number;
  b: number;
  poolStrength: number;
  toothDelta: number;
}

/**
 * Applies the selected Watercolor Brush Style optics (Wet-on-Wet, Layered Wash,
 * Dry Brush, Granulating Wash) to a sampled watercolor wash pixel.
 */
function applyWatercolorBrushOptics(params: {
  worldX: number;
  worldY: number;
  baseR: number;
  baseG: number;
  baseB: number;
  paperRgb: [number, number, number];
  edgeProximity: number; // 0 inside wash, 1 right at wash transition rim
  slopeMag: number; // local elevation gradient magnitude
  brushStyle: WatercolorBrushStyle;
  bleedNorm: number;
  poolingNorm: number;
  grainNorm: number;
  fiberDelta: number;
}): WatercolorBrushEvalResult {
  const {
    worldX,
    worldY,
    paperRgb,
    edgeProximity,
    slopeMag,
    brushStyle,
    bleedNorm,
    poolingNorm,
    grainNorm,
    fiberDelta,
  } = params;

  let r = params.baseR;
  let g = params.baseG;
  let b = params.baseB;

  // Seamless organic water-density variation across each wash (prevents flat fills)
  const washMottle = fbm3(worldX * 0.017, worldY * 0.017, 103); // 0..1
  const bloomWave = fbm3(worldX * 0.045, worldY * 0.045, 211); // 0..1
  const fineTooth = valueNoise2D(worldX * 0.34, worldY * 0.34, 307); // 0..1
  const microGran = valueNoise2D(worldX * 0.62, worldY * 0.62, 419); // 0..1

  // Combine authentic cotton fiber texture with procedural cold-press valleys/peaks
  const combinedTooth = clamp(
    0.5 + (fineTooth - 0.5) * 0.55 + fiberDelta * 2.2,
    0,
    1,
  );
  const toothDelta = combinedTooth - 0.5;

  let poolStrength = 0;

  if (brushStyle === "wet-on-wet") {
    // Lush watery pigment blooms, soft feathered diffusion, airy paper glow
    const waterLoad = clamp(
      0.74 + (washMottle - 0.5) * (0.28 + bleedNorm * 0.22) + (bloomWave - 0.5) * 0.14,
      0.42,
      1.0,
    );
    [r, g, b] = glazeOverPaper(
      r,
      g,
      b,
      paperRgb[0],
      paperRgb[1],
      paperRgb[2],
      waterLoad,
    );

    // Subtle soft backrun bloom ring at wet junctions
    const backrunNoise = smoothstep(0.32, 0.78, bloomWave);
    poolStrength = edgeProximity * poolingNorm * (0.34 + 0.32 * backrunNoise);
    [r, g, b] = applyPigmentDeepening(r, g, b, poolStrength);

    // Gentle sunlit wet-bloom lift inside wash centers
    const centerLift =
      (1 - edgeProximity) * smoothstep(0.62, 0.92, washMottle) * (0.08 + bleedNorm * 0.1);
    r += (paperRgb[0] - r) * centerLift;
    g += (paperRgb[1] - g) * centerLift;
    b += (paperRgb[2] - b) * centerLift;
  } else if (brushStyle === "layered-wash") {
    // Classic cartographic watercolor glazes with crisp capillary pigment rims
    const glazeLoad = clamp(
      0.82 + (washMottle - 0.5) * 0.2 + (bloomWave - 0.5) * 0.1,
      0.55,
      1.0,
    );
    [r, g, b] = glazeOverPaper(
      r,
      g,
      b,
      paperRgb[0],
      paperRgb[1],
      paperRgb[2],
      glazeLoad,
    );

    // Strong capillary pigment pooling rim right along each wash boundary
    const rimMod = 0.72 + 0.56 * bloomWave;
    poolStrength = clamp(edgeProximity * poolingNorm * 0.78 * rimMod, 0, 0.82);
    [r, g, b] = applyPigmentDeepening(r, g, b, poolStrength);

    // Subtle second-order inner wash halo (water pushes pigment slightly outward)
    const innerLift =
      smoothstep(0.2, 0.65, edgeProximity) *
      (1 - smoothstep(0.7, 1.0, edgeProximity)) *
      poolingNorm *
      0.1;
    r += (paperRgb[0] - r) * innerLift;
    g += (paperRgb[1] - g) * innerLift;
    b += (paperRgb[2] - b) * innerLift;
  } else if (brushStyle === "dry-brush") {
    // Anisotropic directional brush streaks skipping over raised cold-press paper peaks
    const strokeAngle = 0.38; // subtle diagonal painterly sweep (~22 deg)
    const cosA = Math.cos(strokeAngle);
    const sinA = Math.sin(strokeAngle);
    const rx = worldX * cosA - worldY * sinA;
    const ry = worldX * sinA + worldY * cosA;
    const bristleBand = fbm3(rx * 0.022, ry * 0.16, 521); // elongated brush fibers
    const fineBristle = valueNoise2D(rx * 0.06, ry * 0.42, 617);
    const streakField = bristleBand * 0.65 + fineBristle * 0.35;

    // Paper peaks reject dry pigment; valleys & stroke centers hold pigment
    const paperPeak = clamp(
      combinedTooth * 0.62 + microGran * 0.38,
      0,
      1,
    );
    const drySkipThreshold = 0.22 + grainNorm * 0.36;
    const bristleLoad = clamp(
      smoothstep(
        drySkipThreshold - 0.18,
        drySkipThreshold + 0.32,
        streakField + 0.28 - paperPeak * (0.48 + grainNorm * 0.25),
      ),
      0.16,
      1.0,
    );
    // Keep wash interior richer while letting edges and paper peaks break up naturally
    const dryCoverage = clamp(
      bristleLoad * (0.86 - edgeProximity * (0.18 + bleedNorm * 0.22)) +
        (1 - grainNorm) * 0.2,
      0.14,
      0.98,
    );
    [r, g, b] = glazeOverPaper(
      r,
      g,
      b,
      paperRgb[0],
      paperRgb[1],
      paperRgb[2],
      dryCoverage,
    );

    // Broken pigment edge accents where bristle tips catch paper tooth
    poolStrength =
      edgeProximity *
      poolingNorm *
      0.54 *
      smoothstep(0.35, 0.8, streakField);
    [r, g, b] = applyPigmentDeepening(r, g, b, poolStrength);
  } else {
    // "granulating": Mineral pigment flocculates into paper valleys & slope creases
    const sedimentField =
      (1 - combinedTooth) * 0.52 +
      (1 - microGran) * 0.33 +
      (1 - bloomWave) * 0.15;
    const valleySettle = smoothstep(0.34, 0.84, sedimentField);
    const slopeSettle = clamp(slopeMag * 1.4, 0, 1) * 0.25;

    const granCoverage = clamp(
      0.66 + (washMottle - 0.5) * 0.22 + valleySettle * 0.28,
      0.42,
      1.0,
    );
    [r, g, b] = glazeOverPaper(
      r,
      g,
      b,
      paperRgb[0],
      paperRgb[1],
      paperRgb[2],
      granCoverage,
    );

    // Heavy mineral pigment darkening inside paper tooth pits & wash margins
    const mineralPool = clamp(
      valleySettle * (0.34 + grainNorm * 0.32) +
        edgeProximity * poolingNorm * (0.48 + 0.34 * valleySettle) +
        slopeSettle * poolingNorm * 0.3,
      0,
      0.82,
    );
    poolStrength = mineralPool;
    [r, g, b] = applyPigmentDeepening(r, g, b, mineralPool);

    // Crisp luminous paper crests where mineral pigment drained away
    const crestLift =
      smoothstep(0.64, 0.94, combinedTooth) * (0.08 + grainNorm * 0.16);
    r += (paperRgb[0] - r) * crestLift;
    g += (paperRgb[1] - g) * crestLift;
    b += (paperRgb[2] - b) * crestLift;
  }

  // Cold-press cotton paper fiber tooth applied across all watercolor brush styles
  if (grainNorm > 0.005) {
    const toothScale = brushStyle === "dry-brush" ? 1.25 : 1.0;
    const mul = 1 + toothDelta * grainNorm * 0.34 * toothScale;
    const lift =
      (fiberDelta * 36 + (fineTooth - 0.5) * 14) * grainNorm * toothScale;
    r = r * mul + lift;
    g = g * mul + lift;
    b = b * mul + lift;
  }

  return { r, g, b, poolStrength, toothDelta };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Land Watercolor Elevation Tile Renderer
 * ────────────────────────────────────────────────────────────────────────── */

function renderLandWatercolorTileImageData(
  z: number,
  tileX: number,
  tileY: number,
  rawPaddedElev: Float32Array,
  exaggeration: number,
  steps: number,
  smoothing: number,
  brushStyle: WatercolorBrushStyle,
  edgeBleed: number,
  pigmentPooling: number,
  paperGrain: number,
  rampRgb: [number, number, number][],
  paperRgb: [number, number, number],
  paperTexture: PapercutPaperTextureData | null,
): { imageData: ImageData; surface: PapercutLandSurfaceSample } {
  const totalPixels = PADDED_SIZE * PADDED_SIZE;
  const clampedLand = new Float32Array(totalPixels);
  const applyCurve = exaggeration > 1.001;

  for (let i = 0; i < totalPixels; i += 1) {
    const raw = rawPaddedElev[i];
    if (raw > 0) {
      clampedLand[i] = applyCurve
        ? applyTerrainElevationCurve(raw, exaggeration)
        : raw;
    }
  }

  const blurRadius =
    smoothing <= 0 ? 0 : Math.max(1, Math.round((smoothing / 100) * 10));
  const smoothed = smoothScalarGrid(clampedLand, PADDED_SIZE, blurRadius);

  const bandScale = resolveBandScale(z, steps);
  const bandFloat = new Float32Array(totalPixels);
  for (let i = 0; i < totalPixels; i += 1) {
    const e = smoothed[i];
    bandFloat[i] = e <= 0.5 ? 0 : forwardLandWarp(e) * bandScale;
  }

  const bandColorCache = new Map<number, [number, number, number]>();
  const getBandColor = (b: number): [number, number, number] => {
    const clampedB = Math.max(0, b);
    let color = bandColorCache.get(clampedB);
    if (!color) {
      const repElev =
        clampedB <= 0 ? 0 : inverseLandWarp((clampedB + 0.5) / bandScale);
      const t = elevationToRampT(repElev);
      color = samplePapercutColorRamp(rampRgb, t);
      bandColorCache.set(clampedB, color);
    }
    return color;
  };

  const bleedNorm = clamp(edgeBleed / 100, 0, 1);
  const poolingNorm = clamp(pigmentPooling / 100, 0, 1);
  const grainNorm = clamp(paperGrain / 100, 0, 1);

  // Domain warp radius in pixels so wash edges bloom & wander organically
  const spatialWarpPx =
    (brushStyle === "wet-on-wet"
      ? 3.2
      : brushStyle === "layered-wash"
        ? 2.4
        : brushStyle === "dry-brush"
          ? 2.8
          : 2.2) *
    (0.2 + bleedNorm * 1.15);

  // Transition softness fraction inside each elevation band
  const bandSoftness =
    brushStyle === "wet-on-wet"
      ? 0.28 + bleedNorm * 0.56
      : brushStyle === "layered-wash"
        ? 0.08 + bleedNorm * 0.3
        : brushStyle === "dry-brush"
          ? 0.14 + bleedNorm * 0.34
          : 0.14 + bleedNorm * 0.38;

  // How strongly wet-on-wet also mixes continuous hypsometric gradient with stepped washes
  const continuousWashMix =
    brushStyle === "wet-on-wet"
      ? 0.25 + bleedNorm * 0.5
      : brushStyle === "granulating"
        ? 0.1 + bleedNorm * 0.25
        : bleedNorm * 0.14;

  const sampleBilinearBandFloat = (fx: number, fy: number): number => {
    const cfx = clamp(fx, 1, PADDED_SIZE - 2.001);
    const cfy = clamp(fy, 1, PADDED_SIZE - 2.001);
    const x0 = Math.floor(cfx);
    const y0 = Math.floor(cfy);
    const tx = cfx - x0;
    const ty = cfy - y0;
    const r0 = y0 * PADDED_SIZE + x0;
    const r1 = r0 + PADDED_SIZE;
    const top = bandFloat[r0] + (bandFloat[r0 + 1] - bandFloat[r0]) * tx;
    const bot = bandFloat[r1] + (bandFloat[r1 + 1] - bandFloat[r1]) * tx;
    return top + (bot - top) * ty;
  };

  const outPixels = new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4);
  const surfaceRgb = new Uint8Array(TILE_SIZE * TILE_SIZE * 3);
  const surfaceShadow = new Uint8Array(TILE_SIZE * TILE_SIZE);
  const surfaceBevel = new Uint8Array(TILE_SIZE * TILE_SIZE);
  const surfaceCutEdge = new Uint8Array(TILE_SIZE * TILE_SIZE);
  const texW = paperTexture?.width ?? 0;
  const texH = paperTexture?.height ?? 0;
  const texDelta = paperTexture?.delta ?? null;

  for (let py = 0; py < TILE_SIZE; py += 1) {
    const gy = py + PAD;
    const row = gy * PADDED_SIZE;
    const worldY = tileY * TILE_SIZE + py;

    for (let px = 0; px < TILE_SIZE; px += 1) {
      const gx = px + PAD;
      const idx = row + gx;
      const worldX = tileX * TILE_SIZE + px;

      // Seamless world-space domain warp so wash contours ripple like water on paper
      const wxNoise = fbm3(worldX * 0.024, worldY * 0.024, 31) - 0.5;
      const wyNoise = fbm3(worldX * 0.024 + 57.3, worldY * 0.024 - 41.9, 67) - 0.5;
      const edgeWiggle =
        (fbm3(worldX * 0.075, worldY * 0.075, 97) - 0.5) *
        (0.08 + bleedNorm * 0.24);

      const warpedBf = Math.max(
        0,
        sampleBilinearBandFloat(
          gx + wxNoise * spatialWarpPx * 2,
          gy + wyNoise * spatialWarpPx * 2,
        ) + edgeWiggle,
      );

      const gxSlope = (bandFloat[idx + 1] - bandFloat[idx - 1]) * 0.5;
      const gySlope =
        (bandFloat[idx + PADDED_SIZE] - bandFloat[idx - PADDED_SIZE]) * 0.5;
      const grad = Math.hypot(gxSlope, gySlope);

      const b = Math.floor(warpedBf);
      const frac = warpedBf - b;

      // Blend stepped watercolor wash bands smoothly across an organic feathered edge
      const effectiveSoft = clamp(
        Math.max(bandSoftness, grad * 1.15),
        0.05,
        0.92,
      );
      const cCurr = getBandColor(b);
      let r = cCurr[0];
      let g = cCurr[1];
      let bl = cCurr[2];

      let edgeProximity = 0;
      if (b > 0 && frac < effectiveSoft) {
        const tBlend = smoothstep(0, effectiveSoft, frac);
        const cLower = getBandColor(b - 1);
        r = cLower[0] + (r - cLower[0]) * tBlend;
        g = cLower[1] + (g - cLower[1]) * tBlend;
        bl = cLower[2] + (bl - cLower[2]) * tBlend;
        // Capillary pooling peaks near the drying rim of the higher wash (tBlend ~ 0.55..0.85)
        edgeProximity = Math.sin(tBlend * Math.PI);
      } else if (frac > 1 - effectiveSoft * 0.5) {
        // Subtle anticipation right before stepping up into the next wash
        const nearTop = clamp(
          (frac - (1 - effectiveSoft * 0.5)) / (effectiveSoft * 0.5),
          0,
          1,
        );
        edgeProximity = nearTop * 0.35;
      }

      // Optional continuous wet-on-wet hypsometric glaze blend
      if (continuousWashMix > 0.01 && warpedBf > 0) {
        const contElev = inverseLandWarp(warpedBf / bandScale);
        const contColor = samplePapercutColorRamp(
          rampRgb,
          elevationToRampT(contElev),
        );
        r += (contColor[0] - r) * continuousWashMix;
        g += (contColor[1] - g) * continuousWashMix;
        bl += (contColor[2] - bl) * continuousWashMix;
      }

      let fiberDelta = 0;
      if (texDelta && grainNorm > 0.005) {
        const u = ((worldX % texW) + texW) % texW;
        const v = ((worldY % texH) + texH) % texH;
        fiberDelta = texDelta[v * texW + u];
      }

      const painted = applyWatercolorBrushOptics({
        worldX,
        worldY,
        baseR: r,
        baseG: g,
        baseB: bl,
        paperRgb,
        edgeProximity,
        slopeMag: grad,
        brushStyle,
        bleedNorm,
        poolingNorm,
        grainNorm,
        fiberDelta,
      });

      const pixelIdx = py * TILE_SIZE + px;
      const outIdx = pixelIdx * 4;
      const rgbIdx = pixelIdx * 3;
      const rr = clamp(Math.round(painted.r), 0, 255);
      const gg = clamp(Math.round(painted.g), 0, 255);
      const bb = clamp(Math.round(painted.b), 0, 255);

      outPixels[outIdx] = rr;
      outPixels[outIdx + 1] = gg;
      outPixels[outIdx + 2] = bb;
      outPixels[outIdx + 3] = 255;

      surfaceRgb[rgbIdx] = rr;
      surfaceRgb[rgbIdx + 1] = gg;
      surfaceRgb[rgbIdx + 2] = bb;
      // Gentle wash pooling cue in shadow channel so "Papercut Shadow" still gives a soft
      // watercolor edge darkening if the user pairs it with Watercolor terrain
      surfaceShadow[pixelIdx] = clamp(
        Math.round(painted.poolStrength * 110),
        0,
        255,
      );
      surfaceBevel[pixelIdx] = 0;
      surfaceCutEdge[pixelIdx] = clamp(
        Math.round(edgeProximity * poolingNorm * 90),
        0,
        255,
      );
    }
  }

  return {
    imageData: new ImageData(outPixels, TILE_SIZE, TILE_SIZE),
    surface: {
      size: TILE_SIZE,
      rgb: surfaceRgb,
      shadowAlpha: surfaceShadow,
      bevelAlpha: surfaceBevel,
      cutEdge: surfaceCutEdge,
    },
  };
}

/* ──────────────────────────────────────────────────────────────────────────
 * Bathymetry Watercolor Tile Renderer (Oceans, Coastal Shelves & Lakes)
 * ────────────────────────────────────────────────────────────────────────── */

function renderBathyWatercolorTileImageData(
  z: number,
  tileX: number,
  tileY: number,
  bathyPaddedElev: Float32Array,
  vecWaterAlpha: Uint8Array | null,
  steps: number,
  smoothing: number,
  brushStyle: WatercolorBrushStyle,
  edgeBleed: number,
  pigmentPooling: number,
  paperGrain: number,
  minDepthMeters: number,
  maxDepthMeters: number,
  rampRgb: [number, number, number][],
  paperRgb: [number, number, number],
  paperTexture: PapercutPaperTextureData | null,
): ImageData {
  const totalPixels = PADDED_SIZE * PADDED_SIZE;
  const rawDepth = new Float32Array(totalPixels);
  // 0 = real bathymetry water, 1 = dry land, 2 = vector water without bathymetry data
  const pixelKind = new Uint8Array(totalPixels);
  let hasFallbackWater = false;

  for (let i = 0; i < totalPixels; i += 1) {
    const be = bathyPaddedElev[i];
    if (be >= -0.05) {
      if (vecWaterAlpha && vecWaterAlpha[i] >= 24) {
        pixelKind[i] = 2;
        hasFallbackWater = true;
      } else {
        pixelKind[i] = 1;
      }
      rawDepth[i] = 0;
    } else {
      pixelKind[i] = 0;
      rawDepth[i] = -be;
    }
  }

  const blurRadius =
    smoothing <= 0 ? 0 : Math.max(1, Math.round((smoothing / 100) * 10));
  const smoothedDepth = smoothScalarGrid(rawDepth, PADDED_SIZE, blurRadius);

  let smoothedShoreDist: Float32Array | null = null;
  if (hasFallbackWater && vecWaterAlpha) {
    const rawShoreDist = computeShoreDistanceGrid(vecWaterAlpha, PADDED_SIZE);
    const fallbackBlurRadius =
      smoothing <= 0 ? 0 : Math.max(1, Math.round((smoothing / 100) * 4));
    smoothedShoreDist =
      fallbackBlurRadius > 0
        ? smoothScalarGrid(rawShoreDist, PADDED_SIZE, fallbackBlurRadius)
        : rawShoreDist;
  }

  const hasMinDepth = minDepthMeters > 0.05;
  const hasAutoMaxDepth = maxDepthMeters > 0.25;
  const firstCutoutBand = hasMinDepth ? -2 : -1;
  const allowFallbackCenter = hasMinDepth ? true : steps >= 2;
  const bandScale = resolveBathyBandScale(z, steps);
  const autoEffectiveMax = hasAutoMaxDepth
    ? Math.max(minDepthMeters + 1, maxDepthMeters)
    : 0;
  const autoStepSize = hasAutoMaxDepth
    ? (autoEffectiveMax - minDepthMeters) / Math.max(1, steps)
    : 1;

  const bandFloat = new Float32Array(totalPixels);
  const bandIdx = new Int16Array(totalPixels);

  for (let i = 0; i < totalPixels; i += 1) {
    const kind = pixelKind[i];
    if (kind === 1) {
      bandFloat[i] = 0;
      bandIdx[i] = 0;
    } else if (kind === 2) {
      const dNorm =
        (smoothedShoreDist ? smoothedShoreDist[i] : 1) /
        FALLBACK_WATER_INNER_DIST_PX;
      if (!allowFallbackCenter || dNorm < 1.0) {
        bandFloat[i] = -clamp(dNorm, 0.02, 0.999);
        bandIdx[i] = -1;
      } else {
        const innerProgress = clamp((dNorm - 1.0) * 0.65, 0.001, 0.85);
        bandFloat[i] = -1 - innerProgress;
        bandIdx[i] = -2;
      }
    } else if (hasMinDepth) {
      const d = smoothedDepth[i];
      if (d < minDepthMeters) {
        bandFloat[i] = -clamp(d / minDepthMeters, 0.02, 0.999);
        bandIdx[i] = -1;
      } else if (hasAutoMaxDepth) {
        const linearSteps = clamp(
          (d - minDepthMeters) / autoStepSize,
          0.001,
          steps - 0.0001,
        );
        const bf = -1 - linearSteps;
        bandFloat[i] = bf;
        bandIdx[i] = Math.floor(bf);
      } else {
        const excess = Math.max(0.02, d - minDepthMeters);
        const bf = -1 - Math.max(0.001, forwardDepthWarp(excess) * bandScale);
        bandFloat[i] = bf;
        bandIdx[i] = Math.floor(bf);
      }
    } else if (hasAutoMaxDepth) {
      const d = Math.max(0.05, smoothedDepth[i]);
      const linearSteps = clamp(d / autoStepSize, 0.001, steps - 0.0001);
      const bf = -linearSteps;
      bandFloat[i] = bf;
      bandIdx[i] = Math.floor(bf);
    } else {
      const d = Math.max(0.25, smoothedDepth[i]);
      const bf = -(forwardDepthWarp(d) * bandScale);
      bandFloat[i] = bf;
      bandIdx[i] = Math.floor(bf);
    }
  }

  // Distance from dry shore into water (for natural watercolor shoreline wash & capillary ring)
  const waterBinary = new Uint8Array(totalPixels);
  for (let i = 0; i < totalPixels; i += 1) {
    waterBinary[i] = bandIdx[i] < 0 ? 255 : 0;
  }
  const waterShoreDist = computeShoreDistanceGrid(waterBinary, PADDED_SIZE);

  const bandColorCache = new Map<number, [number, number, number]>();
  const getWaterBandColor = (b: number): [number, number, number] => {
    const clampedB = Math.min(firstCutoutBand, b);
    let color = bandColorCache.get(clampedB);
    if (!color) {
      const depthBandIdx = firstCutoutBand - clampedB;
      let t: number;
      if (hasAutoMaxDepth) {
        t = steps <= 1 ? 0.5 : clamp(depthBandIdx / (steps - 1), 0, 1);
      } else {
        const repDepth =
          depthBandIdx <= 0
            ? 8
            : inverseDepthWarp((depthBandIdx + 0.5) / bandScale);
        t = depthToRampT(repDepth);
      }
      color = samplePapercutColorRamp(rampRgb, t);
      bandColorCache.set(clampedB, color);
    }
    return color;
  };

  const fallbackInnerColor: [number, number, number] = hasAutoMaxDepth
    ? getWaterBandColor(firstCutoutBand - 1)
    : samplePapercutColorRamp(
        rampRgb,
        clamp(1 / Math.max(2, steps - 1), 0.22, 0.34),
      );
  const getFallbackBandColor = (b: number): [number, number, number] =>
    b >= firstCutoutBand ? getWaterBandColor(firstCutoutBand) : fallbackInnerColor;

  const bleedNorm = clamp(edgeBleed / 100, 0, 1);
  const poolingNorm = clamp(pigmentPooling / 100, 0, 1);
  const grainNorm = clamp(paperGrain / 100, 0, 1);

  const spatialWarpPx =
    (brushStyle === "wet-on-wet"
      ? 2.8
      : brushStyle === "layered-wash"
        ? 2.1
        : brushStyle === "dry-brush"
          ? 2.4
          : 2.0) *
    (0.2 + bleedNorm * 1.1);

  const bandSoftness =
    brushStyle === "wet-on-wet"
      ? 0.28 + bleedNorm * 0.54
      : brushStyle === "layered-wash"
        ? 0.1 + bleedNorm * 0.28
        : brushStyle === "dry-brush"
          ? 0.16 + bleedNorm * 0.32
          : 0.16 + bleedNorm * 0.36;

  const sampleBilinearBandFloat = (fx: number, fy: number): number => {
    const cfx = clamp(fx, 1, PADDED_SIZE - 2.001);
    const cfy = clamp(fy, 1, PADDED_SIZE - 2.001);
    const x0 = Math.floor(cfx);
    const y0 = Math.floor(cfy);
    const tx = cfx - x0;
    const ty = cfy - y0;
    const r0 = y0 * PADDED_SIZE + x0;
    const r1 = r0 + PADDED_SIZE;
    const top = bandFloat[r0] + (bandFloat[r0 + 1] - bandFloat[r0]) * tx;
    const bot = bandFloat[r1] + (bandFloat[r1 + 1] - bandFloat[r1]) * tx;
    return top + (bot - top) * ty;
  };

  const outPixels = new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4);
  const texW = paperTexture?.width ?? 0;
  const texH = paperTexture?.height ?? 0;
  const texDelta = paperTexture?.delta ?? null;

  for (let py = 0; py < TILE_SIZE; py += 1) {
    const gy = py + PAD;
    const row = gy * PADDED_SIZE;
    const worldY = tileY * TILE_SIZE + py;

    for (let px = 0; px < TILE_SIZE; px += 1) {
      const gx = px + PAD;
      const idx = row + gx;
      const outIdx = (py * TILE_SIZE + px) * 4;
      const worldX = tileX * TILE_SIZE + px;

      const b = bandIdx[idx];
      if (b >= 0) {
        // Keep dry land completely transparent so Watercolor/theme land shines cleanly underneath
        outPixels[outIdx] = 0;
        outPixels[outIdx + 1] = 0;
        outPixels[outIdx + 2] = 0;
        outPixels[outIdx + 3] = 0;
        continue;
      }

      const isFallback = pixelKind[idx] === 2;
      const edgeCoverage =
        isFallback && vecWaterAlpha ? vecWaterAlpha[idx] / 255 : 1;
      const shoreDist = waterShoreDist[idx];

      // Subtle organic watercolor shoreline capillary edge (replaces crisp papercut shadow)
      const shoreRingWidth = 1.6 + bleedNorm * 3.4;
      const shoreRing =
        shoreDist < shoreRingWidth
          ? Math.sin(clamp(shoreDist / shoreRingWidth, 0, 1) * Math.PI)
          : 0;

      // Shallow solid-water buffer zone: transparent over base water except subtle shoreline wash
      if (hasMinDepth && b === -1) {
        const shoreAlpha = shoreRing * poolingNorm * 0.34 * edgeCoverage;
        if (shoreAlpha > 0.008) {
          const deepTint = getWaterBandColor(firstCutoutBand);
          outPixels[outIdx] = clamp(Math.round(deepTint[0] * 0.72), 0, 255);
          outPixels[outIdx + 1] = clamp(Math.round(deepTint[1] * 0.76), 0, 255);
          outPixels[outIdx + 2] = clamp(Math.round(deepTint[2] * 0.84), 0, 255);
          outPixels[outIdx + 3] = clamp(Math.round(shoreAlpha * 255), 0, 255);
        } else {
          outPixels[outIdx] = 0;
          outPixels[outIdx + 1] = 0;
          outPixels[outIdx + 2] = 0;
          outPixels[outIdx + 3] = 0;
        }
        continue;
      }

      // Organic domain-warped water wash coordinate (attenuated near shore so coastlines stay crisp)
      const shorePin = smoothstep(0.5, 4.0, shoreDist);
      const wxNoise = fbm3(worldX * 0.024, worldY * 0.024, 151) - 0.5;
      const wyNoise =
        fbm3(worldX * 0.024 - 31.1, worldY * 0.024 + 49.7, 193) - 0.5;
      const edgeWiggle =
        (fbm3(worldX * 0.072, worldY * 0.072, 241) - 0.5) *
        (0.08 + bleedNorm * 0.22) *
        shorePin;

      const sampledBf = sampleBilinearBandFloat(
        gx + wxNoise * spatialWarpPx * 2 * shorePin,
        gy + wyNoise * spatialWarpPx * 2 * shorePin,
      );
      const warpedBf = Math.min(-0.001, sampledBf + edgeWiggle);

      const gxSlope = (bandFloat[idx + 1] - bandFloat[idx - 1]) * 0.5;
      const gySlope =
        (bandFloat[idx + PADDED_SIZE] - bandFloat[idx - PADDED_SIZE]) * 0.5;
      const grad = Math.hypot(gxSlope, gySlope);

      const wb = Math.min(firstCutoutBand, Math.floor(warpedBf));
      const frac = clamp(warpedBf - Math.floor(warpedBf), 0, 1);

      const getColor = (band: number) =>
        isFallback ? getFallbackBandColor(band) : getWaterBandColor(band);

      const effectiveSoft = clamp(
        Math.max(bandSoftness, grad * 1.15),
        0.06,
        0.92,
      );

      const cCurr = getColor(wb);
      let r = cCurr[0];
      let g = cCurr[1];
      let bl = cCurr[2];

      let edgeProximity = shoreRing * 0.85;

      const hasDeeperBand = isFallback
        ? wb === -1 && allowFallbackCenter
        : !hasAutoMaxDepth || firstCutoutBand - wb < steps - 1;

      if (hasDeeperBand && frac < effectiveSoft) {
        const tBlend = smoothstep(0, effectiveSoft, frac);
        const cDeeper = getColor(wb - 1);
        r = cDeeper[0] + (r - cDeeper[0]) * tBlend;
        g = cDeeper[1] + (g - cDeeper[1]) * tBlend;
        bl = cDeeper[2] + (bl - cDeeper[2]) * tBlend;
        edgeProximity = Math.max(edgeProximity, Math.sin(tBlend * Math.PI));
      } else if (wb < firstCutoutBand && frac > 1 - effectiveSoft * 0.5) {
        const nearShallow = clamp(
          (frac - (1 - effectiveSoft * 0.5)) / (effectiveSoft * 0.5),
          0,
          1,
        );
        edgeProximity = Math.max(edgeProximity, nearShallow * 0.38);
      }

      let fiberDelta = 0;
      if (texDelta && grainNorm > 0.005) {
        const u = ((worldX % texW) + texW) % texW;
        const v = ((worldY % texH) + texH) % texH;
        fiberDelta = texDelta[v * texW + u];
      }

      const painted = applyWatercolorBrushOptics({
        worldX,
        worldY,
        baseR: r,
        baseG: g,
        baseB: bl,
        paperRgb,
        edgeProximity,
        slopeMag: grad,
        brushStyle,
        bleedNorm,
        poolingNorm,
        grainNorm,
        fiberDelta,
      });

      // Soft feathered alpha at outer edge of shallow buffer & along vector shorelines
      let alpha = 255;
      if (hasMinDepth && b === -2) {
        const distFromRim = 1 - clamp(bandFloat[idx] - b, 0, 1);
        const feather = Math.max(grad * 1.4, 0.14 + bleedNorm * 0.25);
        if (distFromRim < feather) {
          alpha = clamp(
            Math.round(smoothstep(0, feather, distFromRim) * 255),
            0,
            255,
          );
        }
      }
      if (edgeCoverage < 1) {
        alpha = clamp(Math.round(alpha * edgeCoverage), 0, 255);
      }

      outPixels[outIdx] = clamp(Math.round(painted.r), 0, 255);
      outPixels[outIdx + 1] = clamp(Math.round(painted.g), 0, 255);
      outPixels[outIdx + 2] = clamp(Math.round(painted.b), 0, 255);
      outPixels[outIdx + 3] = alpha;
    }
  }

  return new ImageData(outPixels, TILE_SIZE, TILE_SIZE);
}

/* ──────────────────────────────────────────────────────────────────────────
 * MapLibre Custom Tile Protocols & Surface Sampler (for Artistic Blending)
 * ────────────────────────────────────────────────────────────────────────── */

function parseProtocolTileUrl(rawUrl: string): {
  z: number;
  x: number;
  y: number;
  params: URLSearchParams;
} {
  const withoutScheme = rawUrl.replace(/^[a-z0-9-]+:\/\//i, "");
  const [pathPart, queryPart = ""] = withoutScheme.split("?");
  const [zStr, xStr, yStr] = pathPart.split("/");
  return {
    z: Number.parseInt(zStr ?? "0", 10),
    x: Number.parseInt(xStr ?? "0", 10),
    y: Number.parseInt(yStr ?? "0", 10),
    params: new URLSearchParams(queryPart),
  };
}

function ensureWatercolorProtocols(): void {
  if (watercolorProtocolsRegistered) return;
  watercolorProtocolsRegistered = true;

  maplibregl.addProtocol(
    WATERCOLOR_PROTOCOL_ID,
    async (request, abortController) => {
      const { z, x, y, params } = parseProtocolTileUrl(request.url);
      const steps = normalizePapercutSteps(params.get("steps"));
      const smoothing = normalizePapercutSmoothing(params.get("smooth"));
      const brushStyle = normalizeWatercolorBrushStyle(params.get("brush"));
      const edgeBleed = normalizeWatercolorEdgeBleed(params.get("bleed"));
      const pigmentPooling = normalizeWatercolorPigmentPooling(
        params.get("pool"),
      );
      const paperGrain = normalizeWatercolorPaperGrain(params.get("grain"));
      const exag = normalizeTerrainExaggeration(params.get("exag"));
      const rampParam =
        params.get("ramp") ?? "c7bfae,d8d1c2,e7e1d4,f4f0e6,fffdf8";
      const paperHex = params.get("paper") ?? "f5f1e8";

      const cacheKey = `wc-land|${z}/${x}/${y}|${steps}|${smoothing}|${brushStyle}|${edgeBleed}|${pigmentPooling}|${paperGrain}|${exag}|${paperHex}|${rampParam}`;
      const cached = lruGet(renderedWatercolorTileCache, cacheKey);
      if (cached) {
        return { data: cached.slice(0) };
      }

      const [paddedElev, paperTexture] = await Promise.all([
        buildPaddedNativeGrid(z, x, y, abortController),
        paperGrain > 0 ? loadPaperGrainTexture() : Promise.resolve(null),
      ]);

      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const rampRgb = rampParam
        .split(",")
        .filter(Boolean)
        .map((hex) => parsePapercutHexTriplet(`#${hex.replace(/^#/, "")}`));
      const paperRgb = resolvePaperBaseRgb(`#${paperHex.replace(/^#/, "")}`);

      const { imageData, surface } = renderLandWatercolorTileImageData(
        z,
        x,
        y,
        paddedElev,
        exag,
        steps,
        smoothing,
        brushStyle,
        edgeBleed,
        pigmentPooling,
        paperGrain,
        rampRgb,
        paperRgb,
        paperTexture,
      );

      lruSet(
        watercolorLandSurfaceCache,
        cacheKey,
        surface,
        LAND_SURFACE_CACHE_LIMIT,
      );

      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const encodedPng = await encodeImageDataToPngBuffer(imageData);
      lruSet(
        renderedWatercolorTileCache,
        cacheKey,
        encodedPng,
        RENDERED_TILE_CACHE_LIMIT,
      );

      return { data: encodedPng.slice(0) };
    },
  );

  maplibregl.addProtocol(
    WATERCOLOR_BATHY_PROTOCOL_ID,
    async (request, abortController) => {
      const { z, x, y, params } = parseProtocolTileUrl(request.url);
      const steps = normalizePapercutSteps(params.get("steps"));
      const smoothing = normalizePapercutSmoothing(params.get("smooth"));
      const brushStyle = normalizeWatercolorBrushStyle(params.get("brush"));
      const edgeBleed = normalizeWatercolorEdgeBleed(params.get("bleed"));
      const pigmentPooling = normalizeWatercolorPigmentPooling(
        params.get("pool"),
      );
      const paperGrain = normalizeWatercolorPaperGrain(params.get("grain"));
      const minDepthMeters = normalizePapercutBathyMinDepth(
        params.get("mindepth"),
      );
      const maxDepthMeters = normalizePapercutBathyMaxDepth(
        params.get("maxdepth"),
      );
      const rampParam =
        params.get("ramp") ?? "cbe3ee,88bcd6,4b8cb5,245782,102d4c";
      const paperHex = params.get("paper") ?? "f5f1e8";

      const cacheKey = `wc-bathy|${z}/${x}/${y}|${steps}|${smoothing}|${brushStyle}|${edgeBleed}|${pigmentPooling}|${paperGrain}|${minDepthMeters}|${maxDepthMeters}|${paperHex}|${rampParam}`;
      const cached = lruGet(renderedWatercolorTileCache, cacheKey);
      if (cached) {
        return { data: cached.slice(0) };
      }

      const [bathyGrid, vecWaterMask, paperTexture] = await Promise.all([
        buildPaddedBathymetrySourceGrid(z, x, y, abortController),
        buildPaddedVectorWaterMask(z, x, y, abortController),
        paperGrain > 0 ? loadPaperGrainTexture() : Promise.resolve(null),
      ]);

      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const rampRgb = rampParam
        .split(",")
        .filter(Boolean)
        .map((hex) => parsePapercutHexTriplet(`#${hex.replace(/^#/, "")}`));
      const paperRgb = resolvePaperBaseRgb(`#${paperHex.replace(/^#/, "")}`);

      const imageData = renderBathyWatercolorTileImageData(
        z,
        x,
        y,
        bathyGrid,
        vecWaterMask,
        steps,
        smoothing,
        brushStyle,
        edgeBleed,
        pigmentPooling,
        paperGrain,
        minDepthMeters,
        maxDepthMeters,
        rampRgb,
        paperRgb,
        paperTexture,
      );

      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const encodedPng = await encodeImageDataToPngBuffer(imageData);
      lruSet(
        renderedWatercolorTileCache,
        cacheKey,
        encodedPng,
        RENDERED_TILE_CACHE_LIMIT,
      );

      return { data: encodedPng.slice(0) };
    },
  );
}

export function getWatercolorTileUrl(options: {
  theme: ResolvedTheme;
  palette: PapercutPalette;
  steps: number;
  smoothing: number;
  brushStyle: WatercolorBrushStyle;
  edgeBleed: number;
  pigmentPooling: number;
  paperGrain: number;
  lowColor?: string;
  highColor?: string;
  exaggeration?: number;
}): string {
  ensureWatercolorProtocols();
  const safePalette = normalizePapercutPalette(options.palette);
  const safeSteps = normalizePapercutSteps(options.steps);
  const safeSmoothing = normalizePapercutSmoothing(options.smoothing);
  const safeBrush = normalizeWatercolorBrushStyle(options.brushStyle);
  const safeBleed = normalizeWatercolorEdgeBleed(options.edgeBleed);
  const safePool = normalizeWatercolorPigmentPooling(options.pigmentPooling);
  const safeGrain = normalizeWatercolorPaperGrain(options.paperGrain);
  const safeExag = normalizeTerrainExaggeration(options.exaggeration);
  const rampHexes = resolvePapercutRampColors(
    options.theme,
    safePalette,
    options.lowColor,
    options.highColor,
  ).map((hex) => hex.replace(/^#/, ""));
  const paperHex = (
    normalizeHexColor(options.theme.map.land) || "#f5f1e8"
  ).replace(/^#/, "");

  return `${WATERCOLOR_PROTOCOL_ID}://{z}/{x}/{y}?steps=${safeSteps}&smooth=${safeSmoothing}&brush=${safeBrush}&bleed=${safeBleed}&pool=${safePool}&grain=${safeGrain}&exag=${safeExag}&paper=${paperHex}&ramp=${rampHexes.join(",")}`;
}

export function getWatercolorBathyTileUrl(options: {
  theme: ResolvedTheme;
  palette: PapercutBathyPalette;
  steps: number;
  smoothing: number;
  brushStyle: WatercolorBrushStyle;
  edgeBleed: number;
  pigmentPooling: number;
  paperGrain: number;
  minDepthMeters?: number;
  maxDepthMeters?: number | null;
  shallowColor?: string;
  deepColor?: string;
}): string {
  ensureWatercolorProtocols();
  const safePalette = normalizePapercutBathyPalette(options.palette);
  const safeSteps = normalizePapercutSteps(options.steps);
  const safeSmoothing = normalizePapercutSmoothing(options.smoothing);
  const safeBrush = normalizeWatercolorBrushStyle(options.brushStyle);
  const safeBleed = normalizeWatercolorEdgeBleed(options.edgeBleed);
  const safePool = normalizeWatercolorPigmentPooling(options.pigmentPooling);
  const safeGrain = normalizeWatercolorPaperGrain(options.paperGrain);
  const safeMinDepth = normalizePapercutBathyMinDepth(options.minDepthMeters);
  const safeMaxDepth = normalizePapercutBathyMaxDepth(options.maxDepthMeters);
  const rampHexes = resolvePapercutBathyRampColors(
    options.theme,
    safePalette,
    options.shallowColor,
    options.deepColor,
    safeMinDepth > 0.05,
  ).map((hex) => hex.replace(/^#/, ""));
  const paperHex = (
    normalizeHexColor(options.theme.map.land) || "#f5f1e8"
  ).replace(/^#/, "");
  const bathyV = getPapercutBathySourceVersion();

  return `${WATERCOLOR_BATHY_PROTOCOL_ID}://{z}/{x}/{y}?steps=${safeSteps}&smooth=${safeSmoothing}&brush=${safeBrush}&bleed=${safeBleed}&pool=${safePool}&grain=${safeGrain}&mindepth=${safeMinDepth}&maxdepth=${safeMaxDepth}&v=${bathyV}&paper=${paperHex}&ramp=${rampHexes.join(",")}`;
}

/**
 * Returns the exact rendered Watercolor surface RGB & subtle edge pooling mask
 * for any tile coordinate (mapping overzoomed tiles z > WATERCOLOR_MAX_ZOOM
 * into their parent z14 tile) so Artistic line blend modes soak directly into
 * the painted watercolor terrain underneath.
 */
export async function getOrRenderWatercolorLandSurface(options: {
  z: number;
  x: number;
  y: number;
  steps: number;
  smoothing: number;
  brushStyle: WatercolorBrushStyle;
  edgeBleed: number;
  pigmentPooling: number;
  paperGrain: number;
  exaggeration: number;
  paperHex: string;
  rampParam: string;
  abortController: AbortController;
}): Promise<{
  surface: PapercutLandSurfaceSample;
  subScale: number;
  subOffsetX: number;
  subOffsetY: number;
} | null> {
  const srcZ = Math.min(options.z, WATERCOLOR_MAX_ZOOM);
  const shift = Math.max(0, options.z - srcZ);
  const srcX = options.x >> shift;
  const srcY = options.y >> shift;
  const subScale = 1 << shift;
  const subOffsetX = ((options.x - (srcX << shift)) * TILE_SIZE) / subScale;
  const subOffsetY = ((options.y - (srcY << shift)) * TILE_SIZE) / subScale;

  const steps = normalizePapercutSteps(options.steps);
  const smoothing = normalizePapercutSmoothing(options.smoothing);
  const brushStyle = normalizeWatercolorBrushStyle(options.brushStyle);
  const edgeBleed = normalizeWatercolorEdgeBleed(options.edgeBleed);
  const pigmentPooling = normalizeWatercolorPigmentPooling(
    options.pigmentPooling,
  );
  const paperGrain = normalizeWatercolorPaperGrain(options.paperGrain);
  const exag = normalizeTerrainExaggeration(options.exaggeration);
  const paperHex = (options.paperHex || "f5f1e8").replace(/^#/, "");
  const rampParam =
    options.rampParam || "c7bfae,d8d1c2,e7e1d4,f4f0e6,fffdf8";

  const cacheKey = `wc-land|${srcZ}/${srcX}/${srcY}|${steps}|${smoothing}|${brushStyle}|${edgeBleed}|${pigmentPooling}|${paperGrain}|${exag}|${paperHex}|${rampParam}`;
  const cached = lruGet(watercolorLandSurfaceCache, cacheKey);
  if (cached) {
    return { surface: cached, subScale, subOffsetX, subOffsetY };
  }

  let pending = inFlightWatercolorSurface.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      try {
        const localAbort = new AbortController();
        const [paddedElev, paperTexture] = await Promise.all([
          buildPaddedNativeGrid(srcZ, srcX, srcY, localAbort),
          paperGrain > 0 ? loadPaperGrainTexture() : Promise.resolve(null),
        ]);
        const rampRgb = rampParam
          .split(",")
          .filter(Boolean)
          .map((hex) => parsePapercutHexTriplet(`#${hex.replace(/^#/, "")}`));
        const paperRgb = resolvePaperBaseRgb(`#${paperHex}`);
        const { surface } = renderLandWatercolorTileImageData(
          srcZ,
          srcX,
          srcY,
          paddedElev,
          exag,
          steps,
          smoothing,
          brushStyle,
          edgeBleed,
          pigmentPooling,
          paperGrain,
          rampRgb,
          paperRgb,
          paperTexture,
        );
        lruSet(
          watercolorLandSurfaceCache,
          cacheKey,
          surface,
          LAND_SURFACE_CACHE_LIMIT,
        );
        return surface;
      } catch {
        return null;
      }
    })().finally(() => {
      inFlightWatercolorSurface.delete(cacheKey);
    });
    inFlightWatercolorSurface.set(cacheKey, pending);
  }

  const surface = await pending;
  if (!surface || options.abortController.signal.aborted) {
    return null;
  }
  return { surface, subScale, subOffsetX, subOffsetY };
}
