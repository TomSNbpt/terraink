import maplibregl from "maplibre-gl";

export const SATELLITE_SOURCE_ID = "satellite-land-source";
export const SATELLITE_LAYER_ID = "satellite-land";
export const SATELLITE_MAX_ZOOM = 18;
export const SATELLITE_CLOUDLESS_MAX_ZOOM = 14;
export const SATELLITE_GOOGLE_MAX_ZOOM = 20;

export type SatelliteImagerySource = "highres" | "cloudless" | "google" | "mapbox";

export const SATELLITE_IMAGERY_SOURCE_OPTIONS: {
  value: SatelliteImagerySource;
  label: string;
}[] = [
  { value: "highres", label: "High-res (Esri / OSM)" },
  { value: "cloudless", label: "Cloudless (Sentinel-2)" },
  { value: "google", label: "Google Earth" },
  { value: "mapbox", label: "Mapbox Satellite" },
];

export const DEFAULT_SATELLITE_IMAGERY_SOURCE: SatelliteImagerySource =
  "highres";

export type GoogleTerrain3dMode = "photorealistic" | "draped";

export const GOOGLE_TERRAIN_3D_MODE_OPTIONS: {
  value: GoogleTerrain3dMode;
  label: string;
}[] = [
  { value: "photorealistic", label: "Google Photorealistic 3D" },
  { value: "draped", label: "Draped 3D terrain (poster export)" },
];

export const DEFAULT_GOOGLE_TERRAIN_3D_MODE: GoogleTerrain3dMode =
  "photorealistic";

export function normalizeGoogleTerrain3dMode(
  value: unknown,
): GoogleTerrain3dMode {
  return value === "draped" ? "draped" : "photorealistic";
}

export type SatelliteColorMode = "classified" | "natural";

export const SATELLITE_COLOR_MODE_OPTIONS: {
  value: SatelliteColorMode;
  label: string;
}[] = [
  { value: "classified", label: "Cartographic palette" },
  { value: "natural", label: "Natural satellite hues" },
];

export const DEFAULT_SATELLITE_COLOR_MODE: SatelliteColorMode = "classified";
export const DEFAULT_SATELLITE_SEAMLESS_COLOR = true;
export const DEFAULT_SATELLITE_OPACITY = "0.9";
export const DEFAULT_SATELLITE_SIMPLIFICATION = "35";
export const DEFAULT_SATELLITE_COLOR_BANDS = "8";
export const DEFAULT_SATELLITE_SATURATION = "0.9";

export const MIN_SATELLITE_COLOR_BANDS = 3;
export const MAX_SATELLITE_COLOR_BANDS = 16;
/** Slider value representing continuous smooth transitions (no posterized bands). */
export const SMOOTH_SATELLITE_COLOR_BANDS = 17;

const SATELLITE_PROTOCOL_ID = "terraink-sat";
const RAW_TILE_CACHE_LIMIT = 200;
const PROCESSED_TILE_CACHE_LIMIT = 220;

interface CachedRawSatelliteTile {
  buffer: ArrayBuffer;
  cacheControl?: string;
  expires?: string;
}

const rawTileCache = new Map<string, CachedRawSatelliteTile>();
const inFlightRawTiles = new Map<string, Promise<CachedRawSatelliteTile>>();
const processedTileCache = new Map<string, ArrayBuffer>();

let protocolRegistered = false;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lruGet<K, V>(cache: Map<K, V>, key: K): V | undefined {
  const val = cache.get(key);
  if (val !== undefined) {
    cache.delete(key);
    cache.set(key, val);
  }
  return val;
}

function lruSet<K, V>(cache: Map<K, V>, key: K, value: V, limit: number): void {
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= limit) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}

export function normalizeSatelliteImagerySource(
  value: unknown,
): SatelliteImagerySource {
  if (value === "cloudless" || value === "google" || value === "mapbox") {
    return value;
  }
  return "highres";
}

export function getSatelliteSourceMaxZoom(
  source: SatelliteImagerySource,
): number {
  if (source === "cloudless") return SATELLITE_CLOUDLESS_MAX_ZOOM;
  if (source === "google") return SATELLITE_GOOGLE_MAX_ZOOM;
  return SATELLITE_MAX_ZOOM;
}

export function normalizeSatelliteColorMode(
  value: unknown,
): SatelliteColorMode {
  return value === "natural" ? "natural" : "classified";
}

export function normalizeSatelliteOpacity(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_SATELLITE_OPACITY);
  return Number(clamp(num, 0.1, 1).toFixed(2));
}

export function normalizeSatelliteSimplification(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_SATELLITE_SIMPLIFICATION);
  return Math.round(clamp(num, 0, 100) / 5) * 5;
}

/**
 * Normalizes color bands value:
 * - `3..16` = discrete posterized bands
 * - `0` or `>= 17` = continuous smooth shading (stored canonically as 17)
 */
