import maplibregl from "maplibre-gl";
import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import {
  applyTerrainElevationCurve,
  decodeBlobToImageData,
  encodeImageDataToPngBuffer,
  fetchRawTerrariumTileByUrl,
  normalizeTerrainExaggeration,
  resolveTerrariumTileUrl,
} from "@/features/map/infrastructure/terrainDem";
import {
  blendHex,
  normalizeHexColor,
  parseHex,
  rgbToHsl,
} from "@/shared/utils/color";

export const PAPERCUT_SOURCE_ID = "papercut-terrain-source";
export const PAPERCUT_LAYER_ID = "papercut-terrain";
export const PAPERCUT_BATHY_SOURCE_ID = "papercut-bathy-source";
export const PAPERCUT_BATHY_LAYER_ID = "papercut-bathy";
export const PAPERCUT_MAX_ZOOM = 14;

const PAPERCUT_PROTOCOL_ID = "tommap-papercut";
const PAPERCUT_BATHY_PROTOCOL_ID = "tommap-papercut-bathy";
const PAPERCUT_STYLE_JSON_URL = "/assets/aistudio/PaperCut_7626b967.json";

export type PapercutPalette =
  | "theme"
  | "paper"
  | "topo"
  | "canyon"
  | "coastal"
  | "custom";

export type PapercutBathyPalette =
  | "theme"
  | "ocean"
  | "reef"
  | "nautical"
  | "paper"
  | "custom";

export const PAPERCUT_PALETTE_OPTIONS: {
  value: PapercutPalette;
  label: string;
}[] = [
  { value: "theme", label: "Theme-matched" },
  { value: "paper", label: "Craft Paper" },
  { value: "topo", label: "Topographic" },
  { value: "canyon", label: "Desert & Canyon" },
  { value: "coastal", label: "Nordic Slate" },
  { value: "custom", label: "Custom colors" },
];

export const PAPERCUT_BATHY_PALETTE_OPTIONS: {
  value: PapercutBathyPalette;
  label: string;
}[] = [
  { value: "theme", label: "Theme-matched water" },
  { value: "ocean", label: "Ocean Depths" },
  { value: "reef", label: "Reef & Lagoon" },
  { value: "nautical", label: "Nautical Chart" },
  { value: "paper", label: "Craft Paper" },
  { value: "custom", label: "Custom colors" },
];

export const DEFAULT_PAPERCUT_PALETTE: PapercutPalette = "theme";
export const DEFAULT_PAPERCUT_STEPS = "5";
export const MIN_PAPERCUT_STEPS = 1;
export const MAX_PAPERCUT_STEPS = 10;
export const DEFAULT_PAPERCUT_SMOOTHING = "55";
export const DEFAULT_PAPERCUT_SHADOW_DEPTH = "65";
export const DEFAULT_PAPERCUT_PAPER_GRAIN = "75";
export const DEFAULT_PAPERCUT_LOW_COLOR = "";
export const DEFAULT_PAPERCUT_HIGH_COLOR = "";

export const DEFAULT_PAPERCUT_BATHY_PALETTE: PapercutBathyPalette = "theme";
export const DEFAULT_PAPERCUT_BATHY_AUTO_FIT = true;
export const DEFAULT_PAPERCUT_BATHY_STEPS = "5";
export const DEFAULT_PAPERCUT_BATHY_SMOOTHING = "55";
export const DEFAULT_PAPERCUT_BATHY_SHADOW_DEPTH = "65";
export const DEFAULT_PAPERCUT_BATHY_PAPER_GRAIN = "75";
export const DEFAULT_PAPERCUT_BATHY_MIN_DEPTH = "0";
export const MIN_PAPERCUT_BATHY_MIN_DEPTH_METERS = 0;
export const MAX_PAPERCUT_BATHY_MIN_DEPTH_METERS = 60;
export const MAX_PAPERCUT_BATHY_MIN_DEPTH_FEET = 200;
export const DEFAULT_PAPERCUT_BATHY_SHALLOW_COLOR = "";
export const DEFAULT_PAPERCUT_BATHY_DEEP_COLOR = "";

const PRESET_LAND_RAMPS: Record<
  Exclude<PapercutPalette, "theme" | "custom">,
  string[]
> = {
  paper: ["#c7bfae", "#d8d1c2", "#e7e1d4", "#f4f0e6", "#fffdf8"],
  topo: ["#54725c", "#7b9876", "#b9c096", "#ddd5be", "#f8f6f0"],
  canyon: ["#964c37", "#c1724b", "#dc9d68", "#eccca2", "#fbf2e3"],
  coastal: ["#445e72", "#678497", "#95acb9", "#c5d3dc", "#f2f6f8"],
};

/**
 * Bathymetry ramps ordered from Shallow (index 0, lighter) -> Deep (index 4, darker).
 */
const PRESET_BATHY_RAMPS: Record<
  Exclude<PapercutBathyPalette, "theme" | "custom">,
  string[]
> = {
  ocean: ["#cbe3ee", "#88bcd6", "#4b8cb5", "#245782", "#102d4c"],
  reef: ["#c8eee8", "#7bd1cb", "#38a3a8", "#1c6b82", "#0f3754"],
  nautical: ["#dde9e4", "#adc8c7", "#799fa6", "#4d7280", "#294657"],
  paper: ["#f7f3ea", "#e6dfd0", "#d3c9b7", "#beb29d", "#a69882"],
};

const TILE_SIZE = 256;
const PAD = 24;
const PADDED_SIZE = TILE_SIZE + PAD * 2;
const DECODED_DEM_CACHE_LIMIT = 180;
const VECTOR_WATER_CACHE_LIMIT = 240;
const RENDERED_TILE_CACHE_LIMIT = 220;
const FALLBACK_WATER_INNER_DIST_PX = 8.0;
const EMPTY_WATER_MASK = new Uint8Array(TILE_SIZE * TILE_SIZE);

interface PaperTextureData {
  width: number;
  height: number;
  /** Centered grain contrast derived from the authentic PaperCut PNG */
  delta: Float32Array;
}

export interface PapercutLandSurfaceSample {
  size: number;
  rgb: Uint8Array;
  shadowAlpha: Uint8Array;
  bevelAlpha: Uint8Array;
  cutEdge: Uint8Array;
}

const LAND_SURFACE_CACHE_LIMIT = 140;

const decodedDemCache = new Map<string, Float32Array>();
const inFlightDemDecode = new Map<string, Promise<Float32Array | null>>();
const decodedBathyDemCache = new Map<string, Float32Array>();
const inFlightBathyDemDecode = new Map<string, Promise<Float32Array | null>>();
const decodedVectorWaterCache = new Map<string, Uint8Array>();
const inFlightVectorWaterDecode = new Map<string, Promise<Uint8Array>>();
const renderedTileCache = new Map<string, ArrayBuffer>();
const landSurfaceSampleCache = new Map<string, PapercutLandSurfaceSample>();
const inFlightLandSurface = new Map<
  string,
  Promise<PapercutLandSurfaceSample | null>
>();
let openFreeMapTileTemplatePromise: Promise<string | null> | null = null;
let waterRasterCanvas: HTMLCanvasElement | null = null;
let waterRasterCtx: CanvasRenderingContext2D | null = null;
let paperTexturePromise: Promise<PaperTextureData | null> | null = null;
let papercutProtocolsRegistered = false;
let bathySourceVersion = 2;

export const PAPERCUT_TILE_SIZE = TILE_SIZE;
export const PAPERCUT_PAD = PAD;
export const PAPERCUT_PADDED_SIZE = PADDED_SIZE;
export type PapercutPaperTextureData = PaperTextureData;

const bathyVersionListeners = new Set<() => void>();

export function onPapercutBathySourceVersionBump(listener: () => void): void {
  bathyVersionListeners.add(listener);
}

export function getPapercutBathySourceVersion(): number {
  return bathySourceVersion;
}

export function bumpPapercutBathySourceVersion(): number {
  bathySourceVersion += 1;
  decodedBathyDemCache.clear();
  inFlightBathyDemDecode.clear();
  for (const key of Array.from(renderedTileCache.keys())) {
    if (key.startsWith("bathy|")) {
      renderedTileCache.delete(key);
    }
  }
  for (const listener of bathyVersionListeners) {
    listener();
  }
  return bathySourceVersion;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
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

export function normalizePapercutPalette(value: unknown): PapercutPalette {
  if (
    value === "theme" ||
    value === "paper" ||
    value === "topo" ||
    value === "canyon" ||
    value === "coastal" ||
    value === "custom"
  ) {
    return value;
  }
  return DEFAULT_PAPERCUT_PALETTE;
}

export function normalizePapercutBathyPalette(
  value: unknown,
): PapercutBathyPalette {
  if (
    value === "theme" ||
    value === "ocean" ||
    value === "reef" ||
    value === "nautical" ||
    value === "paper" ||
    value === "custom"
  ) {
    return value;
  }
  return DEFAULT_PAPERCUT_BATHY_PALETTE;
}

export function normalizePapercutSteps(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_PAPERCUT_STEPS);
  return Math.round(clamp(num, MIN_PAPERCUT_STEPS, MAX_PAPERCUT_STEPS));
}

export function normalizePapercutSmoothing(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_PAPERCUT_SMOOTHING);
  return Math.round(clamp(num, 0, 100) / 5) * 5;
}

export function normalizePapercutShadowDepth(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_PAPERCUT_SHADOW_DEPTH);
  return Math.round(clamp(num, 0, 100) / 5) * 5;
}

export function normalizePapercutPaperGrain(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_PAPERCUT_PAPER_GRAIN);
  return Math.round(clamp(num, 0, 100) / 5) * 5;
}

export function normalizePapercutBathyMinDepth(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_PAPERCUT_BATHY_MIN_DEPTH);
  // Allow up to 61m (~200ft) with 0.01m precision so integer feet round-trip cleanly.
  return Math.round(clamp(num, 0, 61) * 100) / 100;
}

export function normalizePapercutBathyMaxDepth(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(clamp(num, 0, 12000) * 10) / 10;
}

/**
 * Derives a cohesive 5-stop papercut cardstock ramp from the active theme so
 * both light matte posters and dark architectural themes layer naturally.
 */
export function deriveThemePapercutRamp(theme: ResolvedTheme): string[] {
  const land = normalizeHexColor(theme.map.land) || "#f2efe9";
  const text = normalizeHexColor(theme.ui.text) || "#1a1a1a";
  const landcover = normalizeHexColor(theme.map.landcover) || "";
  const landRgb = parseHex(land);
  const landHsl = landRgb ? rgbToHsl(landRgb) : { h: 0, s: 0, l: 0.9 };
  const isDarkTheme = landHsl.l < 0.45;

  if (isDarkTheme) {
    const textRgb = parseHex(text);
    const liftTarget =
      textRgb && rgbToHsl(textRgb).l > 0.55 ? text : "#dce6f2";
    return [
      blendHex(land, "#000000", 0.36),
      blendHex(land, "#000000", 0.14),
      land,
      blendHex(land, liftTarget, 0.22),
      blendHex(land, liftTarget, 0.44),
    ];
  }

  const textRgb = parseHex(text);
  const deepTarget =
    textRgb && rgbToHsl(textRgb).l < 0.38 ? text : "#3a3630";
  const lowMidBase =
    landcover && landcover !== land ? blendHex(land, landcover, 0.55) : land;
  return [
    blendHex(lowMidBase, deepTarget, 0.28),
    blendHex(lowMidBase, deepTarget, 0.13),
    land,
    blendHex(land, "#ffffff", 0.34),
    blendHex(land, "#ffffff", 0.66),
  ];
}

