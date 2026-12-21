import maplibregl from "maplibre-gl";
import mlcontour from "maplibre-contour";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import {
  blendHex,
  normalizeHexColor,
  parseHex,
  rgbToHsl,
} from "@/shared/utils/color";

export const TERRAIN_DEM_SOURCE_ID = "terrain-dem";
export const TERRAIN_3D_SOURCE_ID = "terrain-3d-dem";
export const TERRAIN_CONTOUR_SOURCE_ID = "terrain-contours";
export const HILLSHADE_LAYER_ID = "terrain-hillshade";
export const CONTOUR_MINOR_LAYER_ID = "terrain-contour-minor";
export const CONTOUR_MAJOR_LAYER_ID = "terrain-contour-major";

/**
 * When packing non-linearly exaggerated elevations into Terrarium RGB tiles,
 * elevations are divided by this scale factor so even extreme peaks (e.g., 8,848 m
 * at 10x) stay well below Terrarium's 32,767 m ceiling (~327 km max, ~3.9 cm precision).
 */
export const TERRAIN_DEM_PACK_SCALE = 10;

const CONTOUR_INTERNAL_SCALE = 32;
const DEM_PROTOCOL_ID = "terraink-dem-curved";
const CONTOUR_PROTOCOL_ID = "terraink-contour-curved";

export type HillshadeMethod =
  | "combined"
  | "standard"
  | "multidirectional"
  | "igor";

export type ContourDensity = "fine" | "standard" | "coarse";

export const HILLSHADE_METHOD_OPTIONS: { value: HillshadeMethod; label: string }[] = [
  { value: "combined", label: "Combined" },
  { value: "standard", label: "Standard" },
  { value: "multidirectional", label: "Multidirectional" },
  { value: "igor", label: "Igor" },
];

export const CONTOUR_DENSITY_OPTIONS: { value: ContourDensity; label: string }[] = [
  { value: "fine", label: "Fine" },
  { value: "standard", label: "Standard" },
  { value: "coarse", label: "Coarse" },
];

export const DEFAULT_TERRAIN_EXAGGERATION = "1";
export const MIN_TERRAIN_EXAGGERATION = 1;
export const MAX_TERRAIN_EXAGGERATION = 10;
export const DEFAULT_HILLSHADE_EXAGGERATION = "0.55";
export const DEFAULT_HILLSHADE_DIRECTION = "315";
export const DEFAULT_HILLSHADE_METHOD: HillshadeMethod = "combined";
export const DEFAULT_CONTOUR_DENSITY: ContourDensity = "standard";
export const DEFAULT_CONTOUR_OPACITY = "0.45";

const TERRARIUM_FALLBACK_URL =
  "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

const TERRAIN_DEM_MAX_ZOOM = 14;
const RAW_TILE_CACHE_LIMIT = 180;
const CURVED_DEM_CACHE_LIMIT = 180;
const CONTOUR_MANAGER_CACHE_LIMIT = 3;

/**
 * Elevation thresholds in meters: [minor, major] per zoom level.
 */
const CONTOUR_THRESHOLDS: Record<ContourDensity, Record<number, [number, number]>> = {
  fine: {
    5: [250, 1000],
    7: [100, 500],
    9: [50, 250],
    10: [25, 100],
    11: [15, 75],
    12: [10, 50],
    13: [5, 25],
    14: [5, 25],
  },
  standard: {
    5: [500, 2000],
    7: [200, 1000],
    9: [100, 500],
    10: [50, 250],
    11: [25, 100],
    12: [20, 100],
    13: [10, 50],
    14: [10, 50],
  },
  coarse: {
    5: [1000, 4000],
    7: [500, 2000],
    9: [200, 1000],
    10: [100, 500],
    11: [50, 250],
    12: [40, 200],
    13: [25, 100],
    14: [20, 100],
  },
};

export function normalizeTerrainExaggeration(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return MIN_TERRAIN_EXAGGERATION;
  }
  const clamped = Math.min(
    MAX_TERRAIN_EXAGGERATION,
    Math.max(MIN_TERRAIN_EXAGGERATION, parsed),
  );
  return Math.round(clamped * 100) / 100;
}

