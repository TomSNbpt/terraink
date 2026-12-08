import type { Coordinate } from "@/shared/geo/types";
import type { ElevationDataSource } from "@/features/poster/domain/elevationProfile";

export interface ResolvedElevationResult {
  segments: Coordinate[][];
  source: ElevationDataSource;
}

const TERRARIUM_FALLBACK_URL =
  "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

const MAX_TILES_PER_ROUTE = 48;
const TILE_FETCH_CONCURRENCY = 8;

interface DecodedTile {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

const decodedTileCache = new Map<string, DecodedTile>();
const inFlightTileDecodes = new Map<string, Promise<DecodedTile | null>>();
const routeElevationCache = new Map<string, ResolvedElevationResult>();
const inFlightRouteResolves = new Map<string, Promise<ResolvedElevationResult>>();

function resolveTerrariumTileUrl(z: number, x: number, y: number): string {
  const template =
    typeof window !== "undefined" && window.location?.origin
      ? `${window.location.origin}/api/elevation/terrarium/{z}/{x}/{y}.png`
      : TERRARIUM_FALLBACK_URL;
  return template
    .replace("{z}", String(z))
    .replace("{x}", String(x))
    .replace("{y}", String(y));
}

/**
 * Checks whether a GPX route already carries valid, non-constant `<ele>` tags.
 */
export function hasRouteElevationData(segments: Coordinate[][]): boolean {
  let total = 0;
  let withEle = 0;
  let minEle = Infinity;
  let maxEle = -Infinity;

  for (const seg of segments) {
    for (const pt of seg) {
      total += 1;
      if (typeof pt.ele === "number" && Number.isFinite(pt.ele)) {
        withEle += 1;
        if (pt.ele < minEle) minEle = pt.ele;
        if (pt.ele > maxEle) maxEle = pt.ele;
      }
    }
  }

  if (total < 2 || withEle < total * 0.5) return false;
  // Reject flat placeholder GPX exports where every point has <ele>0</ele>
  if (maxEle - minEle < 0.25 && Math.abs(minEle) < 0.25) return false;
  return true;
}

export function getRouteElevationSignature(segments: Coordinate[][]): string {
  let count = 0;
  let first: Coordinate | null = null;
  let last: Coordinate | null = null;
  let eleChecksum = 0;

  for (const seg of segments) {
    for (const pt of seg) {
      if (!first) first = pt;
      last = pt;
      count += 1;
      if (typeof pt.ele === "number" && Number.isFinite(pt.ele)) {
        eleChecksum += Math.round(pt.ele);
      }
    }
  }

  if (!first || !last) return "empty";
  const midSeg = segments[Math.floor(segments.length / 2)] ?? [];
  const mid = midSeg[Math.floor(midSeg.length / 2)] ?? first;
  return `${count}:${first.lat.toFixed(5)},${first.lon.toFixed(5)}:${mid.lat.toFixed(5)},${mid.lon.toFixed(5)}:${last.lat.toFixed(5)},${last.lon.toFixed(5)}:${eleChecksum}`;
}

export function getCachedElevationResult(
  segments: Coordinate[][],
): ResolvedElevationResult | null {
  if (hasRouteElevationData(segments)) {
    return { segments, source: "gpx" };
  }
  const sig = getRouteElevationSignature(segments);
  return routeElevationCache.get(sig) ?? null;
}

function latLonToTileFloat(
  lat: number,
  lon: number,
  zoom: number,
): { xFloat: number; yFloat: number; tx: number; ty: number } {
  const n = 1 << zoom;
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const xFloat = ((lon + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const yFloat =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tx = Math.max(0, Math.min(n - 1, Math.floor(xFloat)));
  const ty = Math.max(0, Math.min(n - 1, Math.floor(yFloat)));
  return { xFloat, yFloat, tx, ty };
}

function chooseDemZoom(segments: Coordinate[][]): number {
  for (const zoom of [13, 12, 11, 10]) {
    const tiles = new Set<string>();
    for (const seg of segments) {
      for (const pt of seg) {
        const { tx, ty } = latLonToTileFloat(pt.lat, pt.lon, zoom);
        tiles.add(`${tx}/${ty}`);
        if (tiles.size > MAX_TILES_PER_ROUTE) break;
      }
      if (tiles.size > MAX_TILES_PER_ROUTE) break;
    }
    if (tiles.size <= MAX_TILES_PER_ROUTE) {
      return zoom;
    }
  }
  return 10;
}

async function decodeTerrariumBlob(blob: Blob): Promise<DecodedTile> {
  const bitmap = await createImageBitmap(blob);
  try {
    const { width, height } = bitmap;
    if (typeof OffscreenCanvas !== "undefined") {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0);
        const img = ctx.getImageData(0, 0, width, height);
        return { width, height, data: img.data };
      }
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Could not create 2D canvas context for DEM elevation sampling.");
    }
    ctx.drawImage(bitmap, 0, 0);
    const img = ctx.getImageData(0, 0, width, height);
    return { width, height, data: img.data };
  } finally {
    bitmap.close();
  }
}

async function loadDecodedTerrariumTile(
  z: number,
  x: number,
  y: number,
): Promise<DecodedTile | null> {
  const key = `${z}/${x}/${y}`;
  const cached = decodedTileCache.get(key);
  if (cached) return cached;

  let pending = inFlightTileDecodes.get(key);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetch(resolveTerrariumTileUrl(z, x, y));
        if (!res.ok) return null;
        const blob = await res.blob();
        const decoded = await decodeTerrariumBlob(blob);
        if (decodedTileCache.size > 240) {
          const firstKey = decodedTileCache.keys().next().value;
          if (firstKey) decodedTileCache.delete(firstKey);
        }
        decodedTileCache.set(key, decoded);
        return decoded;
      } catch {
        return null;
      } finally {
        inFlightTileDecodes.delete(key);
      }
    })();
    inFlightTileDecodes.set(key, pending);
  }

  return pending;
}