/**
 * Derives a cohesive 5-stop bathymetry ramp (Shallow -> Deep) anchored on the
 * active theme's water color, progressing from sunlit coastal shoals down to
 * deep shaded ocean trenches. When `hasShallowBuffer` is true (minDepth > 0),
 * shallow water already renders as the theme's solid water color, so the first
 * deep cutout steps smoothly darker right below it.
 */
export function deriveThemePapercutBathyRamp(
  theme: ResolvedTheme,
  hasShallowBuffer = false,
): string[] {
  const water = normalizeHexColor(theme.map.water) || "#6088ac";
  const waterRgb = parseHex(water);
  const waterHsl = waterRgb ? rgbToHsl(waterRgb) : { h: 0.58, s: 0.3, l: 0.5 };
  const isVeryDarkWater = waterHsl.l < 0.28;

  if (hasShallowBuffer) {
    if (isVeryDarkWater) {
      return [
        blendHex(water, "#000000", 0.18),
        blendHex(water, "#000000", 0.34),
        blendHex(water, "#000000", 0.5),
        blendHex(water, "#000000", 0.66),
        blendHex(water, "#000000", 0.8),
      ];
    }
    return [
      blendHex(water, "#081929", 0.14),
      blendHex(water, "#081929", 0.28),
      blendHex(water, "#081929", 0.44),
      blendHex(water, "#040d18", 0.6),
      blendHex(water, "#020810", 0.76),
    ];
  }

  if (isVeryDarkWater) {
    return [
      blendHex(water, "#a5c8df", 0.42),
      blendHex(water, "#7ba6c4", 0.22),
      water,
      blendHex(water, "#000000", 0.36),
      blendHex(water, "#000000", 0.68),
    ];
  }

  return [
    blendHex(water, "#ffffff", 0.44),
    blendHex(water, "#ffffff", 0.2),
    water,
    blendHex(water, "#081929", 0.36),
    blendHex(water, "#040d18", 0.68),
  ];
}

export function resolvePapercutRampColors(
  theme: ResolvedTheme,
  palette: PapercutPalette,
  lowColor?: string,
  highColor?: string,
): string[] {
  const safePalette = normalizePapercutPalette(palette);
  if (safePalette === "custom") {
    const fallback = deriveThemePapercutRamp(theme);
    const low = normalizeHexColor(lowColor ?? "") || fallback[0];
    const high =
      normalizeHexColor(highColor ?? "") || fallback[fallback.length - 1];
    return [
      low,
      blendHex(low, high, 0.25),
      blendHex(low, high, 0.5),
      blendHex(low, high, 0.75),
      high,
    ];
  }
  if (safePalette === "theme") {
    return deriveThemePapercutRamp(theme);
  }
  return PRESET_LAND_RAMPS[safePalette];
}

export function resolvePapercutBathyRampColors(
  theme: ResolvedTheme,
  palette: PapercutBathyPalette,
  shallowColor?: string,
  deepColor?: string,
  hasShallowBuffer = false,
): string[] {
  const safePalette = normalizePapercutBathyPalette(palette);
  if (safePalette === "custom") {
    const fallback = deriveThemePapercutBathyRamp(theme, hasShallowBuffer);
    const shallow = normalizeHexColor(shallowColor ?? "") || fallback[0];
    const deep =
      normalizeHexColor(deepColor ?? "") || fallback[fallback.length - 1];
    return [
      shallow,
      blendHex(shallow, deep, 0.25),
      blendHex(shallow, deep, 0.5),
      blendHex(shallow, deep, 0.75),
      deep,
    ];
  }
  if (safePalette === "theme") {
    return deriveThemePapercutBathyRamp(theme, hasShallowBuffer);
  }
  return PRESET_BATHY_RAMPS[safePalette];
}

export function parsePapercutHexTriplet(hex: string): [number, number, number] {
  return parseHexTriplet(hex);
}

function parseHexTriplet(hex: string): [number, number, number] {
  const clean = normalizeHexColor(hex) || "#e7e1d4";
  return [
    Number.parseInt(clean.slice(1, 3), 16),
    Number.parseInt(clean.slice(3, 5), 16),
    Number.parseInt(clean.slice(5, 7), 16),
  ];
}

export function samplePapercutColorRamp(
  rampRgb: [number, number, number][],
  tInput: number,
): [number, number, number] {
  return sampleColorRamp(rampRgb, tInput);
}

function sampleColorRamp(
  rampRgb: [number, number, number][],
  tInput: number,
): [number, number, number] {
  const t = clamp(tInput, 0, 1);
  if (rampRgb.length === 0) return [232, 226, 214];
  if (rampRgb.length === 1) return rampRgb[0];
  const scaled = t * (rampRgb.length - 1);
  const idx = Math.min(rampRgb.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = rampRgb[idx];
  const b = rampRgb[idx + 1];
  return [
    a[0] + (b[0] - a[0]) * frac,
    a[1] + (b[1] - a[1]) * frac,
    a[2] + (b[2] - a[2]) * frac,
  ];
}

/**
 * Lazily loads the authentic 512x512 seamless paper fiber PNG texture embedded
 * inside the user's attached PaperCut ArcGIS .stylx JSON asset.
 */
export async function loadPaperGrainTexture(): Promise<PaperTextureData | null> {
  if (paperTexturePromise) {
    return paperTexturePromise;
  }

  paperTexturePromise = (async () => {
    try {
      const response = await fetch(PAPERCUT_STYLE_JSON_URL);
      if (!response.ok) return null;
      const json = (await response.json()) as {
        items?: Array<{
          name?: string;
          content?: {
            symbolLayers?: Array<{
              type?: string;
              url?: string;
            }>;
          };
        }>;
      };
      const papercutItem =
        json.items?.find((item) => item.name === "PaperCut") ??
        json.items?.[0];
      const picLayer = papercutItem?.content?.symbolLayers?.find(
        (layer) =>
          layer.type === "CIMPictureFill" &&
          typeof layer.url === "string" &&
          layer.url.startsWith("data:image/"),
      );
      if (!picLayer?.url) return null;

      const dataRes = await fetch(picLayer.url);
      const blob = await dataRes.blob();
      const imageData = await decodeBlobToImageData(blob);
      const { width, height, data } = imageData;
      const count = width * height;
      const delta = new Float32Array(count);

      let sumLum = 0;
      for (let i = 0; i < count; i += 1) {
        sumLum += data[i * 4];
      }
      const meanLum = count > 0 ? sumLum / count : 213.2;

      for (let i = 0; i < count; i += 1) {
        const lum = data[i * 4];
        const alphaWeight = data[i * 4 + 3] / 92;
        delta[i] = ((lum - meanLum) / 255) * alphaWeight;
      }

      return { width, height, delta };
    } catch {
      return null;
    }
  })();

  return paperTexturePromise;
}

async function fetchDecodedDemElevations(
  z: number,
  x: number,
  y: number,
  abortController?: AbortController,
): Promise<Float32Array | null> {
  const maxCoord = 1 << z;
  if (y < 0 || y >= maxCoord) {
    return null;
  }
  const wrappedX = ((x % maxCoord) + maxCoord) % maxCoord;
  const cacheKey = `${z}/${wrappedX}/${y}`;
  const cached = lruGet(decodedDemCache, cacheKey);
  if (cached) {
    return cached;
  }

  let pending = inFlightDemDecode.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      try {
        const rawUrl = resolveTerrariumTileUrl()
          .replace("{z}", String(z))
          .replace("{x}", String(wrappedX))
          .replace("{y}", String(y));
        const fetched = await fetchRawTerrariumTileByUrl(
          rawUrl,
          abortController,
        );
        const imageData = await decodeBlobToImageData(fetched.data);
        const { width, height, data } = imageData;
        const elevations = new Float32Array(TILE_SIZE * TILE_SIZE);
        const scaleX = width / TILE_SIZE;
        const scaleY = height / TILE_SIZE;

        for (let py = 0; py < TILE_SIZE; py += 1) {
          const sy = Math.min(height - 1, Math.floor(py * scaleY));
          const rowOut = py * TILE_SIZE;
          const rowIn = sy * width;
          for (let px = 0; px < TILE_SIZE; px += 1) {
            const sx = Math.min(width - 1, Math.floor(px * scaleX));
            const idx = (rowIn + sx) * 4;
            elevations[rowOut + px] =
              data[idx] * 256 + data[idx + 1] + data[idx + 2] / 256 - 32768;
          }
        }
        lruSet(decodedDemCache, cacheKey, elevations, DECODED_DEM_CACHE_LIMIT);
        return elevations;
      } catch {
        return null;
      }
    })().finally(() => {
      inFlightDemDecode.delete(cacheKey);
    });
    inFlightDemDecode.set(cacheKey, pending);
  }

  return pending;
}