/**
 * Non-linear high-contrast elevation curve shared by 3D terrain, hillshading,
 * and contour lines. Keeps coastal/flat lowlands calm while progressively
 * amplifying ridge steepness and peak-to-valley disparity.
 */
export function applyTerrainElevationCurve(
  elevationMeters: number,
  exaggeration: number,
): number {
  if (
    exaggeration <= 1.001 ||
    !Number.isFinite(elevationMeters) ||
    elevationMeters <= 0
  ) {
    return elevationMeters;
  }
  const t = exaggeration - 1;
  const base = 1 + t * 0.15;
  const beta = t * 0.085;
  return elevationMeters * base * Math.pow(1 + elevationMeters / 350, beta);
}

export function resolveTerrariumTileUrl(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/elevation/terrarium/{z}/{x}/{y}.png`;
  }
  return TERRARIUM_FALLBACK_URL;
}

function lruGet<K, V>(map: Map<K, V>, key: K): V | undefined {
  const value = map.get(key);
  if (value !== undefined) {
    map.delete(key);
    map.set(key, value);
  }
  return value;
}

function lruSet<K, V>(map: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

interface RawTileEntry {
  blob: Blob;
  cacheControl?: string;
  expires?: string;
}

const rawTileCache = new Map<string, RawTileEntry>();
const inFlightRawTiles = new Map<string, Promise<RawTileEntry>>();
const curvedDemPngCache = new Map<string, ArrayBuffer>();
const contourManagers = new Map<
  string,
  InstanceType<typeof mlcontour.LocalDemManager>
>();
let protocolsRegistered = false;

export async function fetchRawTerrariumTileByUrl(
  url: string,
  _abortController?: AbortController,
): Promise<{ data: Blob; cacheControl?: string; expires?: string }> {
  const cached = lruGet(rawTileCache, url);
  if (cached) {
    return {
      data: cached.blob,
      cacheControl: cached.cacheControl,
      expires: cached.expires,
    };
  }

  let pending = inFlightRawTiles.get(url);
  if (!pending) {
    pending = (async () => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} fetching DEM tile ${url}`);
      }
      const blob = await response.blob();
      const entry: RawTileEntry = {
        blob,
        cacheControl: response.headers.get("cache-control") ?? undefined,
        expires: response.headers.get("expires") ?? undefined,
      };
      lruSet(rawTileCache, url, entry, RAW_TILE_CACHE_LIMIT);
      return entry;
    })().finally(() => {
      inFlightRawTiles.delete(url);
    });
    inFlightRawTiles.set(url, pending);
  }

  const entry = await pending;
  return {
    data: entry.blob,
    cacheControl: entry.cacheControl,
    expires: entry.expires,
  };
}

export async function decodeBlobToImageData(blob: Blob): Promise<ImageData> {
  const bitmap = await createImageBitmap(blob);
  try {
    const { width, height } = bitmap;
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, width, height);
      }
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Could not create 2D canvas context for DEM decoding.");
    }
    ctx.drawImage(bitmap, 0, 0);
    return ctx.getImageData(0, 0, width, height);
  } finally {
    bitmap.close();
  }
}

export async function encodeImageDataToPngBuffer(
  imageData: ImageData,
): Promise<ArrayBuffer> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(imageData.width, imageData.height);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.putImageData(imageData, 0, 0);
      const blob = await canvas.convertToBlob({ type: "image/png" });
      return blob.arrayBuffer();
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not create 2D canvas context for DEM encoding.");
  }
  ctx.putImageData(imageData, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("Failed to encode DEM PNG tile."));
    }, "image/png");
  });
  return blob.arrayBuffer();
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
    z: Number(zStr),
    x: Number(xStr),
    y: Number(yStr),
    params: new URLSearchParams(queryPart),
  };
}

function resolveContourLevels(density: ContourDensity, zoom: number): number[] {
  const thresholds = CONTOUR_THRESHOLDS[density];
  let matchedZoom = -1;
  for (const key of Object.keys(thresholds)) {
    const zThreshold = Number(key);
    if (zThreshold <= zoom && zThreshold > matchedZoom) {
      matchedZoom = zThreshold;
    }
  }
  return matchedZoom >= 0 ? thresholds[matchedZoom] : [];
}