function sampleTileElevationMeters(
  tile: DecodedTile,
  xFloat: number,
  yFloat: number,
  tx: number,
  ty: number,
): number {
  const px = Math.min(tile.width - 1.001, Math.max(0, (xFloat - tx) * tile.width));
  const py = Math.min(tile.height - 1.001, Math.max(0, (yFloat - ty) * tile.height));
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const fx = px - x0;
  const fy = py - y0;

  const getEle = (x: number, y: number): number => {
    const idx = (y * tile.width + x) * 4;
    return (
      tile.data[idx]! * 256 +
      tile.data[idx + 1]! +
      tile.data[idx + 2]! / 256 -
      32768
    );
  };

  const e00 = getEle(x0, y0);
  const e10 = getEle(x0 + 1, y0);
  const e01 = getEle(x0, y0 + 1);
  const e11 = getEle(x0 + 1, y0 + 1);

  return (e00 * (1 - fx) + e10 * fx) * (1 - fy) + (e01 * (1 - fx) + e11 * fx) * fy;
}

/**
 * Ensures route segments contain elevation values in meters, using GPX `<ele>`
 * tags when available and falling back to Terrarium DEM tiles when missing.
 */
export async function resolveSegmentsWithElevation(
  segments: Coordinate[][],
): Promise<ResolvedElevationResult> {
  if (hasRouteElevationData(segments)) {
    return { segments, source: "gpx" };
  }

  const sig = getRouteElevationSignature(segments);
  const cached = routeElevationCache.get(sig);
  if (cached) return cached;

  let pending = inFlightRouteResolves.get(sig);
  if (!pending) {
    pending = (async () => {
      const zoom = chooseDemZoom(segments);
      const tileCoords = new Map<string, { z: number; x: number; y: number }>();

      for (const seg of segments) {
        for (const pt of seg) {
          const { tx, ty } = latLonToTileFloat(pt.lat, pt.lon, zoom);
          const key = `${zoom}/${tx}/${ty}`;
          if (!tileCoords.has(key)) {
            tileCoords.set(key, { z: zoom, x: tx, y: ty });
          }
        }
      }

      const tiles = new Map<string, DecodedTile>();
      const queue = Array.from(tileCoords.entries());
      const workers = Array.from(
        { length: Math.min(TILE_FETCH_CONCURRENCY, queue.length) },
        async () => {
          while (queue.length > 0) {
            const next = queue.shift();
            if (!next) break;
            const [key, coord] = next;
            const decoded = await loadDecodedTerrariumTile(
              coord.z,
              coord.x,
              coord.y,
            );
            if (decoded) {
              tiles.set(key, decoded);
            }
          }
        },
      );
      await Promise.all(workers);

      let lastValidEle = 0;
      const enriched: Coordinate[][] = segments.map((seg) =>
        seg.map((pt) => {
          const { xFloat, yFloat, tx, ty } = latLonToTileFloat(
            pt.lat,
            pt.lon,
            zoom,
          );
          const tile = tiles.get(`${zoom}/${tx}/${ty}`);
          if (tile) {
            const ele = sampleTileElevationMeters(tile, xFloat, yFloat, tx, ty);
            if (Number.isFinite(ele) && ele > -500 && ele < 9000) {
              lastValidEle = ele;
              return { lat: pt.lat, lon: pt.lon, ele };
            }
          }
          return { lat: pt.lat, lon: pt.lon, ele: lastValidEle };
        }),
      );

      const result: ResolvedElevationResult = {
        segments: enriched,
        source: "dem",
      };
      if (routeElevationCache.size > 30) {
        const firstKey = routeElevationCache.keys().next().value;
        if (firstKey) routeElevationCache.delete(firstKey);
      }
      routeElevationCache.set(sig, result);
      return result;
    })().finally(() => {
      inFlightRouteResolves.delete(sig);
    });

    inFlightRouteResolves.set(sig, pending);
  }

  return pending;
}