function resolveBathymetryTileUrl(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/elevation/bathymetry/{z}/{x}/{y}.png?v=${bathySourceVersion}`;
  }
  return resolveTerrariumTileUrl();
}

async function fetchDecodedBathyElevations(
  z: number,
  x: number,
  y: number,
  abortController?: AbortController,
): Promise<Float32Array | null> {
  const maxCoord = 1 << z;
  if (y < 0 || y >= maxCoord) {
    return null;
  }
  const wrappedX = ((x % maxCoord) + maxCoord) % maxCoord;
  const cacheKey = `${z}/${wrappedX}/${y}`;
  const cached = lruGet(decodedBathyDemCache, cacheKey);
  if (cached) {
    return cached;
  }

  let pending = inFlightBathyDemDecode.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      try {
        const rawUrl = resolveBathymetryTileUrl()
          .replace("{z}", String(z))
          .replace("{x}", String(wrappedX))
          .replace("{y}", String(y));
        const fetched = await fetchRawTerrariumTileByUrl(
          rawUrl,
          abortController,
        );
        const imageData = await decodeBlobToImageData(fetched.data);
        const { width, height, data } = imageData;
        const elevations = new Float32Array(TILE_SIZE * TILE_SIZE);
        const scaleX = width / TILE_SIZE;
        const scaleY = height / TILE_SIZE;

        for (let py = 0; py < TILE_SIZE; py += 1) {
          const sy = Math.min(height - 1, Math.floor(py * scaleY));
          const rowOut = py * TILE_SIZE;
          const rowIn = sy * width;
          for (let px = 0; px < TILE_SIZE; px += 1) {
            const sx = Math.min(width - 1, Math.floor(px * scaleX));
            const idx = (rowIn + sx) * 4;
            elevations[rowOut + px] =
              data[idx] * 256 + data[idx + 1] + data[idx + 2] / 256 - 32768;
          }
        }
        lruSet(
          decodedBathyDemCache,
          cacheKey,
          elevations,
          DECODED_DEM_CACHE_LIMIT,
        );
        return elevations;
      } catch {
        return null;
      }
    })().finally(() => {
      inFlightBathyDemDecode.delete(cacheKey);
    });
    inFlightBathyDemDecode.set(cacheKey, pending);
  }

  return pending;
}

function lonToTileCoord(lon: number, z: number): number {
  return ((lon + 180) / 360) * (1 << z);
}

function latToTileCoord(lat: number, z: number): number {
  const clampedLat = clamp(lat, -85.0511, 85.0511);
  const rad = (clampedLat * Math.PI) / 180;
  return (
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * (1 << z)
  );
}

/**
 * Samples water depths across the exact geographic bounding box currently
 * visible in the poster viewport and returns the 99th-percentile maximum water
 * depth in meters (or null if no water bathymetry is present in view).
 */
export async function sampleViewportBathymetryMaxDepth(
  bounds: {
    west: number;
    south: number;
    east: number;
    north: number;
  },
  abortController?: AbortController,
): Promise<number | null> {
  const spanLon = Math.max(1e-4, Math.abs(bounds.east - bounds.west));
  let sampleZ = clamp(Math.floor(Math.log2(360 / spanLon)) + 1, 4, 12);

  let fxMin = 0;
  let fxMax = 0;
  let fyMin = 0;
  let fyMax = 0;
  let xMin = 0;
  let xMax = 0;
  let yMin = 0;
  let yMax = 0;

  while (sampleZ >= 4) {
    const maxCoord = 1 << sampleZ;
    fxMin = clamp(lonToTileCoord(bounds.west, sampleZ), 0, maxCoord - 1e-6);
    fxMax = clamp(lonToTileCoord(bounds.east, sampleZ), 0, maxCoord - 1e-6);
    fyMin = clamp(latToTileCoord(bounds.north, sampleZ), 0, maxCoord - 1e-6);
    fyMax = clamp(latToTileCoord(bounds.south, sampleZ), 0, maxCoord - 1e-6);

    xMin = Math.floor(Math.min(fxMin, fxMax));
    xMax = Math.floor(Math.max(fxMin, fxMax));
    yMin = Math.floor(Math.min(fyMin, fyMax));
    yMax = Math.floor(Math.max(fyMin, fyMax));

    const tileCount = (xMax - xMin + 1) * (yMax - yMin + 1);
    if (tileCount <= 9 || sampleZ === 4) {
      break;
    }
    sampleZ -= 1;
  }

  const coords: Array<{ tx: number; ty: number }> = [];
  for (let ty = yMin; ty <= yMax; ty += 1) {
    for (let tx = xMin; tx <= xMax; tx += 1) {
      coords.push({ tx, ty });
    }
  }

  const tiles = await Promise.all(
    coords.map(({ tx, ty }) =>
      fetchDecodedBathyElevations(sampleZ, tx, ty, abortController),
    ),
  );

  if (abortController?.signal.aborted) {
    return null;
  }

  const loX = Math.min(fxMin, fxMax);
  const hiX = Math.max(fxMin, fxMax);
  const loY = Math.min(fyMin, fyMax);
  const hiY = Math.max(fyMin, fyMax);

  const waterDepths: number[] = [];
  const stride = 2;

  for (let i = 0; i < coords.length; i += 1) {
    const tile = tiles[i];
    if (!tile) continue;
    const { tx, ty } = coords[i]!;

    const pxStart = clamp(
      Math.floor((Math.max(tx, loX) - tx) * TILE_SIZE),
      0,
      TILE_SIZE - 1,
    );
    const pxEnd = clamp(
      Math.ceil((Math.min(tx + 1, hiX) - tx) * TILE_SIZE),
      pxStart + 1,
      TILE_SIZE,
    );
    const pyStart = clamp(
      Math.floor((Math.max(ty, loY) - ty) * TILE_SIZE),
      0,
      TILE_SIZE - 1,
    );
    const pyEnd = clamp(
      Math.ceil((Math.min(ty + 1, hiY) - ty) * TILE_SIZE),
      pyStart + 1,
      TILE_SIZE,
    );

    for (let py = pyStart; py < pyEnd; py += stride) {
      const row = py * TILE_SIZE;
      for (let px = pxStart; px < pxEnd; px += stride) {
        const elev = tile[row + px];
        if (elev < -0.1) {
          waterDepths.push(-elev);
        }
      }
    }
  }

  if (waterDepths.length === 0) {
    return null;
  }

  waterDepths.sort((a, b) => a - b);
  const p99Index = Math.min(
    waterDepths.length - 1,
    Math.floor(waterDepths.length * 0.99),
  );
  const rawMax = waterDepths[p99Index] ?? waterDepths[waterDepths.length - 1]!;
  if (rawMax <= 0.25) {
    return null;
  }

  // Gently quantize to avoid unnecessary re-renders on tiny pan adjustments.
  if (rawMax < 20) return Math.round(rawMax * 2) / 2;
  if (rawMax < 100) return Math.round(rawMax);
  if (rawMax < 500) return Math.round(rawMax / 5) * 5;
  return Math.round(rawMax / 20) * 20;
}

const NEIGHBOR_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1],
  [0, -1],
  [1, -1],
  [-1, 0],
  [0, 0],
  [1, 0],
  [-1, 1],
  [0, 1],
  [1, 1],
];

/**
 * Assembles a seamless (256 + 2*PAD)^2 elevation grid at native zoom `z` by
 * stitching the center tile with PAD-pixel strips from its 8 neighbors.
 */
export async function buildPaddedNativeGrid(
  z: number,
  x: number,
  y: number,
  abortController: AbortController,
): Promise<Float32Array> {
  const tiles = await Promise.all(
    NEIGHBOR_OFFSETS.map(([dx, dy]) =>
      fetchDecodedDemElevations(z, x + dx, y + dy, abortController),
    ),
  );

  if (abortController.signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const center = tiles[4];
  const grid = new Float32Array(PADDED_SIZE * PADDED_SIZE);
  if (!center) {
    return grid;
  }

  for (let gy = 0; gy < PADDED_SIZE; gy += 1) {
    const cy = gy - PAD;
    const ny = cy < 0 ? 0 : cy >= TILE_SIZE ? 2 : 1;
    const ty = cy < 0 ? TILE_SIZE + cy : cy >= TILE_SIZE ? cy - TILE_SIZE : cy;
    const rowOut = gy * PADDED_SIZE;

    for (let gx = 0; gx < PADDED_SIZE; gx += 1) {
      const cx = gx - PAD;
      const nx = cx < 0 ? 0 : cx >= TILE_SIZE ? 2 : 1;
      const tx =
        cx < 0 ? TILE_SIZE + cx : cx >= TILE_SIZE ? cx - TILE_SIZE : cx;
      const tile = tiles[ny * 3 + nx];
      grid[rowOut + gx] = tile
        ? tile[ty * TILE_SIZE + tx]
        : center[
            clamp(cy, 0, TILE_SIZE - 1) * TILE_SIZE +
              clamp(cx, 0, TILE_SIZE - 1)
          ];
    }
  }

  return grid;
}

/**
 * Assembles a seamless (256 + 2*PAD)^2 topobathymetry elevation grid at native
 * zoom `z` from NOAA NCEI's DEM_global_mosaic proxy (includes Great Lakes
 * lakebeds, high-res US coastal bathymetry, and global ocean bathymetry).
 */
export async function buildPaddedBathymetrySourceGrid(
  z: number,
  x: number,
  y: number,
  abortController: AbortController,
): Promise<Float32Array> {
  const tiles = await Promise.all(
    NEIGHBOR_OFFSETS.map(([dx, dy]) =>
      fetchDecodedBathyElevations(z, x + dx, y + dy, abortController),
    ),
  );

  if (abortController.signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  const center = tiles[4];
  const grid = new Float32Array(PADDED_SIZE * PADDED_SIZE);
  if (!center) {
    return grid;
  }

  for (let gy = 0; gy < PADDED_SIZE; gy += 1) {
    const cy = gy - PAD;
    const ny = cy < 0 ? 0 : cy >= TILE_SIZE ? 2 : 1;
    const ty = cy < 0 ? TILE_SIZE + cy : cy >= TILE_SIZE ? cy - TILE_SIZE : cy;
    const rowOut = gy * PADDED_SIZE;

    for (let gx = 0; gx < PADDED_SIZE; gx += 1) {
      const cx = gx - PAD;
      const nx = cx < 0 ? 0 : cx >= TILE_SIZE ? 2 : 1;
      const tx =
        cx < 0 ? TILE_SIZE + cx : cx >= TILE_SIZE ? cx - TILE_SIZE : cx;
      const tile = tiles[ny * 3 + nx];
      grid[rowOut + gx] = tile
        ? tile[ty * TILE_SIZE + tx]
        : center[
            clamp(cy, 0, TILE_SIZE - 1) * TILE_SIZE +
              clamp(cx, 0, TILE_SIZE - 1)
          ];
    }
  }

  return grid;
}

function getWaterRasterContext(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") {
    return null;
  }
  if (!waterRasterCanvas) {
    waterRasterCanvas = document.createElement("canvas");
    waterRasterCanvas.width = TILE_SIZE;
    waterRasterCanvas.height = TILE_SIZE;
    waterRasterCtx = waterRasterCanvas.getContext("2d", {
      willReadFrequently: true,
    });
  }
  return waterRasterCtx;
}

async function resolveOpenFreeMapTileTemplate(): Promise<string | null> {
  if (openFreeMapTileTemplatePromise) {
    return openFreeMapTileTemplatePromise;
  }
  const planetUrl =
    typeof window !== "undefined" && window.location?.origin
      ? `${window.location.origin}/api/openfreemap/planet`
      : "/api/openfreemap/planet";

  openFreeMapTileTemplatePromise = (async () => {
    try {
      const res = await fetch(planetUrl);
      if (!res.ok) {
        openFreeMapTileTemplatePromise = null;
        return null;
      }
      const data = (await res.json()) as { tiles?: unknown };
      if (Array.isArray(data.tiles) && typeof data.tiles[0] === "string") {
        return data.tiles[0];
      }
      openFreeMapTileTemplatePromise = null;
      return null;
    } catch {
      openFreeMapTileTemplatePromise = null;
      return null;
    }
  })();

  return openFreeMapTileTemplatePromise;
}

async function fetchVectorWaterMask(
  z: number,
  x: number,
  y: number,
): Promise<Uint8Array> {
  const maxCoord = 1 << z;
  if (z < 0 || z > PAPERCUT_MAX_ZOOM || y < 0 || y >= maxCoord) {
    return EMPTY_WATER_MASK;
  }
  const wrappedX = ((x % maxCoord) + maxCoord) % maxCoord;
  const cacheKey = `${z}/${wrappedX}/${y}`;
  const cached = lruGet(decodedVectorWaterCache, cacheKey);
  if (cached) {
    return cached;
  }

  let pending = inFlightVectorWaterDecode.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      try {
        const template = await resolveOpenFreeMapTileTemplate();
        if (!template) {
          return EMPTY_WATER_MASK;
        }
        const url = template
          .replace("{z}", String(z))
          .replace("{x}", String(wrappedX))
          .replace("{y}", String(y));
        const res = await fetch(url);
        if (res.status === 204 || res.status === 404) {
          lruSet(
            decodedVectorWaterCache,
            cacheKey,
            EMPTY_WATER_MASK,
            VECTOR_WATER_CACHE_LIMIT,
          );
          return EMPTY_WATER_MASK;
        }
        if (!res.ok) {
          return EMPTY_WATER_MASK;
        }
        const buffer = await res.arrayBuffer();
        if (buffer.byteLength === 0) {
          lruSet(
            decodedVectorWaterCache,
            cacheKey,
            EMPTY_WATER_MASK,
            VECTOR_WATER_CACHE_LIMIT,
          );
          return EMPTY_WATER_MASK;
        }

        const vectorTile = new VectorTile(
          new PbfReader(new Uint8Array(buffer)),
        );
        const waterLayer = vectorTile.layers.water;
        if (!waterLayer || waterLayer.length === 0) {
          lruSet(
            decodedVectorWaterCache,
            cacheKey,
            EMPTY_WATER_MASK,
            VECTOR_WATER_CACHE_LIMIT,
          );
          return EMPTY_WATER_MASK;
        }

        const ctx = getWaterRasterContext();
        if (!ctx) {
          return EMPTY_WATER_MASK;
        }

        ctx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
        ctx.fillStyle = "#ffffff";

        for (let i = 0; i < waterLayer.length; i += 1) {
          const feature = waterLayer.feature(i);
          if (feature.type !== 3) continue;
          const extent = feature.extent || waterLayer.extent || 4096;
          const scale = TILE_SIZE / extent;
          const rings = feature.loadGeometry();
          if (!rings || rings.length === 0) continue;

          ctx.beginPath();
          for (let r = 0; r < rings.length; r += 1) {
            const ring = rings[r];
            if (!ring || ring.length < 3) continue;
            ctx.moveTo(ring[0].x * scale, ring[0].y * scale);
            for (let p = 1; p < ring.length; p += 1) {
              ctx.lineTo(ring[p].x * scale, ring[p].y * scale);
            }
            ctx.closePath();
          }
          ctx.fill("nonzero");
        }

        const imgData = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
        const mask = new Uint8Array(TILE_SIZE * TILE_SIZE);
        let hasWater = false;
        for (let p = 0; p < mask.length; p += 1) {
          const a = imgData[p * 4 + 3];
          mask[p] = a;
          if (a > 0) hasWater = true;
        }

        const result = hasWater ? mask : EMPTY_WATER_MASK;
        lruSet(
          decodedVectorWaterCache,
          cacheKey,
          result,
          VECTOR_WATER_CACHE_LIMIT,
        );
        return result;
      } catch {
        return EMPTY_WATER_MASK;
      }
    })().finally(() => {
      inFlightVectorWaterDecode.delete(cacheKey);
    });
    inFlightVectorWaterDecode.set(cacheKey, pending);
  }

  return pending;
}

/**
 * Assembles a seamless (256 + 2*PAD)^2 anti-aliased water coverage mask from
 * OpenFreeMap vector tiles so lakes, ponds, rivers, and tidal flats without
 * NOAA bathymetry still receive crisp papercut cutouts and deeper centers.
 */
export async function buildPaddedVectorWaterMask(
  z: number,
  x: number,
  y: number,
  abortController: AbortController,
): Promise<Uint8Array | null> {
  const tiles = await Promise.all(
    NEIGHBOR_OFFSETS.map(([dx, dy]) => fetchVectorWaterMask(z, x + dx, y + dy)),
  );

  if (abortController.signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }

  let anyWater = false;
  for (let i = 0; i < tiles.length; i += 1) {
    if (tiles[i] !== EMPTY_WATER_MASK) {
      anyWater = true;
      break;
    }
  }
  if (!anyWater) {
    return null;
  }

  const grid = new Uint8Array(PADDED_SIZE * PADDED_SIZE);
  for (let gy = 0; gy < PADDED_SIZE; gy += 1) {
    const cy = gy - PAD;
    const ny = cy < 0 ? 0 : cy >= TILE_SIZE ? 2 : 1;
    const ty = cy < 0 ? TILE_SIZE + cy : cy >= TILE_SIZE ? cy - TILE_SIZE : cy;
    const rowOut = gy * PADDED_SIZE;

    for (let gx = 0; gx < PADDED_SIZE; gx += 1) {
      const cx = gx - PAD;
      const nx = cx < 0 ? 0 : cx >= TILE_SIZE ? 2 : 1;
      const tx =
        cx < 0 ? TILE_SIZE + cx : cx >= TILE_SIZE ? cx - TILE_SIZE : cx;
      const tile = tiles[ny * 3 + nx];
      grid[rowOut + gx] = tile ? tile[ty * TILE_SIZE + tx] : 0;
    }
  }

  return grid;
}

const EDT_INF = 1e9;

function edt1d(
  f: Float32Array,
  n: number,
  out: Float32Array,
  v: Int32Array,
  z: Float32Array,
): void {
  let k = -1;
  for (let q = 0; q < n; q += 1) {
    const fq = f[q];
    if (fq >= EDT_INF) continue;
    if (k < 0) {
      k = 0;
      v[0] = q;
      z[0] = -1e20;
      z[1] = 1e20;
      continue;
    }
    let s = (fq + q * q - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k]));
    while (s <= z[k]) {
      k -= 1;
      if (k < 0) break;
      s = (fq + q * q - (f[v[k]] + v[k] * v[k])) / (2 * (q - v[k]));
    }
    k += 1;
    v[k] = q;
    z[k] = k === 0 ? -1e20 : s;
    z[k + 1] = 1e20;
  }

  if (k < 0) {
    out.fill(EDT_INF);
    return;
  }

  let idx = 0;
  for (let q = 0; q < n; q += 1) {
    while (z[idx + 1] < q) {
      idx += 1;
    }
    const dx = q - v[idx];
    out[q] = dx * dx + f[v[idx]];
  }
}

/**
 * Exact O(N) 2-pass Felzenszwalb-Huttenlocher Euclidean Distance Transform
 * computing each water pixel's distance in pixels from the nearest dry shore.
 */
export function computeShoreDistanceGrid(
  vecWaterAlpha: Uint8Array,
  size: number,
): Float32Array {
  const total = size * size;
  const colDistSq = new Float32Array(total);
  const distOut = new Float32Array(total);
  const sliceIn = new Float32Array(size);
  const sliceOut = new Float32Array(size);
  const v = new Int32Array(size);
  const z = new Float32Array(size + 1);

  for (let x = 0; x < size; x += 1) {
    for (let y = 0; y < size; y += 1) {
      sliceIn[y] = vecWaterAlpha[y * size + x] >= 128 ? EDT_INF : 0;
    }
    edt1d(sliceIn, size, sliceOut, v, z);
    for (let y = 0; y < size; y += 1) {
      colDistSq[y * size + x] = sliceOut[y];
    }
  }

  for (let y = 0; y < size; y += 1) {
    const row = y * size;
    for (let x = 0; x < size; x += 1) {
      sliceIn[x] = colDistSq[row + x];
    }
    edt1d(sliceIn, size, sliceOut, v, z);
    for (let x = 0; x < size; x += 1) {
      const dSq = sliceOut[x];
      distOut[row + x] = dSq >= EDT_INF ? size : Math.sqrt(dSq);
    }
  }

  return distOut;
}

/**
 * 2-pass separable box blur approximating ArcGIS Focal Statistics smoothing.
 */
export function smoothScalarGrid(
  src: Float32Array,
  size: number,
  radius: number,
): Float32Array {
  const out = new Float32Array(src);
  if (radius <= 0) return out;

  const temp = new Float32Array(src.length);
  const invWindow = 1 / (radius * 2 + 1);

  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = 0; y < size; y += 1) {
      const row = y * size;
      let sum = 0;
      for (let dx = -radius; dx <= radius; dx += 1) {
        sum += out[row + clamp(dx, 0, size - 1)];
      }
      for (let x = 0; x < size; x += 1) {
        temp[row + x] = sum * invWindow;
        const rx = clamp(x - radius, 0, size - 1);
        const ax = clamp(x + radius + 1, 0, size - 1);
        sum += out[row + ax] - out[row + rx];
      }
    }

    for (let x = 0; x < size; x += 1) {
      let sum = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        sum += temp[clamp(dy, 0, size - 1) * size + x];
      }
      for (let y = 0; y < size; y += 1) {
        out[y * size + x] = sum * invWindow;
        const ry = clamp(y - radius, 0, size - 1);
        const ay = clamp(y + radius + 1, 0, size - 1);
        sum += temp[ay * size + x] - temp[ry * size + x];
      }
    }
  }

  return out;
}

/**
 * Progressive hypsometric elevation warp for land: tighter paper layers near
 * lowlands/hills (~25-35m) and wider strata on tall alpine peaks (~80-130m).
 */
const LAND_HYP_SHIFT = 150;
const SQRT_LAND_HYP_SHIFT = Math.sqrt(LAND_HYP_SHIFT);
const LAND_LOG_RAMP_DENOM = Math.log1p(5500 / 90);

export function forwardLandWarp(elevMeters: number): number {
  const clamped = elevMeters > 0 ? elevMeters : 0;
  return Math.sqrt(clamped + LAND_HYP_SHIFT) - SQRT_LAND_HYP_SHIFT;
}

export function inverseLandWarp(warped: number): number {
  const v = Math.max(0, warped) + SQRT_LAND_HYP_SHIFT;
  return Math.max(0, v * v - LAND_HYP_SHIFT);
}

/**
 * Progressive bathymetry depth warp for water: finer strata along coastal
 * shelves & bays (~18-30m) and bold sculpted strata in deep ocean canyons & trenches.
 */
const BATHY_HYP_SHIFT = 80;
const SQRT_BATHY_HYP_SHIFT = Math.sqrt(BATHY_HYP_SHIFT);
const BATHY_LOG_RAMP_DENOM = Math.log1p(5500 / 65);

export function forwardDepthWarp(depthMeters: number): number {
  const clamped = depthMeters > 0 ? depthMeters : 0;
  return Math.sqrt(clamped + BATHY_HYP_SHIFT) - SQRT_BATHY_HYP_SHIFT;
}

export function inverseDepthWarp(warped: number): number {
  const v = Math.max(0, warped) + SQRT_BATHY_HYP_SHIFT;
  return Math.max(0, v * v - BATHY_HYP_SHIFT);
}

export function resolveBandScale(z: number, steps: number): number {
  const stepMult = 0.45 + ((steps - 1) / 9) * 1.35;
  const zoomBase =
    z <= 5
      ? 0.14
      : z === 6
        ? 0.18
        : z === 7
          ? 0.24
          : z === 8
            ? 0.32
            : z === 9
              ? 0.44
              : z === 10
                ? 0.58
                : z === 11
                  ? 0.74
                  : z === 12
                    ? 0.92
                    : z === 13
                      ? 1.12
                      : 1.28;
  return zoomBase * stepMult;
}

export function resolveBathyBandScale(z: number, steps: number): number {
  const stepMult = 0.45 + ((steps - 1) / 9) * 1.35;
  const zoomBase =
    z <= 5
      ? 0.15
      : z === 6
        ? 0.2
        : z === 7
          ? 0.26
          : z === 8
            ? 0.34
            : z === 9
              ? 0.45
              : z === 10
                ? 0.58
                : z === 11
                  ? 0.68
                  : z === 12
                    ? 0.78
                    : z === 13
                      ? 0.88
                      : 0.96;
  return zoomBase * stepMult;
}

export function elevationToRampT(elevMeters: number): number {
  if (elevMeters <= 0) return 0;
  return clamp(Math.log1p(elevMeters / 90) / LAND_LOG_RAMP_DENOM, 0, 1);
}

export function depthToRampT(depthMeters: number): number {
  if (depthMeters <= 0) return 0;
  return clamp(Math.log1p(depthMeters / 65) / BATHY_LOG_RAMP_DENOM, 0, 1);
}

/**
 * Soft penumbra shadow taps modeled after the 9 stacked offset drop-shadow
 * layers in PaperCut_7626b967.json (offsets moving down-right from 1.25px to
 * 6.5px with progressively wider lateral spread and decaying opacity).
 */
const SOFT_SHADOW_TAPS: ReadonlyArray<
  readonly [dx: number, dy: number, w: number]
> = [
  [1.4, 1.4, 0.13],
  [2.1, 1.1, 0.08],
  [1.1, 2.1, 0.08],
  [2.2, 2.2, 0.11],
  [3.0, 1.6, 0.07],
  [1.6, 3.0, 0.07],
  [3.2, 3.2, 0.09],
  [4.2, 2.3, 0.055],
  [2.3, 4.2, 0.055],
  [4.3, 4.3, 0.065],
  [5.4, 3.2, 0.04],
  [3.2, 5.4, 0.04],
  [5.6, 5.6, 0.045],
  [6.8, 4.4, 0.025],
  [4.4, 6.8, 0.025],
  [7.0, 7.0, 0.02],
];

/**
 * Contact shadow taps modeled after layers 1-3 of PaperCut_7626b967.json
 * (tight dark cardstock lip along the down-right cut edge).
 */
const CONTACT_SHADOW_TAPS: ReadonlyArray<
  readonly [dx: number, dy: number, w: number]
> = [
  [0.45, 0.45, 0.34],
  [0.9, 0.9, 0.3],
  [1.35, 1.35, 0.22],
  [1.0, 0.4, 0.07],
  [0.4, 1.0, 0.07],
];

/**
 * Same-band separable blur: smooths the wide penumbra shadow across each flat
 * paper sheet while strictly respecting cut boundaries so shadow NEVER bleeds
 * upward onto a higher sheet of cardstock.
 */
function blurSameBandScalar(
  src: Float32Array,
  bandIdx: Int16Array,
  size: number,
  radius: number,
): Float32Array {
  if (radius <= 0) return src;
  const temp = new Float32Array(src.length);
  const out = new Float32Array(src.length);

  for (let y = PAD - 2; y < size - PAD + 2; y += 1) {
    const row = y * size;
    for (let x = PAD - 2; x < size - PAD + 2; x += 1) {
      const idx = row + x;
      const b = bandIdx[idx];
      let sum = 0;
      let count = 0;
      for (let dx = -radius; dx <= radius; dx += 1) {
        const nIdx = row + x + dx;
        if (bandIdx[nIdx] === b) {
          sum += src[nIdx];
          count += 1;
        }
      }
      temp[idx] = count > 0 ? sum / count : src[idx];
    }
  }

  for (let y = PAD; y < size - PAD; y += 1) {
    const row = y * size;
    for (let x = PAD; x < size - PAD; x += 1) {
      const idx = row + x;
      const b = bandIdx[idx];
      let sum = 0;
      let count = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        const nIdx = (y + dy) * size + x;
        if (bandIdx[nIdx] === b) {
          sum += temp[nIdx];
          count += 1;
        }
      }
      out[idx] = count > 0 ? sum / count : temp[idx];
    }
  }

  return out;
}

function computeSoftShadowField(
  bandIdx: Int16Array,
  shadowNorm: number,
  coastBoost = 1,
): Float32Array {
  const totalPixels = PADDED_SIZE * PADDED_SIZE;
  const rawSoftShadow = new Float32Array(totalPixels);
  if (shadowNorm <= 0.005) {
    return rawSoftShadow;
  }

  const softReach = 0.55 + 0.8 * shadowNorm;
  const margin = PAD - 3;

  for (let gy = margin; gy < PADDED_SIZE - margin; gy += 1) {
    const row = gy * PADDED_SIZE;
    for (let gx = margin; gx < PADDED_SIZE - margin; gx += 1) {
      const idx = row + gx;
      const b = bandIdx[idx];
      let acc = 0;

      for (let k = 0; k < SOFT_SHADOW_TAPS.length; k += 1) {
        const tap = SOFT_SHADOW_TAPS[k];
        const sx = Math.round(gx - tap[0] * softReach);
        const sy = Math.round(gy - tap[1] * softReach);
        const qb = bandIdx[sy * PADDED_SIZE + sx];
        if (qb > b) {
          const diff = qb - b;
          let stackBoost = diff === 1 ? 1 : diff === 2 ? 1.32 : 1.55;
          if (coastBoost > 1 && qb === 0) {
            stackBoost = Math.max(
              stackBoost,
              diff === 1 ? coastBoost : coastBoost * 1.16,
            );
          }
          acc += tap[2] * stackBoost;
        }
      }
      rawSoftShadow[idx] = Math.min(1, acc);
    }
  }

  return blurSameBandScalar(rawSoftShadow, bandIdx, PADDED_SIZE, 2);
}

function renderLandPapercutTileImageData(
  z: number,
  tileX: number,
  tileY: number,
  rawPaddedElev: Float32Array,
  exaggeration: number,
  steps: number,
  smoothing: number,
  shadowDepth: number,
  paperGrain: number,
  rampRgb: [number, number, number][],
  paperTexture: PaperTextureData | null,
): { imageData: ImageData; surface: PapercutLandSurfaceSample } {
  const totalPixels = PADDED_SIZE * PADDED_SIZE;
  const clampedLand = new Float32Array(totalPixels);
  const applyCurve = exaggeration > 1.001;

  // Clamp ocean bathymetry to 0m before smoothing so deep offshore trenches
  // never drag coastal lowlands below sea level.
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
  const bandIdx = new Int16Array(totalPixels);

  for (let i = 0; i < totalPixels; i += 1) {
    const e = smoothed[i];
    if (e <= 0.5) {
      bandFloat[i] = 0;
      bandIdx[i] = 0;
    } else {
      const bf = forwardLandWarp(e) * bandScale;
      bandFloat[i] = bf;
      bandIdx[i] = Math.floor(bf);
    }
  }

  const bandColorCache = new Map<number, [number, number, number]>();
  const getBandColor = (b: number): [number, number, number] => {
    let color = bandColorCache.get(b);
    if (!color) {
      const repElev = b <= 0 ? 0 : inverseLandWarp((b + 0.5) / bandScale);
      const t = elevationToRampT(repElev);
      color = sampleColorRamp(rampRgb, t);
      bandColorCache.set(b, color);
    }
    return color;
  };

  const shadowNorm = clamp(shadowDepth / 100, 0, 1);
  const contactReach = 0.65 + 0.65 * shadowNorm;
  const grainNorm = clamp(paperGrain / 100, 0, 1);
  const softShadow = computeSoftShadowField(bandIdx, shadowNorm);

  const outPixels = new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4);
  const surfaceRgb = new Uint8Array(TILE_SIZE * TILE_SIZE * 3);
  const surfaceShadow = new Uint8Array(TILE_SIZE * TILE_SIZE);
  const surfaceBevel = new Uint8Array(TILE_SIZE * TILE_SIZE);
  const surfaceCutEdge = new Uint8Array(TILE_SIZE * TILE_SIZE);
  const texW = paperTexture?.width ?? 0;
  const texH = paperTexture?.height ?? 0;
  const texDelta = paperTexture?.delta ?? null;

  const sampleBilinearBandFloat = (fx: number, fy: number): number => {
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const r0 = y0 * PADDED_SIZE + x0;
    const r1 = r0 + PADDED_SIZE;
    const top = bandFloat[r0] + (bandFloat[r0 + 1] - bandFloat[r0]) * tx;
    const bot = bandFloat[r1] + (bandFloat[r1 + 1] - bandFloat[r1]) * tx;
    return top + (bot - top) * ty;
  };

  for (let py = 0; py < TILE_SIZE; py += 1) {
    const gy = py + PAD;
    const row = gy * PADDED_SIZE;
    const worldY = tileY * TILE_SIZE + py;

    for (let px = 0; px < TILE_SIZE; px += 1) {
      const gx = px + PAD;
      const idx = row + gx;
      const worldX = tileX * TILE_SIZE + px;

      const b = bandIdx[idx];
      const bf = bandFloat[idx];
      const frac = bf - b;

      const gxSlope = (bandFloat[idx + 1] - bandFloat[idx - 1]) * 0.5;
      const gySlope =
        (bandFloat[idx + PADDED_SIZE] - bandFloat[idx - PADDED_SIZE]) * 0.5;
      const grad = Math.hypot(gxSlope, gySlope);

      const baseColor = getBandColor(b);
      let r = baseColor[0];
      let g = baseColor[1];
      let bl = baseColor[2];

      let cutEdgeFactor = 0;
      if (b > 0 && grad > 1e-4 && frac < grad * 0.85) {
        const coverage = clamp(frac / (grad * 0.85), 0, 1);
        cutEdgeFactor = 1 - coverage;
        const lowerColor = getBandColor(b - 1);
        const lowerDarken = 1 - 0.34 * shadowNorm;
        r = lowerColor[0] * lowerDarken * (1 - coverage) + r * coverage;
        g = lowerColor[1] * lowerDarken * (1 - coverage) + g * coverage;
        bl = lowerColor[2] * lowerDarken * (1 - coverage) + bl * coverage;
      }

      let fiberDelta = 0;
      if (texDelta && grainNorm > 0.005) {
        const u = (((worldX + b * 73) % texW) + texW) % texW;
        const v = (((worldY + b * 137) % texH) + texH) % texH;
        fiberDelta = texDelta[v * texW + u];
        const mul = 1 + fiberDelta * grainNorm * 1.15;
        const lift = fiberDelta * grainNorm * 40;
        r = r * mul + lift;
        g = g * mul + lift;
        bl = bl * mul + lift;
      }

      let totalShadowAlpha = 0;
      let bevelAlpha = 0;
      if (shadowNorm > 0.005) {
        let contact = 0;
        const threshold = b + 1;
        const aaWidth = Math.max(grad * 0.9, 0.04);
        for (let k = 0; k < CONTACT_SHADOW_TAPS.length; k += 1) {
          const tap = CONTACT_SHADOW_TAPS[k];
          const qbf = sampleBilinearBandFloat(
            gx - tap[0] * contactReach,
            gy - tap[1] * contactReach,
          );
          if (qbf > threshold - aaWidth) {
            const cov = clamp((qbf - (threshold - aaWidth)) / aaWidth, 0, 1);
            const extraSteps = Math.max(0, Math.floor(qbf) - threshold);
            const stackBoost =
              extraSteps === 0 ? 1 : extraSteps === 1 ? 1.25 : 1.4;
            contact += tap[2] * cov * stackBoost;
          }
        }
        contact = Math.min(1, contact);

        const penumbra = softShadow[idx];
        const contactAlpha = contact * 0.42 * shadowNorm;
        const penumbraAlpha = penumbra * 0.34 * shadowNorm;
        totalShadowAlpha = clamp(
          1 - (1 - contactAlpha) * (1 - penumbraAlpha),
          0,
          0.74,
        );

        const shade = 1 - totalShadowAlpha;
        r *= shade;
        g *= shade;
        bl *= shade;

        if (b > 0) {
          const nwLower =
            bandIdx[idx - PADDED_SIZE - 1] < b ||
            bandIdx[idx - 1] < b ||
            bandIdx[idx - PADDED_SIZE] < b;
          if (nwLower) {
            const nwAlign =
              grad > 1e-4
                ? clamp((gxSlope + gySlope) / (grad * 1.4142), 0.15, 1)
                : 0.65;
            const organicMod = clamp(0.82 + fiberDelta * 1.4, 0.45, 1.15);
            bevelAlpha = clamp(
              0.38 * (0.35 + 0.65 * shadowNorm) * nwAlign * organicMod,
              0,
              0.52,
            );
            r = r + (255 - r) * bevelAlpha;
            g = g + (255 - g) * bevelAlpha;
            bl = bl + (255 - bl) * bevelAlpha;
          }
        }
      }

      const pixelIdx = py * TILE_SIZE + px;
      const outIdx = pixelIdx * 4;
      const rgbIdx = pixelIdx * 3;
      const rr = clamp(Math.round(r), 0, 255);
      const gg = clamp(Math.round(g), 0, 255);
      const bb = clamp(Math.round(bl), 0, 255);
      outPixels[outIdx] = rr;
      outPixels[outIdx + 1] = gg;
      outPixels[outIdx + 2] = bb;
      outPixels[outIdx + 3] = 255;

      surfaceRgb[rgbIdx] = rr;
      surfaceRgb[rgbIdx + 1] = gg;
      surfaceRgb[rgbIdx + 2] = bb;
      surfaceShadow[pixelIdx] = clamp(Math.round(totalShadowAlpha * 255), 0, 255);
      surfaceBevel[pixelIdx] = clamp(Math.round(bevelAlpha * 255), 0, 255);
      surfaceCutEdge[pixelIdx] = clamp(Math.round(cutEdgeFactor * 255), 0, 255);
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

/**
 * Renders layered Papercut Bathymetry tiles for water (oceans + Great Lakes):
 * - Dry land sits at bandIdx = 0 (rendered transparent, alpha = 0) so the land
 *   layer underneath shows untouched while casting a crisp coastline papercut
 *   drop shadow down onto adjacent water.
 * - When `minDepthMeters > 0`, shallow water (0 .. minDepthMeters) sits at
 *   bandIdx = -1 and remains transparent over the map's normal solid water
 *   color (receiving only the dry-land coastline shadow + NW cut-rim bevel),
 *   and the first opaque papercut cutout starts at `depth >= minDepthMeters`
 *   (bandIdx = -2) with a crisp cutout shadow cast down from the shallow shelf.
 * - Deeper sheets step down (-1, -2, -3, ... or -2, -3, -4, ...), progressing
 *   from lighter shallow water to darker deep trenches.
 */
function renderBathyPapercutTileImageData(
  z: number,
  tileX: number,
  tileY: number,
  bathyPaddedElev: Float32Array,
  vecWaterAlpha: Uint8Array | null,
  steps: number,
  smoothing: number,
  shadowDepth: number,
  paperGrain: number,
  minDepthMeters: number,
  maxDepthMeters: number,
  rampRgb: [number, number, number][],
  paperTexture: PaperTextureData | null,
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
        // Continuous coordinate in [-0.999, -0.02] across the solid shallow
        // water shelf so land (0) casts coastline shadow onto -1 and -1 casts
        // a sub-pixel anti-aliased cutout shadow onto the first cutout (-2).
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
        bandIdx[i] = Math.floor(bf); // in [-1 - steps, -2]
      } else {
        const excess = Math.max(0.02, d - minDepthMeters);
        const bf = -1 - Math.max(0.001, forwardDepthWarp(excess) * bandScale);
        bandFloat[i] = bf;
        bandIdx[i] = Math.floor(bf); // <= -2 for all deep cutouts
      }
    } else if (hasAutoMaxDepth) {
      const d = Math.max(0.05, smoothedDepth[i]);
      const linearSteps = clamp(d / autoStepSize, 0.001, steps - 0.0001);
      const bf = -linearSteps;
      bandFloat[i] = bf;
      bandIdx[i] = Math.floor(bf); // in [-steps, -1]
    } else {
      const d = Math.max(0.25, smoothedDepth[i]);
      const bf = -(forwardDepthWarp(d) * bandScale);
      bandFloat[i] = bf;
      bandIdx[i] = Math.floor(bf); // <= -1 for all water pixels
    }
  }

  const bandColorCache = new Map<number, [number, number, number]>();
  const getWaterBandColor = (b: number): [number, number, number] => {
    const clampedB = Math.min(firstCutoutBand, b);
    let color = bandColorCache.get(clampedB);
    if (!color) {
      const depthBandIdx = firstCutoutBand - clampedB; // 0 for first cutout, 1 for second, ...
      let t: number;
      if (hasAutoMaxDepth) {
        // Spread the full palette evenly across the viewport's exact step count.
        t =
          steps <= 1
            ? 0.5
            : clamp(depthBandIdx / (steps - 1), 0, 1);
      } else {
        const repDepth =
          depthBandIdx <= 0
            ? 8
            : inverseDepthWarp((depthBandIdx + 0.5) / bandScale);
        t = depthToRampT(repDepth);
      }
      color = sampleColorRamp(rampRgb, t);
      bandColorCache.set(clampedB, color);
    }
    return color;
  };

  // Fallback inner color for wider lakes when auto-fit is inactive or no real
  // bathymetry exists in view, ensuring a clear papercut step into the center.
  const fallbackInnerColor: [number, number, number] = hasAutoMaxDepth
    ? getWaterBandColor(firstCutoutBand - 1)
    : sampleColorRamp(rampRgb, clamp(1 / Math.max(2, steps - 1), 0.22, 0.34));
  const getFallbackBandColor = (b: number): [number, number, number] =>
    b >= firstCutoutBand ? getWaterBandColor(firstCutoutBand) : fallbackInnerColor;

  const landMask = new Float32Array(totalPixels);
  for (let i = 0; i < totalPixels; i += 1) {
    if (bandIdx[i] >= 0) {
      landMask[i] = 1;
    } else if (pixelKind[i] === 2 && vecWaterAlpha) {
      landMask[i] = clamp(1 - vecWaterAlpha[i] / 255, 0, 1);
    }
  }

  const shadowNorm = clamp(shadowDepth / 100, 0, 1);
  const contactReach = 0.65 + 0.65 * shadowNorm;
  const coastContactReach = 0.78 + 0.72 * shadowNorm;
  const grainNorm = clamp(paperGrain / 100, 0, 1);
  const softShadow = computeSoftShadowField(bandIdx, shadowNorm, 1.42);

  const outPixels = new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4);
  const texW = paperTexture?.width ?? 0;
  const texH = paperTexture?.height ?? 0;
  const texDelta = paperTexture?.delta ?? null;

  const sampleBilinearBandFloat = (fx: number, fy: number): number => {
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const r0 = y0 * PADDED_SIZE + x0;
    const r1 = r0 + PADDED_SIZE;
    const top = bandFloat[r0] + (bandFloat[r0 + 1] - bandFloat[r0]) * tx;
    const bot = bandFloat[r1] + (bandFloat[r1 + 1] - bandFloat[r1]) * tx;
    return top + (bot - top) * ty;
  };

  const sampleBilinearLandMask = (fx: number, fy: number): number => {
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = fx - x0;
    const ty = fy - y0;
    const r0 = y0 * PADDED_SIZE + x0;
    const r1 = r0 + PADDED_SIZE;
    const top = landMask[r0] + (landMask[r0 + 1] - landMask[r0]) * tx;
    const bot = landMask[r1] + (landMask[r1 + 1] - landMask[r1]) * tx;
    return top + (bot - top) * ty;
  };

  const sampleCoastContact = (gx: number, gy: number): number => {
    let acc = 0;
    for (let k = 0; k < CONTACT_SHADOW_TAPS.length; k += 1) {
      const tap = CONTACT_SHADOW_TAPS[k];
      const cov = sampleBilinearLandMask(
        gx - tap[0] * coastContactReach,
        gy - tap[1] * coastContactReach,
      );
      if (cov > 0.001) {
        acc += tap[2] * cov;
      }
    }
    return Math.min(1, acc);
  };

  const computeNearCoast = (idx: number): number => {
    const adjOrtho = Math.max(
      landMask[idx - 1],
      landMask[idx + 1],
      landMask[idx - PADDED_SIZE],
      landMask[idx + PADDED_SIZE],
    );
    const adjDiag = Math.max(
      landMask[idx - PADDED_SIZE - 1],
      landMask[idx - PADDED_SIZE + 1],
      landMask[idx + PADDED_SIZE - 1],
      landMask[idx + PADDED_SIZE + 1],
    );
    return Math.max(adjOrtho, adjDiag * 0.72);
  };

  for (let py = 0; py < TILE_SIZE; py += 1) {
    const gy = py + PAD;
    const row = gy * PADDED_SIZE;
    const worldY = tileY * TILE_SIZE + py;

    for (let px = 0; px < TILE_SIZE; px += 1) {
      const gx = px + PAD;
      const idx = row + gx;
      const outIdx = (py * TILE_SIZE + px) * 4;

      const b = bandIdx[idx];
      // Dry land stays transparent everywhere except the 1px coastline rim,
      // where we render a sunlit cardstock bevel (NW-facing shores) or crisp
      // cut-edge lip (SE-facing shores) so land cleanly separates from shallow water.
      if (b >= 0) {
        if (shadowNorm > 0.005) {
          const tl = landMask[idx - PADDED_SIZE - 1];
          const tc = landMask[idx - PADDED_SIZE];
          const tr = landMask[idx - PADDED_SIZE + 1];
          const ml = landMask[idx - 1];
          const mr = landMask[idx + 1];
          const blm = landMask[idx + PADDED_SIZE - 1];
          const bc = landMask[idx + PADDED_SIZE];
          const br = landMask[idx + PADDED_SIZE + 1];

          const minOrtho = Math.min(tc, ml, mr, bc);
          const minDiag = Math.min(tl, tr, blm, br);
          const waterNeighborStrength = clamp(
            Math.max(1 - minOrtho, (1 - minDiag) * 0.72),
            0,
            1,
          );

          if (waterNeighborStrength > 0.02) {
            // Sobel gradient points toward land; negate for outward shore normal toward water.
            const gxL = tr + 2 * mr + br - (tl + 2 * ml + blm);
            const gyL = blm + 2 * bc + br - (tl + 2 * tc + tr);
            const nLen = Math.hypot(gxL, gyL);
            if (nLen > 1e-4) {
              const outNx = -gxL / nLen;
              const outNy = -gyL / nLen;
              // Light arrives from NW (-0.707, -0.707); positive dot = sunlit cut edge.
              const sunDot = -(outNx + outNy) * 0.70710678;

              let rimFiber = 0;
              if (texDelta && grainNorm > 0.005) {
                const worldX = tileX * TILE_SIZE + px;
                const u = (((worldX + 53) % texW) + texW) % texW;
                const v = (((worldY + 97) % texH) + texH) % texH;
                rimFiber = texDelta[v * texW + u];
              }
              const organicMod = clamp(0.84 + rimFiber * 1.25, 0.55, 1.15);

              if (sunDot > 0.05) {
                const bevelStrength = Math.pow(
                  clamp((sunDot - 0.05) / 0.95, 0, 1),
                  0.65,
                );
                const bevelAlpha = clamp(
                  0.56 *
                    bevelStrength *
                    (0.35 + 0.65 * shadowNorm) *
                    organicMod *
                    waterNeighborStrength,
                  0,
                  0.64,
                );
                outPixels[outIdx] = 255;
                outPixels[outIdx + 1] = 255;
                outPixels[outIdx + 2] = 255;
                outPixels[outIdx + 3] = clamp(
                  Math.round(bevelAlpha * 255),
                  0,
                  255,
                );
                continue;
              }
              if (sunDot < -0.05) {
                const lipStrength = Math.pow(
                  clamp((-sunDot - 0.05) / 0.95, 0, 1),
                  0.7,
                );
                const lipAlpha = clamp(
                  0.28 *
                    lipStrength *
                    shadowNorm *
                    organicMod *
                    waterNeighborStrength,
                  0,
                  0.3,
                );
                outPixels[outIdx] = 10;
                outPixels[outIdx + 1] = 20;
                outPixels[outIdx + 2] = 30;
                outPixels[outIdx + 3] = clamp(
                  Math.round(lipAlpha * 255),
                  0,
                  255,
                );
                continue;
              }
            }
          }
        }

        outPixels[outIdx] = 0;
        outPixels[outIdx + 1] = 0;
        outPixels[outIdx + 2] = 0;
        outPixels[outIdx + 3] = 0;
        continue;
      }

      const isFallback = pixelKind[idx] === 2;
      const edgeCoverage =
        isFallback && vecWaterAlpha ? vecWaterAlpha[idx] / 255 : 1;

      const gxSlope = (bandFloat[idx + 1] - bandFloat[idx - 1]) * 0.5;
      const gySlope =
        (bandFloat[idx + PADDED_SIZE] - bandFloat[idx - PADDED_SIZE]) * 0.5;
      const grad = Math.hypot(gxSlope, gySlope);

      // Shallow solid-water zone (0 < depth < minDepthMeters): keep the map's
      // normal solid water color visible underneath, while still casting the
      // dry-land coastline drop shadow (and subtle NW sunlit cut edge where
      // this shallow shelf drops into the first deep cutout).
      if (hasMinDepth && b === -1) {
        if (shadowNorm <= 0.005) {
          outPixels[outIdx] = 0;
          outPixels[outIdx + 1] = 0;
          outPixels[outIdx + 2] = 0;
          outPixels[outIdx + 3] = 0;
          continue;
        }

        let contact = 0;
        const aaWidth = Math.max(grad * 0.9, 0.04);
        for (let k = 0; k < CONTACT_SHADOW_TAPS.length; k += 1) {
          const tap = CONTACT_SHADOW_TAPS[k];
          const qbf = sampleBilinearBandFloat(
            gx - tap[0] * contactReach,
            gy - tap[1] * contactReach,
          );
          if (qbf > -aaWidth) {
            const cov = clamp((qbf + aaWidth) / aaWidth, 0, 1);
            contact += tap[2] * cov;
          }
        }
        contact = Math.min(1, contact);

        const coastContact = sampleCoastContact(gx, gy);
        const nearCoast = computeNearCoast(idx);
        const penumbra = softShadow[idx];
        const contactAlpha =
          Math.max(contact * 0.42, coastContact * 0.62) * shadowNorm;
        const creaseAlpha = nearCoast * 0.22 * shadowNorm;
        const penumbraAlpha = penumbra * 0.38 * shadowNorm;
        const totalShadowAlpha = clamp(
          1 - (1 - contactAlpha) * (1 - penumbraAlpha) * (1 - creaseAlpha),
          0,
          0.82,
        );

        const nwDeeper =
          bandIdx[idx - PADDED_SIZE - 1] < -1 ||
          bandIdx[idx - 1] < -1 ||
          bandIdx[idx - PADDED_SIZE] < -1;

        if (nwDeeper && totalShadowAlpha < 0.14) {
          const nwAlign =
            grad > 1e-4
              ? clamp((gxSlope + gySlope) / (grad * 1.4142), 0.15, 1)
              : 0.65;
          const bevelAlpha = clamp(
            0.3 * (0.35 + 0.65 * shadowNorm) * nwAlign,
            0,
            0.42,
          );
          outPixels[outIdx] = 255;
          outPixels[outIdx + 1] = 255;
          outPixels[outIdx + 2] = 255;
          outPixels[outIdx + 3] = clamp(
            Math.round(bevelAlpha * edgeCoverage * 255),
            0,
            255,
          );
        } else if (totalShadowAlpha > 0.004) {
          outPixels[outIdx] = 6;
          outPixels[outIdx + 1] = 14;
          outPixels[outIdx + 2] = 24;
          outPixels[outIdx + 3] = clamp(
            Math.round(totalShadowAlpha * edgeCoverage * 255),
            0,
            255,
          );
        } else {
          outPixels[outIdx] = 0;
          outPixels[outIdx + 1] = 0;
          outPixels[outIdx + 2] = 0;
          outPixels[outIdx + 3] = 0;
        }
        continue;
      }

      const worldX = tileX * TILE_SIZE + px;
      const bf = bandFloat[idx];
      const frac = bf - b; // in [0, 1); near 0 means near boundary with deeper sheet b - 1

      const baseColor = isFallback
        ? getFallbackBandColor(b)
        : getWaterBandColor(b);
      let r = baseColor[0];
      let g = baseColor[1];
      let bl = baseColor[2];

      // Sub-pixel anti-aliased transition between sheet b and deeper sheet b - 1
      const hasDeeperBand = isFallback
        ? b === -1 && allowFallbackCenter
        : !hasAutoMaxDepth || firstCutoutBand - b < steps - 1;
      if (hasDeeperBand && grad > 1e-4 && frac < grad * 0.85) {
        const coverage = clamp(frac / (grad * 0.85), 0, 1);
        const deeperColor = isFallback
          ? getFallbackBandColor(b - 1)
          : getWaterBandColor(b - 1);
        const deeperDarken = 1 - 0.34 * shadowNorm;
        r = deeperColor[0] * deeperDarken * (1 - coverage) + r * coverage;
        g = deeperColor[1] * deeperDarken * (1 - coverage) + g * coverage;
        bl = deeperColor[2] * deeperDarken * (1 - coverage) + bl * coverage;
      }

      // Authentic paper fiber grain (world-aligned + per-sheet offset)
      let fiberDelta = 0;
      if (texDelta && grainNorm > 0.005) {
        const sheetSeed = -b;
        const u = (((worldX + sheetSeed * 89) % texW) + texW) % texW;
        const v = (((worldY + sheetSeed * 151) % texH) + texH) % texH;
        fiberDelta = texDelta[v * texW + u];
        const mul = 1 + fiberDelta * grainNorm * 1.15;
        const lift = fiberDelta * grainNorm * 36;
        r = r * mul + lift;
        g = g * mul + lift;
        bl = bl * mul + lift;
      }

      if (shadowNorm > 0.005) {
        // 1. Contact shadow cast by shallower water (or dry land at bandIdx = 0)
        // located up-left of this pixel.
        let contact = 0;
        const threshold = b + 1;
        const aaWidth = Math.max(grad * 0.9, 0.04);
        for (let k = 0; k < CONTACT_SHADOW_TAPS.length; k += 1) {
          const tap = CONTACT_SHADOW_TAPS[k];
          const qbf = sampleBilinearBandFloat(
            gx - tap[0] * contactReach,
            gy - tap[1] * contactReach,
          );
          if (qbf > threshold - aaWidth) {
            const cov = clamp((qbf - (threshold - aaWidth)) / aaWidth, 0, 1);
            const extraSteps = Math.max(0, Math.floor(qbf) - threshold);
            const stackBoost =
              extraSteps === 0 ? 1 : extraSteps === 1 ? 1.25 : 1.4;
            contact += tap[2] * cov * stackBoost;
          }
        }
        contact = Math.min(1, contact);

        // 2. Coastline overhang contact shadow + 360-degree paper-tuck crease +
        // wide feathered drop shadow cast from shallower layers & coastline.
        const coastContact = sampleCoastContact(gx, gy);
        const nearCoast = computeNearCoast(idx);
        const penumbra = softShadow[idx];
        const contactAlpha =
          Math.max(contact * 0.44, coastContact * 0.64) * shadowNorm;
        const creaseAlpha = nearCoast * 0.24 * shadowNorm;
        const penumbraAlpha = penumbra * 0.38 * shadowNorm;
        const totalShadowAlpha = clamp(
          1 - (1 - contactAlpha) * (1 - penumbraAlpha) * (1 - creaseAlpha),
          0,
          0.84,
        );

        const shade = 1 - totalShadowAlpha;
        r *= shade;
        g *= shade;
        bl *= shade;

        // 3. Sunlit inner cut-edge white bevel along NW-facing rims of water sheets
        const nwDeeper =
          bandIdx[idx - PADDED_SIZE - 1] < b ||
          bandIdx[idx - 1] < b ||
          bandIdx[idx - PADDED_SIZE] < b;
        if (nwDeeper) {
          const nwAlign =
            grad > 1e-4
              ? clamp((gxSlope + gySlope) / (grad * 1.4142), 0.15, 1)
              : 0.65;
          const organicMod = clamp(0.82 + fiberDelta * 1.4, 0.45, 1.15);
          const bevelAlpha = clamp(
            0.34 * (0.35 + 0.65 * shadowNorm) * nwAlign * organicMod,
            0,
            0.46,
          );
          r = r + (255 - r) * bevelAlpha;
          g = g + (255 - g) * bevelAlpha;
          bl = bl + (255 - bl) * bevelAlpha;
        }
      }

      // Smooth sub-pixel anti-aliasing along the outer rim of the first deep
      // cutout when transitioning from the transparent shallow water shelf,
      // and along vector water shorelines without bathymetry data.
      let alpha = 255;
      if (hasMinDepth && b === -2 && grad > 1e-4) {
        const distFromRim = 1 - frac;
        if (distFromRim < grad * 0.85) {
          alpha = clamp(
            Math.round((distFromRim / (grad * 0.85)) * 255),
            0,
            255,
          );
        }
      }
      if (edgeCoverage < 1) {
        alpha = clamp(Math.round(alpha * edgeCoverage), 0, 255);
      }

      outPixels[outIdx] = clamp(Math.round(r), 0, 255);
      outPixels[outIdx + 1] = clamp(Math.round(g), 0, 255);
      outPixels[outIdx + 2] = clamp(Math.round(bl), 0, 255);
      outPixels[outIdx + 3] = alpha;
    }
  }

  return new ImageData(outPixels, TILE_SIZE, TILE_SIZE);
}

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

function ensurePapercutProtocols(): void {
  if (papercutProtocolsRegistered) return;
  papercutProtocolsRegistered = true;

  maplibregl.addProtocol(
    PAPERCUT_PROTOCOL_ID,
    async (request, abortController) => {
      const { z, x, y, params } = parseProtocolTileUrl(request.url);
      const steps = normalizePapercutSteps(params.get("steps"));
      const smoothing = normalizePapercutSmoothing(params.get("smooth"));
      const shadowDepth = normalizePapercutShadowDepth(params.get("shadow"));
      const paperGrain = normalizePapercutPaperGrain(params.get("grain"));
      const exag = normalizeTerrainExaggeration(params.get("exag"));
      const rampParam =
        params.get("ramp") ?? "c7bfae,d8d1c2,e7e1d4,f4f0e6,fffdf8";

      const cacheKey = `land|${z}/${x}/${y}|${steps}|${smoothing}|${shadowDepth}|${paperGrain}|${exag}|${rampParam}`;
      const cached = lruGet(renderedTileCache, cacheKey);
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
        .map((hex) => parseHexTriplet(`#${hex.replace(/^#/, "")}`));

      const { imageData, surface } = renderLandPapercutTileImageData(
        z,
        x,
        y,
        paddedElev,
        exag,
        steps,
        smoothing,
        shadowDepth,
        paperGrain,
        rampRgb,
        paperTexture,
      );

      lruSet(
        landSurfaceSampleCache,
        cacheKey,
        surface,
        LAND_SURFACE_CACHE_LIMIT,
      );

      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const encodedPng = await encodeImageDataToPngBuffer(imageData);
      lruSet(
        renderedTileCache,
        cacheKey,
        encodedPng,
        RENDERED_TILE_CACHE_LIMIT,
      );

      return { data: encodedPng.slice(0) };
    },
  );

  maplibregl.addProtocol(
    PAPERCUT_BATHY_PROTOCOL_ID,
    async (request, abortController) => {
      const { z, x, y, params } = parseProtocolTileUrl(request.url);
      const steps = normalizePapercutSteps(params.get("steps"));
      const smoothing = normalizePapercutSmoothing(params.get("smooth"));
      const shadowDepth = normalizePapercutShadowDepth(params.get("shadow"));
      const paperGrain = normalizePapercutPaperGrain(params.get("grain"));
      const minDepthMeters = normalizePapercutBathyMinDepth(params.get("mindepth"));
      const maxDepthMeters = normalizePapercutBathyMaxDepth(params.get("maxdepth"));
      const rampParam =
        params.get("ramp") ?? "cbe3ee,88bcd6,4b8cb5,245782,102d4c";

      const cacheKey = `bathy|${z}/${x}/${y}|${steps}|${smoothing}|${shadowDepth}|${paperGrain}|${minDepthMeters}|${maxDepthMeters}|${rampParam}`;
      const cached = lruGet(renderedTileCache, cacheKey);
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
        .map((hex) => parseHexTriplet(`#${hex.replace(/^#/, "")}`));

      const imageData = renderBathyPapercutTileImageData(
        z,
        x,
        y,
        bathyGrid,
        vecWaterMask,
        steps,
        smoothing,
        shadowDepth,
        paperGrain,
        minDepthMeters,
        maxDepthMeters,
        rampRgb,
        paperTexture,
      );

      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      const encodedPng = await encodeImageDataToPngBuffer(imageData);
      lruSet(
        renderedTileCache,
        cacheKey,
        encodedPng,
        RENDERED_TILE_CACHE_LIMIT,
      );

      return { data: encodedPng.slice(0) };
    },
  );
}