function getOrCreateContourManager(
  exaggeration: number,
): InstanceType<typeof mlcontour.LocalDemManager> {
  const urlPattern = resolveTerrariumTileUrl();
  const safeExag = normalizeTerrainExaggeration(exaggeration);
  const managerKey = `${urlPattern}|${safeExag}`;
  const existing = lruGet(contourManagers, managerKey);
  if (existing) {
    return existing;
  }

  const manager = new mlcontour.LocalDemManager({
    demUrlPattern: urlPattern,
    cacheSize: 120,
    encoding: "terrarium",
    maxzoom: TERRAIN_DEM_MAX_ZOOM,
    minzoom: 0,
    sparse: true,
    timeoutMs: 12000,
    getTile: fetchRawTerrariumTileByUrl,
    decodeImage: async (blob, encoding) => {
      const imageData = await decodeBlobToImageData(blob);
      const parsed = mlcontour.decodeParsedImage(
        imageData.width,
        imageData.height,
        encoding,
        imageData.data,
      );
      if (safeExag > 1.001) {
        const data = parsed.data;
        for (let i = 0; i < data.length; i += 1) {
          const elev = data[i];
          if (Number.isFinite(elev) && elev >= -12000 && elev <= 9000) {
            // Divide by CONTOUR_INTERNAL_SCALE so transformed peaks stay below
            // maplibre-contour's internal MAX_VALID_M (9000 m), then multiply
            // back via `multiplier: CONTOUR_INTERNAL_SCALE` in fetchContourTile.
            data[i] =
              applyTerrainElevationCurve(elev, safeExag) /
              CONTOUR_INTERNAL_SCALE;
          }
        }
      }
      return parsed;
    },
  });

  lruSet(contourManagers, managerKey, manager, CONTOUR_MANAGER_CACHE_LIMIT);
  return manager;
}