export function normalizeSatelliteColorBands(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_SATELLITE_COLOR_BANDS);
  const rounded = Math.round(num);
  if (rounded <= 0 || rounded >= SMOOTH_SATELLITE_COLOR_BANDS) {
    return SMOOTH_SATELLITE_COLOR_BANDS;
  }
  return clamp(rounded, MIN_SATELLITE_COLOR_BANDS, MAX_SATELLITE_COLOR_BANDS);
}

export function normalizeSatelliteSaturation(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_SATELLITE_SATURATION);
  return Number(clamp(num, 0, 1.5).toFixed(2));
}

function resolveSatelliteTileUrl(source: SatelliteImagerySource): string {
  const routeSegment =
    source === "cloudless"
      ? "cloudless"
      : source === "google"
        ? "google"
        : source === "mapbox"
          ? "mapbox"
          : "imagery";
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/satellite/${routeSegment}/{z}/{x}/{y}.jpg`;
  }
  return `/api/satellite/${routeSegment}/{z}/{x}/{y}.jpg`;
}

function parseProtocolTileUrl(url: string): {
  z: number;
  x: number;
  y: number;
  params: URLSearchParams;
} {
  const stripped = url.replace(/^[a-z0-9-]+:\/\//i, "");
  const [pathPart, queryPart = ""] = stripped.split("?");
  const [zStr, xStr, yStr] = pathPart.split("/");
  return {
    z: Number.parseInt(zStr ?? "0", 10),
    x: Number.parseInt(xStr ?? "0", 10),
    y: Number.parseInt(yStr ?? "0", 10),
    params: new URLSearchParams(queryPart),
  };
}

async function fetchRawSatelliteTile(
  url: string,
  abortController: AbortController,
): Promise<CachedRawSatelliteTile> {
  if (abortController.signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  const cached = lruGet(rawTileCache, url);
  if (cached) {
    return cached;
  }

  let promise = inFlightRawTiles.get(url);
  if (!promise) {
    promise = (async () => {
      const response = await fetch(url);
      if (!response.ok) {
        if (url.includes("/api/satellite/google/")) {
          if (response.status === 429) {
            if (typeof window !== "undefined") {
              window.dispatchEvent(new CustomEvent("gmp-quota-exceeded"));
            }
          } else {
            try {
              const errData = (await response.clone().json()) as {
                error?: { status?: string };
              };
              if (errData?.error?.status === "RESOURCE_EXHAUSTED") {
                if (typeof window !== "undefined") {
                  window.dispatchEvent(new CustomEvent("gmp-quota-exceeded"));
                }
              }
            } catch {
              // Ignore non-JSON error bodies.
            }
          }
        }
        throw new Error(`Satellite tile fetch failed (${response.status})`);
      }
      const buffer = await response.arrayBuffer();
      const cacheControl = response.headers.get("Cache-Control") ?? undefined;
      const entry: CachedRawSatelliteTile = {
        buffer,
        cacheControl,
        expires: response.headers.get("Expires") ?? undefined,
      };
      if (!cacheControl?.toLowerCase().includes("no-store")) {
        lruSet(rawTileCache, url, entry, RAW_TILE_CACHE_LIMIT);
      }
      return entry;
    })().finally(() => {
      inFlightRawTiles.delete(url);
    });
    inFlightRawTiles.set(url, promise);
  }

  const entry = await promise;
  if (abortController.signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  return entry;
}

async function decodeBufferToImageData(
  buffer: ArrayBuffer,
  crop?: {
    srcXFrac: number;
    srcYFrac: number;
    srcSpanFrac: number;
    targetWidth: number;
    targetHeight: number;
  },
): Promise<ImageData> {
  const blob = new Blob([buffer], { type: "image/jpeg" });
  const bitmap = await createImageBitmap(blob);
  try {
    const outW = crop ? crop.targetWidth : bitmap.width;
    const outH = crop ? crop.targetHeight : bitmap.height;
    const sx = crop ? crop.srcXFrac * bitmap.width : 0;
    const sy = crop ? crop.srcYFrac * bitmap.height : 0;
    const sw = crop ? crop.srcSpanFrac * bitmap.width : bitmap.width;
    const sh = crop ? crop.srcSpanFrac * bitmap.height : bitmap.height;

    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(outW, outH);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("Unable to initialize 2D OffscreenCanvas");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, outW, outH);
      return ctx.getImageData(0, 0, outW, outH);
    }
    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Unable to initialize 2D canvas");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, outW, outH);
    return ctx.getImageData(0, 0, outW, outH);
  } finally {
    bitmap.close();
  }
}

async function encodeImageDataToPngBuffer(
  imageData: ImageData,
): Promise<ArrayBuffer> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(imageData.width, imageData.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Unable to initialize OffscreenCanvas for PNG");
    ctx.putImageData(imageData, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return blob.arrayBuffer();
  }
  const canvas = document.createElement("canvas");
  canvas.width = imageData.width;
  canvas.height = imageData.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Unable to initialize canvas for PNG");
  ctx.putImageData(imageData, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("Failed to encode satellite PNG"));
    }, "image/png");
  });
  return blob.arrayBuffer();
}

/**
 * Edge-clamped separable box blur on RGB channels (2 passes ≈ Gaussian).
 * Clamping at tile borders avoids dark/transparent seams between adjacent tiles.
 */
function boxBlurRgbClamped(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
): void {
  if (radius <= 0) return;

  const temp = new Uint8ClampedArray(src.length);
  const windowSize = radius * 2 + 1;
  const invWindow = 1 / windowSize;

  for (let pass = 0; pass < 2; pass += 1) {
    // Horizontal pass: src -> temp
    for (let y = 0; y < height; y += 1) {
      const rowOffset = y * width * 4;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;

      for (let dx = -radius; dx <= radius; dx += 1) {
        const cx = clamp(dx, 0, width - 1);
        const idx = rowOffset + cx * 4;
        sumR += src[idx];
        sumG += src[idx + 1];
        sumB += src[idx + 2];
      }

      for (let x = 0; x < width; x += 1) {
        const outIdx = rowOffset + x * 4;
        temp[outIdx] = Math.round(sumR * invWindow);
        temp[outIdx + 1] = Math.round(sumG * invWindow);
        temp[outIdx + 2] = Math.round(sumB * invWindow);
        temp[outIdx + 3] = 255;

        const removeX = clamp(x - radius, 0, width - 1);
        const addX = clamp(x + radius + 1, 0, width - 1);
        const removeIdx = rowOffset + removeX * 4;
        const addIdx = rowOffset + addX * 4;
        sumR += src[addIdx] - src[removeIdx];
        sumG += src[addIdx + 1] - src[removeIdx + 1];
        sumB += src[addIdx + 2] - src[removeIdx + 2];
      }
    }

    // Vertical pass: temp -> src
    for (let x = 0; x < width; x += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;

      for (let dy = -radius; dy <= radius; dy += 1) {
        const cy = clamp(dy, 0, height - 1);
        const idx = (cy * width + x) * 4;
        sumR += temp[idx];
        sumG += temp[idx + 1];
        sumB += temp[idx + 2];
      }

      for (let y = 0; y < height; y += 1) {
        const outIdx = (y * width + x) * 4;
        src[outIdx] = Math.round(sumR * invWindow);
        src[outIdx + 1] = Math.round(sumG * invWindow);
        src[outIdx + 2] = Math.round(sumB * invWindow);
        src[outIdx + 3] = 255;

        const removeY = clamp(y - radius, 0, height - 1);
        const addY = clamp(y + radius + 1, 0, height - 1);
        const removeIdx = (removeY * width + x) * 4;
        const addIdx = (addY * width + x) * 4;
        sumR += temp[addIdx] - temp[removeIdx];
        sumG += temp[addIdx + 1] - temp[removeIdx + 1];
        sumB += temp[addIdx + 2] - temp[removeIdx + 2];
      }
    }
  }
}

/**
 * Edge-clamped 2-pass separable box blur on a single-channel Float32Array
 * (used to extract local high-frequency detail from High-Res luminance
 * without amplifying seasonal brightness jumps across satellite seams).
 */
function boxBlurScalarClamped(
  src: Float32Array,
  width: number,
  height: number,
  radius: number,
): Float32Array {
  const out = new Float32Array(src);
  if (radius <= 0) return out;

  const temp = new Float32Array(src.length);
  const invWindow = 1 / (radius * 2 + 1);

  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = 0; y < height; y += 1) {
      const rowOffset = y * width;
      let sum = 0;
      for (let dx = -radius; dx <= radius; dx += 1) {
        sum += out[rowOffset + clamp(dx, 0, width - 1)];
      }
      for (let x = 0; x < width; x += 1) {
        temp[rowOffset + x] = sum * invWindow;
        const removeX = clamp(x - radius, 0, width - 1);
        const addX = clamp(x + radius + 1, 0, width - 1);
        sum += out[rowOffset + addX] - out[rowOffset + removeX];
      }
    }

    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let dy = -radius; dy <= radius; dy += 1) {
        sum += temp[clamp(dy, 0, height - 1) * width + x];
      }
      for (let y = 0; y < height; y += 1) {
        out[y * width + x] = sum * invWindow;
        const removeY = clamp(y - radius, 0, height - 1);
        const addY = clamp(y + radius + 1, 0, height - 1);
        sum += temp[addY * width + x] - temp[removeY * width + x];
      }
    }
  }

  return out;
}

/**
 * Precomputed global tone-lift LUT (gamma 0.62) calibrated for Sentinel-2
 * Cloudless surface reflectance. Raw Sentinel-2 forests sit around 0.10..0.18
 * luminance (half as bright as Esri aerial imagery), which otherwise collapses
 * entire forested mountain ranges into a single flat dark-green palette band.
 * Being a deterministic global per-pixel curve, it introduces zero tile seams.
 */
const CLOUDLESS_LIFT_LUT = new Uint8Array(256);
for (let v = 0; v < 256; v += 1) {
  CLOUDLESS_LIFT_LUT[v] = Math.round(Math.pow(v / 255, 0.62) * 255);
}

function liftCloudlessImageData(imageData: ImageData): void {
  const data = imageData.data;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = CLOUDLESS_LIFT_LUT[data[i]];
    data[i + 1] = CLOUDLESS_LIFT_LUT[data[i + 1]];
    data[i + 2] = CLOUDLESS_LIFT_LUT[data[i + 2]];
    data[i + 3] = 255;
  }
}

/**
 * Zoom-adaptive High-Res local luminance detail weight when harmonizing with
 * Sentinel-2 Cloudless. Enabled across regional and close zooms (z >= 7) so
 * mountain ridges, valleys, conifer vs. hardwood stands, and clearings keep
 * crisp tonal structure while seasonal patchwork seams stay eliminated.
 */
function resolveSeamlessDetailWeight(z: number): number {
  if (z <= 6) return 0;
  if (z === 7) return 0.35;
  if (z === 8) return 0.55;
  if (z === 9) return 0.78;
  if (z === 10) return 0.95;
  if (z === 11) return 1.08;
  return 1.18;
}

/**
 * Transfers single-season chrominance and tone-lifted regional brightness from
 * an aligned Sentinel-2 Cloudless reference tile onto a High-Res tile while
 * injecting the High-Res tile's local multiplicative luminance texture
 * (`hrLum / hrLowLum`). Multiplicative ratio normalization ensures both dark
 * leaf-on and bright leaf-off areas contribute identical terrain/canopy
 * contrast, while unmatched chroma-jump damping suppresses residual outlines
 * along rectangular aerial-survey mosaic borders.
 * Mutates `hrImageData` in place.
 */
function harmonizeHighResWithCloudless(
  hrImageData: ImageData,
  clImageData: ImageData,
  detailWeight: number,
  z: number,
): void {
  const hr = hrImageData.data;
  const cl = clImageData.data;
  const width = hrImageData.width;
  const height = hrImageData.height;
  const pixelCount = width * height;

  if (detailWeight <= 0) {
    for (let i = 0; i < hr.length; i += 4) {
      hr[i] = CLOUDLESS_LIFT_LUT[cl[i]];
      hr[i + 1] = CLOUDLESS_LIFT_LUT[cl[i + 1]];
      hr[i + 2] = CLOUDLESS_LIFT_LUT[cl[i + 2]];
      hr[i + 3] = 255;
    }
    return;
  }

  const hrLum = new Float32Array(pixelCount);
  const hrExG = new Float32Array(pixelCount);
  const clExG = new Float32Array(pixelCount);

  for (let p = 0; p < pixelCount; p += 1) {
    const idx = p * 4;
    const hrR = hr[idx];
    const hrG = hr[idx + 1];
    const hrB = hr[idx + 2];
    hrLum[p] = 0.2126 * hrR + 0.7152 * hrG + 0.0722 * hrB;
    hrExG[p] = (2 * hrG - hrR - hrB) / (hrR + hrG + hrB + 1);

    const clR = CLOUDLESS_LIFT_LUT[cl[idx]];
    const clG = CLOUDLESS_LIFT_LUT[cl[idx + 1]];
    const clB = CLOUDLESS_LIFT_LUT[cl[idx + 2]];
    clExG[p] = (2 * clG - clR - clB) / (clR + clG + clB + 1);
  }

  const blurRadius = z >= 14 ? 5 : 4;
  const hrLowLum = boxBlurScalarClamped(hrLum, width, height, blurRadius);
  const hrLowExG = boxBlurScalarClamped(hrExG, width, height, blurRadius);
  const clLowExG = boxBlurScalarClamped(clExG, width, height, blurRadius);

  for (let p = 0; p < pixelCount; p += 1) {
    const idx = p * 4;

    // Multiplicative local contrast ratio is invariant to leaf-off vs. leaf-on
    // exposure jumps across aerial survey polygons.
    const rawRatio = hrLum[p] / Math.max(hrLowLum[p], 14);
    const deltaRatio = Math.tanh((rawRatio - 1) / 0.48) * 0.48;

    // Damp detail injection right on sharp aerial-survey color borders where
    // High-Res vegetation color jumps abruptly while Cloudless is continuous.
    const hrJump = Math.abs(hrExG[p] - hrLowExG[p]);
    const clJump = Math.abs(clExG[p] - clLowExG[p]);
    const unmatchedJump = Math.max(0, hrJump - clJump * 1.35);
    const seamDamp = 1 - smoothstep(0.045, 0.13, unmatchedJump);

    const scaleFactor = clamp(
      1 + deltaRatio * detailWeight * seamDamp,
      0.52,
      1.68,
    );

    const clR = CLOUDLESS_LIFT_LUT[cl[idx]];
    const clG = CLOUDLESS_LIFT_LUT[cl[idx + 1]];
    const clB = CLOUDLESS_LIFT_LUT[cl[idx + 2]];
    const clY = 0.2126 * clR + 0.7152 * clG + 0.0722 * clB;
    const targetY = clamp(clY * scaleFactor, 0, 255);

    if (clY > 6) {
      const ratio = clamp(targetY / clY, 0.45, 1.5);
      const residualY = targetY - clY * ratio;
      hr[idx] = clamp(Math.round(clR * ratio + residualY), 0, 255);
      hr[idx + 1] = clamp(Math.round(clG * ratio + residualY), 0, 255);
      hr[idx + 2] = clamp(Math.round(clB * ratio + residualY), 0, 255);
    } else {
      const delta = targetY - clY;
      hr[idx] = clamp(Math.round(clR + delta), 0, 255);
      hr[idx + 1] = clamp(Math.round(clG + delta), 0, 255);
      hr[idx + 2] = clamp(Math.round(clB + delta), 0, 255);
    }
    hr[idx + 3] = 255;
  }
}

function rgbToHsl(
  r255: number,
  g255: number,
  b255: number,
): [number, number, number] {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  const d = max - min;

  if (d < 1e-5) {
    return [0, 0, l];
  }

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) {
    h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  } else if (max === g) {
    h = ((b - r) / d + 2) / 6;
  } else {
    h = ((r - g) / d + 4) / 6;
  }
  return [h, s, l];
}

function hueToChannel(p: number, q: number, tInput: number): number {
  let t = tInput;
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

function hslToRgb(
  h: number,
  s: number,
  l: number,
): [number, number, number] {
  if (s <= 1e-5) {
    const v = Math.round(clamp(l, 0, 1) * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(clamp(hueToChannel(p, q, h + 1 / 3), 0, 1) * 255),
    Math.round(clamp(hueToChannel(p, q, h), 0, 1) * 255),
    Math.round(clamp(hueToChannel(p, q, h - 1 / 3), 0, 1) * 255),
  ];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function quantizeUnit(value: number, steps: number): number {
  if (steps <= 1) return value;
  const maxIdx = steps - 1;
  return Math.round(clamp(value, 0, 1) * maxIdx) / maxIdx;
}

/**
 * Curated print-friendly cartographic land-cover palette anchors (RGB 0..255).
 * Designed to separate dense conifer forests, lighter broadleaf/alpine trees,
 * open meadows/scrub, exposed dark & light granite peaks, scree/sand, and snow.
 */
const PALETTE_DEEP_FOREST: [number, number, number] = [56, 94, 65];
const PALETTE_WOODLAND: [number, number, number] = [94, 134, 86];
const PALETTE_MEADOW: [number, number, number] = [156, 174, 118];
const PALETTE_DARK_ROCK: [number, number, number] = [124, 122, 116];
const PALETTE_GRANITE: [number, number, number] = [184, 180, 170];
const PALETTE_WARM_SCREE: [number, number, number] = [198, 174, 141];
const PALETTE_SNOW: [number, number, number] = [238, 240, 236];
const PALETTE_WATER_FALLBACK: [number, number, number] = [108, 142, 162];

/**
 * Classifies a smoothed satellite RGB pixel into soft land-cover weights and
 * remaps it to the curated cartographic palette while preserving gentle tonal
 * variety within forests and across exposed rock/granite formations.
 */
function mapPixelToCartographicPalette(
  r: number,
  g: number,
  b: number,
  bands: number,
): [number, number, number] {
  const [h, s, rawL] = rgbToHsl(r, g, b);
  const hueDeg = h * 360;

  // Lift harsh mountain shadows so north-facing slopes still read as forest/rock
  // rather than near-black photographic shadows.
  const l = Math.pow(clamp(rawL, 0, 1), 0.82);

  // Normalized spectral indices for vegetation, warmth, and blue-water cues.
  const sum = r + g + b + 1;
  const exG = (2 * g - r - b) / sum; // positive for foliage/trees
  const redMinusBlue = (r - b) / sum;
  const blueDominance = (b - r) / sum;

  // Vegetation membership: captures deep dark conifers (low L, modest exG) as well
  // as bright deciduous trees and grassy slopes.
  const greenHueMask =
    smoothstep(48, 76, hueDeg) * (1 - smoothstep(155, 195, hueDeg));
  const vegCue =
    smoothstep(0.005, 0.085, exG) * 0.75 +
    greenHueMask * smoothstep(0.06, 0.18, s) * 0.45;
  const isVegetation = clamp(vegCue, 0, 1) * (1 - smoothstep(0.72, 0.86, l));

  // Split vegetation into deep conifer forest, mid woodland, and bright meadow/brush.
  const wDeepForest = isVegetation * (1 - smoothstep(0.24, 0.44, l));
  const wWoodland =
    isVegetation *
    smoothstep(0.22, 0.4, l) *
    (1 - smoothstep(0.48, 0.66, l));
  const wMeadow = isVegetation * smoothstep(0.45, 0.64, l);

  // Non-vegetation surfaces: snow, granite rock, dark cliff/basalt, warm scree/earth, water.
  const nonVeg = 1 - isVegetation;

  const wSnow =
    nonVeg * smoothstep(0.76, 0.88, l) * (1 - smoothstep(0.14, 0.28, s));

  const blueHueMask =
    smoothstep(180, 200, hueDeg) * (1 - smoothstep(240, 265, hueDeg));
  const wWater =
    nonVeg *
    (1 - wSnow) *
    blueHueMask *
    smoothstep(0.04, 0.14, blueDominance) *
    (1 - smoothstep(0.5, 0.72, l));

  const nonVegLand = Math.max(0, nonVeg - wSnow - wWater);

  // Warm bare earth / sandstone / dry alpine scree vs neutral cool/light granite rock.
  const warmHueMask =
    smoothstep(12, 26, hueDeg) * (1 - smoothstep(52, 70, hueDeg));
  const wWarmScree =
    nonVegLand *
    warmHueMask *
    smoothstep(0.14, 0.3, s) *
    smoothstep(0.04, 0.14, redMinusBlue);

  const rockBudget = Math.max(0, nonVegLand - wWarmScree);
  const wDarkRock = rockBudget * (1 - smoothstep(0.36, 0.56, l));
  const wGranite = rockBudget * smoothstep(0.36, 0.56, l);

  const totalW =
    wDeepForest +
    wWoodland +
    wMeadow +
    wDarkRock +
    wGranite +
    wWarmScree +
    wSnow +
    wWater;

  let outR = PALETTE_GRANITE[0];
  let outG = PALETTE_GRANITE[1];
  let outB = PALETTE_GRANITE[2];

  if (totalW > 1e-4) {
    const inv = 1 / totalW;
    outR =
      (wDeepForest * PALETTE_DEEP_FOREST[0] +
        wWoodland * PALETTE_WOODLAND[0] +
        wMeadow * PALETTE_MEADOW[0] +
        wDarkRock * PALETTE_DARK_ROCK[0] +
        wGranite * PALETTE_GRANITE[0] +
        wWarmScree * PALETTE_WARM_SCREE[0] +
        wSnow * PALETTE_SNOW[0] +
        wWater * PALETTE_WATER_FALLBACK[0]) *
      inv;
    outG =
      (wDeepForest * PALETTE_DEEP_FOREST[1] +
        wWoodland * PALETTE_WOODLAND[1] +
        wMeadow * PALETTE_MEADOW[1] +
        wDarkRock * PALETTE_DARK_ROCK[1] +
        wGranite * PALETTE_GRANITE[1] +
        wWarmScree * PALETTE_WARM_SCREE[1] +
        wSnow * PALETTE_SNOW[1] +
        wWater * PALETTE_WATER_FALLBACK[1]) *
      inv;
    outB =
      (wDeepForest * PALETTE_DEEP_FOREST[2] +
        wWoodland * PALETTE_WOODLAND[2] +
        wMeadow * PALETTE_MEADOW[2] +
        wDarkRock * PALETTE_DARK_ROCK[2] +
        wGranite * PALETTE_GRANITE[2] +
        wWarmScree * PALETTE_WARM_SCREE[2] +
        wSnow * PALETTE_SNOW[2] +
        wWater * PALETTE_WATER_FALLBACK[2]) *
      inv;
  }

  // Carry subtle tonal nuance from local brightness so canopies & rock faces
  // retain rich natural variation within each surface class.
  const [outH, outS, outL] = rgbToHsl(outR, outG, outB);
  let refinedL = clamp(outL + (l - 0.48) * 0.16, 0.14, 0.94);
  let refinedH = outH;
  let refinedS = outS;

  if (bands < SMOOTH_SATELLITE_COLOR_BANDS) {
    refinedL = 0.16 + quantizeUnit((refinedL - 0.16) / 0.78, bands) * 0.78;
    const hueSteps = Math.max(6, Math.round(bands * 1.4));
    refinedH = Math.round(refinedH * hueSteps) / hueSteps;
    const satSteps = Math.max(3, Math.round(bands * 0.55));
    refinedS = quantizeUnit(refinedS, satSteps);
  }

  return hslToRgb(refinedH, refinedS, refinedL);
}

/**
 * Processes a smoothed satellite pixel in Natural mode: gently lifts harsh
 * dark mountain shadows for print legibility and optionally posterizes into
 * perceptual HSL color bands without RGB channel fringe artifacts.
 */
function mapPixelNatural(
  r: number,
  g: number,
  b: number,
  bands: number,
): [number, number, number] {
  const [h, s, rawL] = rgbToHsl(r, g, b);
  // Subtle shadow lift so shadowed forests keep their green tint under hillshade.
  let outL = clamp(0.06 + Math.pow(clamp(rawL, 0, 1), 0.88) * 0.9, 0.06, 0.96);
  let outH = h;
  let outS = s;

  if (bands < SMOOTH_SATELLITE_COLOR_BANDS) {
    outL = 0.08 + quantizeUnit((outL - 0.08) / 0.86, bands) * 0.86;
    const hueSteps = Math.max(8, Math.round(bands * 1.6));
    outH = Math.round(outH * hueSteps) / hueSteps;
    const satSteps = Math.max(3, Math.round(bands * 0.6));
    outS = quantizeUnit(outS, satSteps);
  }

  return hslToRgb(outH, outS, outL);
}

function processSatelliteImageData(
  imageData: ImageData,
  mode: SatelliteColorMode,
  simplification: number,
  bands: number,
): void {
  const pixels = imageData.data;

  // Map 0..100 simplification to 0..8 px 2-pass Gaussian-like smoothing radius.
  const blurRadius =
    simplification <= 0
      ? 0
      : Math.max(1, Math.round((simplification / 100) * 8));

  if (blurRadius > 0) {
    boxBlurRgbClamped(pixels, imageData.width, imageData.height, blurRadius);
  }

  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];

    const [outR, outG, outB] =
      mode === "classified"
        ? mapPixelToCartographicPalette(r, g, b, bands)
        : mapPixelNatural(r, g, b, bands);

    pixels[i] = outR;
    pixels[i + 1] = outG;
    pixels[i + 2] = outB;
    pixels[i + 3] = 255;
  }
}

function ensureSatelliteProtocol(): void {
  if (protocolRegistered) return;
  protocolRegistered = true;

  maplibregl.addProtocol(
    SATELLITE_PROTOCOL_ID,
    async (request, abortController) => {
      const { z, x, y, params } = parseProtocolTileUrl(request.url);
      const source = normalizeSatelliteImagerySource(params.get("src"));
      const mode = normalizeSatelliteColorMode(params.get("mode"));
      const simplification = normalizeSatelliteSimplification(
        params.get("simp"),
      );
      const bands = normalizeSatelliteColorBands(params.get("bands"));
      const seamlessParam = params.get("seamless");
      const seamlessColor =
        source === "highres" &&
        (seamlessParam === null
          ? DEFAULT_SATELLITE_SEAMLESS_COLOR
          : seamlessParam !== "0" && seamlessParam !== "false");

      const isRawNaturalPassThrough =
        mode === "natural" &&
        simplification === 0 &&
        bands >= SMOOTH_SATELLITE_COLOR_BANDS;

      const detailWeight = seamlessColor ? resolveSeamlessDetailWeight(z) : 1;

      const buildTileUrl = (
        src: SatelliteImagerySource,
        tz: number,
        tx: number,
        ty: number,
      ) =>
        resolveSatelliteTileUrl(src)
          .replace("{z}", String(tz))
          .replace("{x}", String(tx))
          .replace("{y}", String(ty));

      const rawUrl = buildTileUrl(source, z, x, y);
      const processedKey = `${rawUrl}|${mode}|${simplification}|${bands}|${seamlessColor ? 1 : 0}`;
      const cachedProcessed = lruGet(processedTileCache, processedKey);
      if (cachedProcessed) {
        return {
          data: cachedProcessed.slice(0),
        };
      }

      // Global overview zooms (z <= 6) with seamless color match enabled:
      // use tone-lifted Sentinel-2 Cloudless directly with a single tile fetch.
      if (seamlessColor && detailWeight <= 0) {
        const cloudlessUrl = buildTileUrl("cloudless", z, x, y);
        let baseTile: CachedRawSatelliteTile;
        let usedCloudless = true;
        try {
          baseTile = await fetchRawSatelliteTile(cloudlessUrl, abortController);
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            throw err;
          }
          usedCloudless = false;
          baseTile = await fetchRawSatelliteTile(rawUrl, abortController);
        }
        if (abortController.signal.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        if (isRawNaturalPassThrough && !usedCloudless) {
          return {
            data: baseTile.buffer.slice(0),
            cacheControl: baseTile.cacheControl,
            expires: baseTile.expires,
          };
        }
        const imageData = await decodeBufferToImageData(baseTile.buffer);
        if (abortController.signal.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        if (usedCloudless) {
          liftCloudlessImageData(imageData);
        }
        if (!isRawNaturalPassThrough) {
          processSatelliteImageData(imageData, mode, simplification, bands);
        }
        const encodedPng = await encodeImageDataToPngBuffer(imageData);
        lruSet(
          processedTileCache,
          processedKey,
          encodedPng,
          PROCESSED_TILE_CACHE_LIMIT,
        );
        return {
          data: encodedPng.slice(0),
          cacheControl: baseTile.cacheControl,
          expires: baseTile.expires,
        };
      }

      // Standard path (or z >= 7 seamless pansharpening).
      let cloudlessRefPromise: Promise<CachedRawSatelliteTile | null> | null =
        null;
      let clCrop: {
        srcXFrac: number;
        srcYFrac: number;
        srcSpanFrac: number;
      } | null = null;

      if (seamlessColor) {
        const clZ = Math.min(z, SATELLITE_CLOUDLESS_MAX_ZOOM);
        const dz = z - clZ;
        const scale = 1 << dz;
        const clX = Math.floor(x / scale);
        const clY = Math.floor(y / scale);
        clCrop = {
          srcXFrac: (x - clX * scale) / scale,
          srcYFrac: (y - clY * scale) / scale,
          srcSpanFrac: 1 / scale,
        };
        const cloudlessUrl = buildTileUrl("cloudless", clZ, clX, clY);
        // Never allow this concurrent helper promise to reject on its own;
        // if rawTile rejects first (e.g. due to abort), rethrowing here would
        // surface as an unhandled "Aborted" promise rejection.
        cloudlessRefPromise = fetchRawSatelliteTile(
          cloudlessUrl,
          abortController,
        ).catch(() => null);
      }

      const rawTile = await fetchRawSatelliteTile(rawUrl, abortController);
      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      const cloudlessTile = cloudlessRefPromise
        ? await cloudlessRefPromise
        : null;
      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      // Fast pass-through for untouched full-resolution natural High-Res imagery
      // when seamless harmonization is disabled (or unavailable).
      if (isRawNaturalPassThrough && !cloudlessTile && source !== "cloudless") {
        return {
          data: rawTile.buffer.slice(0),
          cacheControl: rawTile.cacheControl,
          expires: rawTile.expires,
        };
      }

      const imageData = await decodeBufferToImageData(rawTile.buffer);
      if (abortController.signal.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }

      if (cloudlessTile && clCrop) {
        const clImageData = await decodeBufferToImageData(
          cloudlessTile.buffer,
          {
            ...clCrop,
            targetWidth: imageData.width,
            targetHeight: imageData.height,
          },
        );
        if (abortController.signal.aborted) {
          throw new DOMException("Aborted", "AbortError");
        }
        harmonizeHighResWithCloudless(imageData, clImageData, detailWeight, z);
      } else if (source === "cloudless") {
        liftCloudlessImageData(imageData);
      }

      if (!isRawNaturalPassThrough) {
        processSatelliteImageData(imageData, mode, simplification, bands);
      }

      const encodedPng = await encodeImageDataToPngBuffer(imageData);
      lruSet(
        processedTileCache,
        processedKey,
        encodedPng,
        PROCESSED_TILE_CACHE_LIMIT,
      );

      return {
        data: encodedPng.slice(0),
        cacheControl: rawTile.cacheControl,
        expires: rawTile.expires,
      };
    },
  );
}

export function getSatelliteTileUrl(
  source: SatelliteImagerySource = DEFAULT_SATELLITE_IMAGERY_SOURCE,
  mode: SatelliteColorMode = DEFAULT_SATELLITE_COLOR_MODE,
  simplification = Number(DEFAULT_SATELLITE_SIMPLIFICATION),
  colorBands = Number(DEFAULT_SATELLITE_COLOR_BANDS),
  seamlessColor = DEFAULT_SATELLITE_SEAMLESS_COLOR,
): string {
  ensureSatelliteProtocol();
  const safeSource = normalizeSatelliteImagerySource(source);
  const safeMode = normalizeSatelliteColorMode(mode);
  const safeSimp = normalizeSatelliteSimplification(simplification);
  const safeBands = normalizeSatelliteColorBands(colorBands);
  const safeSeamless = Boolean(seamlessColor);
  return `${SATELLITE_PROTOCOL_ID}://{z}/{x}/{y}?src=${safeSource}&mode=${safeMode}&simp=${safeSimp}&bands=${safeBands}&seamless=${safeSeamless ? 1 : 0}`;
}