export function getPapercutTileUrl(options: {
  theme: ResolvedTheme;
  palette: PapercutPalette;
  steps: number;
  smoothing: number;
  shadowDepth: number;
  paperGrain: number;
  lowColor?: string;
  highColor?: string;
  exaggeration?: number;
}): string {
  ensurePapercutProtocols();
  const safePalette = normalizePapercutPalette(options.palette);
  const safeSteps = normalizePapercutSteps(options.steps);
  const safeSmoothing = normalizePapercutSmoothing(options.smoothing);
  const safeShadow = normalizePapercutShadowDepth(options.shadowDepth);
  const safeGrain = normalizePapercutPaperGrain(options.paperGrain);
  const safeExag = normalizeTerrainExaggeration(options.exaggeration);
  const rampHexes = resolvePapercutRampColors(
    options.theme,
    safePalette,
    options.lowColor,
    options.highColor,
  ).map((hex) => hex.replace(/^#/, ""));

  return `${PAPERCUT_PROTOCOL_ID}://{z}/{x}/{y}?steps=${safeSteps}&smooth=${safeSmoothing}&shadow=${safeShadow}&grain=${safeGrain}&exag=${safeExag}&ramp=${rampHexes.join(",")}`;
}

export function getPapercutBathyTileUrl(options: {
  theme: ResolvedTheme;
  palette: PapercutBathyPalette;
  steps: number;
  smoothing: number;
  shadowDepth: number;
  paperGrain: number;
  minDepthMeters?: number;
  maxDepthMeters?: number | null;
  shallowColor?: string;
  deepColor?: string;
}): string {
  ensurePapercutProtocols();
  const safePalette = normalizePapercutBathyPalette(options.palette);
  const safeSteps = normalizePapercutSteps(options.steps);
  const safeSmoothing = normalizePapercutSmoothing(options.smoothing);
  const safeShadow = normalizePapercutShadowDepth(options.shadowDepth);
  const safeGrain = normalizePapercutPaperGrain(options.paperGrain);
  const safeMinDepth = normalizePapercutBathyMinDepth(options.minDepthMeters);
  const safeMaxDepth = normalizePapercutBathyMaxDepth(options.maxDepthMeters);
  const rampHexes = resolvePapercutBathyRampColors(
    options.theme,
    safePalette,
    options.shallowColor,
    options.deepColor,
    safeMinDepth > 0.05,
  ).map((hex) => hex.replace(/^#/, ""));

  return `${PAPERCUT_BATHY_PROTOCOL_ID}://{z}/{x}/{y}?steps=${safeSteps}&smooth=${safeSmoothing}&shadow=${safeShadow}&grain=${safeGrain}&mindepth=${safeMinDepth}&maxdepth=${safeMaxDepth}&v=${bathySourceVersion}&ramp=${rampHexes.join(",")}`;
}

/**
 * Returns the exact rendered Paper Cut cardstock color, elevation drop-shadow,
 * NW sunlit rim, and step cut-edge mask for any tile coordinate (automatically
 * mapping overzoomed tiles z > PAPERCUT_MAX_ZOOM into their parent z14 tile).
 */
export async function getOrRenderPapercutLandSurface(options: {
  z: number;
  x: number;
  y: number;
  steps: number;
  smoothing: number;
  shadowDepth: number;
  paperGrain: number;
  exaggeration: number;
  rampParam: string;
  abortController: AbortController;
}): Promise<{
  surface: PapercutLandSurfaceSample;
  subScale: number;
  subOffsetX: number;
  subOffsetY: number;
} | null> {
  const srcZ = Math.min(options.z, PAPERCUT_MAX_ZOOM);
  const shift = Math.max(0, options.z - srcZ);
  const srcX = options.x >> shift;
  const srcY = options.y >> shift;
  const subScale = 1 << shift;
  const subOffsetX = ((options.x - (srcX << shift)) * TILE_SIZE) / subScale;
  const subOffsetY = ((options.y - (srcY << shift)) * TILE_SIZE) / subScale;

  const steps = normalizePapercutSteps(options.steps);
  const smoothing = normalizePapercutSmoothing(options.smoothing);
  const shadowDepth = normalizePapercutShadowDepth(options.shadowDepth);
  const paperGrain = normalizePapercutPaperGrain(options.paperGrain);
  const exag = normalizeTerrainExaggeration(options.exaggeration);
  const rampParam =
    options.rampParam || "c7bfae,d8d1c2,e7e1d4,f4f0e6,fffdf8";

  const cacheKey = `land|${srcZ}/${srcX}/${srcY}|${steps}|${smoothing}|${shadowDepth}|${paperGrain}|${exag}|${rampParam}`;
  const cached = lruGet(landSurfaceSampleCache, cacheKey);
  if (cached) {
    return { surface: cached, subScale, subOffsetX, subOffsetY };
  }

  let pending = inFlightLandSurface.get(cacheKey);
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
          .map((hex) => parseHexTriplet(`#${hex.replace(/^#/, "")}`));
        const { surface } = renderLandPapercutTileImageData(
          srcZ,
          srcX,
          srcY,
          paddedElev,
          exag,
          steps,
          smoothing,
          shadowDepth,
          paperGrain,
          rampRgb,
          paperTexture,
        );
        lruSet(
          landSurfaceSampleCache,
          cacheKey,
          surface,
          LAND_SURFACE_CACHE_LIMIT,
        );
        return surface;
      } catch {
        return null;
      }
    })().finally(() => {
      inFlightLandSurface.delete(cacheKey);
    });
    inFlightLandSurface.set(cacheKey, pending);
  }

  const surface = await pending;
  if (!surface || options.abortController.signal.aborted) {
    return null;
  }
  return { surface, subScale, subOffsetX, subOffsetY };
}