function ensureTerrainProtocols(): void {
  if (protocolsRegistered) return;
  protocolsRegistered = true;

  maplibregl.addProtocol(DEM_PROTOCOL_ID, async (request, abortController) => {
    const { z, x, y, params } = parseProtocolTileUrl(request.url);
    const exag = normalizeTerrainExaggeration(params.get("exag"));
    const rawUrl = resolveTerrariumTileUrl()
      .replace("{z}", String(z))
      .replace("{x}", String(x))
      .replace("{y}", String(y));

    const fetched = await fetchRawTerrariumTileByUrl(rawUrl, abortController);
    if (abortController.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    if (exag <= 1.001) {
      const buffer = await fetched.data.arrayBuffer();
      return {
        data: buffer,
        cacheControl: fetched.cacheControl,
        expires: fetched.expires,
      };
    }

    const cacheKey = `${rawUrl}@${exag}`;
    const cachedPng = lruGet(curvedDemPngCache, cacheKey);
    if (cachedPng) {
      return {
        data: cachedPng.slice(0),
        cacheControl: fetched.cacheControl,
        expires: fetched.expires,
      };
    }

    const imageData = await decodeBlobToImageData(fetched.data);
    if (abortController.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const pixels = imageData.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const rawElev =
        pixels[i] * 256 + pixels[i + 1] + pixels[i + 2] / 256 - 32768;
      const curvedElev = applyTerrainElevationCurve(rawElev, exag);
      const packed = Math.min(
        65535.996,
        Math.max(0, curvedElev / TERRAIN_DEM_PACK_SCALE + 32768),
      );
      const r = Math.floor(packed / 256);
      const g = Math.floor(packed) & 255;
      const b = Math.floor((packed - Math.floor(packed)) * 256) & 255;
      pixels[i] = r;
      pixels[i + 1] = g;
      pixels[i + 2] = b;
      pixels[i + 3] = 255;
    }

    const encodedBuffer = await encodeImageDataToPngBuffer(imageData);
    lruSet(curvedDemPngCache, cacheKey, encodedBuffer, CURVED_DEM_CACHE_LIMIT);

    return {
      data: encodedBuffer.slice(0),
      cacheControl: fetched.cacheControl,
      expires: fetched.expires,
    };
  });

  maplibregl.addProtocol(
    CONTOUR_PROTOCOL_ID,
    async (request, abortController) => {
      const { z, x, y, params } = parseProtocolTileUrl(request.url);
      const density = normalizeContourDensity(params.get("density"));
      const exag = normalizeTerrainExaggeration(params.get("exag"));
      const levels = resolveContourLevels(density, z);
      if (levels.length === 0) {
        return { data: new ArrayBuffer(0) };
      }

      const manager = getOrCreateContourManager(exag);
      const result = await manager.fetchContourTile(
        z,
        x,
        y,
        {
          levels,
          multiplier: exag > 1.001 ? CONTOUR_INTERNAL_SCALE : 1,
          overzoom: 1,
          contourLayer: "contours",
          elevationKey: "ele",
          levelKey: "level",
          buffer: 1,
          extent: 4096,
        },
        abortController,
      );

      return { data: result.arrayBuffer.slice(0) };
    },
  );
}

export function getTerrainDemTileUrl(
  exaggeration = MIN_TERRAIN_EXAGGERATION,
): string {
  ensureTerrainProtocols();
  const safeExag = normalizeTerrainExaggeration(exaggeration);
  return `${DEM_PROTOCOL_ID}://{z}/{x}/{y}?exag=${safeExag}`;
}

export function getTerrainContourTileUrl(
  density: ContourDensity,
  exaggeration = MIN_TERRAIN_EXAGGERATION,
): string {
  ensureTerrainProtocols();
  const safeDensity: ContourDensity =
    density === "fine" || density === "coarse" ? density : "standard";
  const safeExag = normalizeTerrainExaggeration(exaggeration);
  return `${CONTOUR_PROTOCOL_ID}://{z}/{x}/{y}?density=${safeDensity}&exag=${safeExag}`;
}

export function normalizeHillshadeMethod(value: unknown): HillshadeMethod {
  if (
    value === "standard" ||
    value === "combined" ||
    value === "multidirectional" ||
    value === "igor"
  ) {
    return value;
  }
  return DEFAULT_HILLSHADE_METHOD;
}

export function normalizeContourDensity(value: unknown): ContourDensity {
  if (value === "fine" || value === "standard" || value === "coarse") {
    return value;
  }
  return DEFAULT_CONTOUR_DENSITY;
}

export interface DerivedTerrainColors {
  shadow: string;
  highlight: string;
  accent: string;
  contour: string;
}

/**
 * Derive cohesive hillshade shadow/highlight/accent and contour line colors
 * from the active poster theme so relief adapts naturally to dark and light maps.
 */
export function deriveTerrainColors(theme: ResolvedTheme): DerivedTerrainColors {
  const land = normalizeHexColor(theme.map.land) || "#f4f1ea";
  const text = normalizeHexColor(theme.ui.text) || "#1a1a1a";
  const landRgb = parseHex(land);
  const landHsl = landRgb ? rgbToHsl(landRgb) : { h: 0, s: 0, l: 0.9 };
  const isDarkTheme = landHsl.l < 0.45;

  if (isDarkTheme) {
    const shadow = blendHex(land, "#000000", 0.78);
    const highlightTarget =
      parseHex(text) && rgbToHsl(parseHex(text)!).l > 0.55 ? text : "#ffffff";
    const highlight = blendHex(land, highlightTarget, 0.42);
    const accent = blendHex(land, "#000000", 0.55);
    const contour = blendHex(land, highlightTarget, 0.36);
    return { shadow, highlight, accent, contour };
  }

  const shadowTarget =
    parseHex(text) && rgbToHsl(parseHex(text)!).l < 0.4 ? text : "#12171d";
  const shadow = blendHex(land, shadowTarget, 0.68);
  const highlight = blendHex(land, "#ffffff", 0.72);
  const accent = blendHex(land, shadowTarget, 0.34);
  const contour = blendHex(land, shadowTarget, 0.45);
  return { shadow, highlight, accent, contour };
}

export function formatCompassDirection(degrees: number): string {
  const normalized = ((Math.round(degrees) % 360) + 360) % 360;
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  const index = Math.round(normalized / 45) % 8;
  return `${normalized}° ${dirs[index]}`;
}
