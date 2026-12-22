import zlib from "node:zlib";
import {
  listEnabledDataSources,
  validatePublicHttpsEndpointUrl,
} from "../src/db/catalog.ts";

const TILE_SIZE = 256;
const WORLD_HALF_MERCATOR = 20037508.342789244;
const MAX_UPSTREAM_TIFF_BYTES = 4 * 1024 * 1024;
const MAX_ARCGIS_JSON_BYTES = 18 * 1024 * 1024;
const BATHY_TILE_CACHE_LIMIT = 256;
const REGIONAL_CHUNK_CACHE_LIMIT = 96;
const ACTIVE_SOURCES_TTL_MS = 30_000;
const REGIONAL_COARSE_ZOOM = 10;
const REGIONAL_DETAIL_ZOOM = 12;
const FEET_TO_METERS = 0.3048;

const NOAA_GLOBAL_MOSAIC_EXPORT_URL =
  "https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_global_mosaic/ImageServer/exportImage";

interface ActiveBathySource {
  id: string;
  name: string;
  providerType: string;
  endpointUrl: string;
  bboxWest: number;
  bboxSouth: number;
  bboxEast: number;
  bboxNorth: number;
  depthUnit: string;
  minField: string;
  maxField: string;
  priority: number;
}

interface ParsedPolygonFeature {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  depthMeters: number;
  isIsland: boolean;
  rings: number[][][];
}

interface RegionalChunkResult {
  features: ParsedPolygonFeature[];
  ok: boolean;
}

const bathyPngCache = new Map<string, Buffer>();
const inFlightBathyPng = new Map<string, Promise<Buffer | null>>();
const regionalChunkCache = new Map<string, ParsedPolygonFeature[]>();
const inFlightRegionalChunk = new Map<
  string,
  Promise<RegionalChunkResult>
>();

let activeSourcesCache: {
  fetchedAt: number;
  sources: ActiveBathySource[];
} | null = null;
let inFlightActiveSources: Promise<ActiveBathySource[]> | null = null;

/**
 * Clears in-memory bathymetry tile & regional feature caches whenever a user
 * edits, toggles, adds, or deletes an elevation/bathymetry data source.
 */
export function invalidateBathymetryTileCache(): void {
  bathyPngCache.clear();
  regionalChunkCache.clear();
  activeSourcesCache = null;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(parts: Buffer[]): number {
  let c = 0xffffffff;
  for (const part of parts) {
    for (let i = 0; i < part.length; i += 1) {
      c = CRC32_TABLE[(c ^ part[i]!) & 0xff]! ^ (c >>> 8);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32([typeBuf, data]), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_IEND = makePngChunk("IEND", Buffer.alloc(0));

/**
 * Encodes a 256x256 elevation Float32Array (in meters) into a standard
 * Mapzen Terrarium RGB PNG (elev = R*256 + G + B/256 - 32768).
 */
function encodeElevationsToTerrariumPng(
  elevations: Float32Array,
  width: number,
  height: number,
): Buffer {
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type: RGB
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 3;
  const raw = Buffer.allocUnsafe(height * (stride + 1));

  for (let y = 0; y < height; y += 1) {
    const rowIn = y * width;
    const rowOut = y * (stride + 1);
    raw[rowOut] = 1; // Sub filter for compact, fast elevation PNGs
    let prevR = 0;
    let prevG = 0;
    let prevB = 0;

    for (let x = 0; x < width; x += 1) {
      const rawElev = elevations[rowIn + x] ?? 0;
      const safeElev =
        Number.isFinite(rawElev) && rawElev > -15000 && rawElev < 15000
          ? rawElev
          : 0;
      const shifted = Math.min(65535.996, Math.max(0, safeElev + 32768));
      const r = Math.floor(shifted / 256) & 255;
      const g = Math.floor(shifted) & 255;
      const b = Math.floor((shifted - Math.floor(shifted)) * 256) & 255;

      const outIdx = rowOut + 1 + x * 3;
      raw[outIdx] = (r - prevR) & 255;
      raw[outIdx + 1] = (g - prevG) & 255;
      raw[outIdx + 2] = (b - prevB) & 255;
      prevR = r;
      prevG = g;
      prevB = b;
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 3 });
  return Buffer.concat([
    PNG_SIGNATURE,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    PNG_IEND,
  ]);
}

/**
 * Decodes an uncompressed 32-bit IEEE float GeoTIFF (either tiled or stripped)
 * returned by NOAA's DEM_global_mosaic ArcGIS ImageServer.
 */
function parseUncompressedFloat32Tiff(
  buf: Buffer,
): { width: number; height: number; pixels: Float32Array } | null {
  if (buf.length < 16 || buf.length > MAX_UPSTREAM_TIFF_BYTES) {
    return null;
  }

  const byteOrder = buf.toString("ascii", 0, 2);
  if (byteOrder !== "II" && byteOrder !== "MM") {
    return null;
  }
  const le = byteOrder === "II";
  const u16 = (off: number): number =>
    le ? buf.readUInt16LE(off) : buf.readUInt16BE(off);
  const u32 = (off: number): number =>
    le ? buf.readUInt32LE(off) : buf.readUInt32BE(off);
  const f32 = (off: number): number =>
    le ? buf.readFloatLE(off) : buf.readFloatBE(off);

  if (u16(2) !== 42) {
    return null;
  }

  const ifdOff = u32(4);
  if (ifdOff < 8 || ifdOff + 2 > buf.length) {
    return null;
  }

  const entryCount = u16(ifdOff);
  if (entryCount === 0 || ifdOff + 2 + entryCount * 12 > buf.length) {
    return null;
  }

  let width = 0;
  let height = 0;
  let bitsPerSample = 0;
  let compression = 1;
  let sampleFormat = 3;
  let tileW = 0;
  let tileH = 0;
  let stripOffsets: number[] = [];
  let stripByteCounts: number[] = [];
  let tileOffsets: number[] = [];
  let tileByteCounts: number[] = [];

  for (let i = 0; i < entryCount; i += 1) {
    const entryOff = ifdOff + 2 + i * 12;
    const tag = u16(entryOff);
    const type = u16(entryOff + 2);
    const num = u32(entryOff + 4);
    const valOff = entryOff + 8;

    const readIntValues = (): number[] | null => {
      const elemSize = type === 3 ? 2 : type === 4 ? 4 : 0;
      if (elemSize === 0 || num === 0 || num > 4096) return null;
      const totalBytes = num * elemSize;
      const start = totalBytes <= 4 ? valOff : u32(valOff);
      if (start + totalBytes > buf.length) return null;
      const values: number[] = [];
      for (let k = 0; k < num; k += 1) {
        values.push(
          elemSize === 2 ? u16(start + k * 2) : u32(start + k * 4),
        );
      }
      return values;
    };

    if (tag === 256) width = readIntValues()?.[0] ?? 0;
    else if (tag === 257) height = readIntValues()?.[0] ?? 0;
    else if (tag === 258) bitsPerSample = readIntValues()?.[0] ?? 0;
    else if (tag === 259) compression = readIntValues()?.[0] ?? 1;
    else if (tag === 273) stripOffsets = readIntValues() ?? [];
    else if (tag === 279) stripByteCounts = readIntValues() ?? [];
    else if (tag === 322) tileW = readIntValues()?.[0] ?? 0;
    else if (tag === 323) tileH = readIntValues()?.[0] ?? 0;
    else if (tag === 324) tileOffsets = readIntValues() ?? [];
    else if (tag === 325) tileByteCounts = readIntValues() ?? [];
    else if (tag === 339) sampleFormat = readIntValues()?.[0] ?? 3;
  }

  if (
    width <= 0 ||
    height <= 0 ||
    width > 512 ||
    height > 512 ||
    bitsPerSample !== 32 ||
    compression !== 1 ||
    sampleFormat !== 3
  ) {
    return null;
  }

  const pixels = new Float32Array(width * height);

  if (tileOffsets.length > 0 && tileW > 0 && tileH > 0) {
    const tilesX = Math.ceil(width / tileW);
    for (let t = 0; t < tileOffsets.length; t += 1) {
      const off = tileOffsets[t]!;
      const byteCount = tileByteCounts[t] ?? tileW * tileH * 4;
      if (off + byteCount > buf.length || byteCount < tileW * tileH * 4) {
        return null;
      }
      const tx = t % tilesX;
      const ty = Math.floor(t / tilesX);
      for (let ly = 0; ly < tileH; ly += 1) {
        const y = ty * tileH + ly;
        if (y >= height) continue;
        const rowOut = y * width;
        const rowIn = off + ly * tileW * 4;
        for (let lx = 0; lx < tileW; lx += 1) {
          const x = tx * tileW + lx;
          if (x >= width) continue;
          pixels[rowOut + x] = f32(rowIn + lx * 4);
        }
      }
    }
    return { width, height, pixels };
  }

  if (stripOffsets.length > 0) {
    let p = 0;
    for (let s = 0; s < stripOffsets.length; s += 1) {
      const off = stripOffsets[s]!;
      const byteCount =
        stripByteCounts[s] ?? Math.min((pixels.length - p) * 4, buf.length - off);
      if (off + byteCount > buf.length) {
        return null;
      }
      for (let b = 0; b + 4 <= byteCount && p < pixels.length; b += 4) {
        pixels[p] = f32(off + b);
        p += 1;
      }
    }
    return { width, height, pixels };
  }

  return null;
}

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
    if (oldest !== undefined) {
      map.delete(oldest);
    }
  }
  map.set(key, value);
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "*/*",
        "User-Agent": "TomMap/1.0",
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function tileToMercatorBbox(z: number, x: number, y: number) {
  const span = (WORLD_HALF_MERCATOR * 2) / (1 << z);
  const xmin = -WORLD_HALF_MERCATOR + x * span;
  const xmax = xmin + span;
  const ymax = WORLD_HALF_MERCATOR - y * span;
  const ymin = ymax - span;
  return { xmin, ymin, xmax, ymax, span };
}

function tileToWgs84Bbox(z: number, x: number, y: number) {
  const n = 1 << z;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const north =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  const south =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
  return { west, south, east, north };
}

function bboxesIntersect(
  a: { west: number; south: number; east: number; north: number },
  b: { bboxWest: number; bboxSouth: number; bboxEast: number; bboxNorth: number },
): boolean {
  return (
    a.east >= b.bboxWest &&
    a.west <= b.bboxEast &&
    a.north >= b.bboxSouth &&
    a.south <= b.bboxNorth
  );
}

async function getActiveBathySources(): Promise<ActiveBathySource[]> {
  const now = Date.now();
  if (
    activeSourcesCache &&
    now - activeSourcesCache.fetchedAt < ACTIVE_SOURCES_TTL_MS
  ) {
    return activeSourcesCache.sources;
  }
  if (!inFlightActiveSources) {
    inFlightActiveSources = listEnabledDataSources("bathymetry")
      .then((rows) => {
        const mapped: ActiveBathySource[] = rows.map((row) => ({
          id: row.id,
          name: row.name,
          providerType: row.providerType,
          endpointUrl: row.endpointUrl,
          bboxWest: row.bboxWest,
          bboxSouth: row.bboxSouth,
          bboxEast: row.bboxEast,
          bboxNorth: row.bboxNorth,
          depthUnit: row.depthUnit,
          minField: row.minField,
          maxField: row.maxField,
          priority: row.priority,
        }));
        activeSourcesCache = { fetchedAt: Date.now(), sources: mapped };
        return mapped;
      })
      .catch(() => activeSourcesCache?.sources ?? [])
      .finally(() => {
        inFlightActiveSources = null;
      });
  }
  return inFlightActiveSources;
}

function parseArcGisPolygonFeatures(
  rawFeatures: unknown[],
  source: ActiveBathySource,
): ParsedPolygonFeature[] {
  const unitFactor = source.depthUnit === "feet" ? FEET_TO_METERS : 1.0;
  const minField = source.minField.trim();
  const maxField = source.maxField.trim();
  const parsed: ParsedPolygonFeature[] = [];

  for (const item of rawFeatures) {
    if (!item || typeof item !== "object") continue;
    const rec = item as {
      attributes?: Record<string, unknown>;
      geometry?: { rings?: unknown };
    };
    const ringsRaw = rec.geometry?.rings;
    if (!Array.isArray(ringsRaw) || ringsRaw.length === 0) continue;

    const attrs = rec.attributes ?? {};
    const rawMin = minField ? Number(attrs[minField]) : Number.NaN;
    const rawMax = maxField ? Number(attrs[maxField]) : Number.NaN;
    const hasMin = Number.isFinite(rawMin);
    const hasMax = Number.isFinite(rawMax);

    let isIsland = false;
    let depthMeters = 0;

    if (hasMin && hasMax) {
      if (rawMin <= 0 && rawMax <= 0) {
        isIsland = true;
      } else {
        const mid = (Math.max(0, rawMin) + Math.max(0, rawMax)) * 0.5;
        depthMeters = Math.max(0.35, mid * unitFactor);
      }
    } else if (hasMax) {
      if (rawMax <= 0) isIsland = true;
      else depthMeters = Math.max(0.35, rawMax * unitFactor);
    } else if (hasMin) {
      if (rawMin <= 0) isIsland = true;
      else depthMeters = Math.max(0.35, rawMin * unitFactor);
    } else {
      continue;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const rings: number[][][] = [];

    for (const ringRaw of ringsRaw) {
      if (!Array.isArray(ringRaw) || ringRaw.length < 3) continue;
      const ring: number[][] = [];
      for (const pt of ringRaw) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const px = Number(pt[0]);
        const py = Number(pt[1]);
        if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        ring.push([px, py]);
      }
      if (ring.length >= 3) {
        rings.push(ring);
      }
    }

    if (rings.length === 0 || !Number.isFinite(minX)) continue;
    parsed.push({
      minX,
      minY,
      maxX,
      maxY,
      depthMeters,
      isIsland,
      rings,
    });
  }

  // Paint shallowest water bands first, deepest on top, and dry islands last.
  parsed.sort((a, b) => {
    if (a.isIsland !== b.isIsland) return a.isIsland ? 1 : -1;
    return a.depthMeters - b.depthMeters;
  });

  return parsed;
}

async function queryArcGisPolygonsOnce(
  source: ActiveBathySource,
  xmin: number,
  ymin: number,
  xmax: number,
  ymax: number,
  maxAllowableOffset: number,
  timeoutMs: number,
): Promise<{
  ok: boolean;
  features: ParsedPolygonFeature[];
  exceededTransferLimit: boolean;
}> {
  let baseUrl: string;
  try {
    baseUrl = validatePublicHttpsEndpointUrl(source.endpointUrl).replace(
      /\/+$/,
      "",
    );
  } catch {
    return { ok: true, features: [], exceededTransferLimit: false };
  }

  const outFields = Array.from(
    new Set([source.minField.trim(), source.maxField.trim()].filter(Boolean)),
  ).join(",");

  const queryUrl =
    `${baseUrl}/query?where=1%3D1` +
    `&geometry=${Math.floor(xmin)},${Math.floor(ymin)},${Math.ceil(xmax)},${Math.ceil(ymax)}` +
    `&geometryType=esriGeometryEnvelope&inSR=3857&spatialRel=esriSpatialRelIntersects` +
    `&outFields=${encodeURIComponent(outFields || "*")}` +
    `&outSR=3857&maxAllowableOffset=${Math.max(5, Math.round(maxAllowableOffset))}` +
    `&geometryPrecision=0&f=json`;

  const response = await fetchWithTimeout(queryUrl, timeoutMs);
  if (!response.ok) {
    return { ok: false, features: [], exceededTransferLimit: false };
  }
  const text = await response.text();
  if (text.length > MAX_ARCGIS_JSON_BYTES) {
    return { ok: false, features: [], exceededTransferLimit: false };
  }
  let payload: {
    features?: unknown[];
    exceededTransferLimit?: boolean;
    error?: unknown;
  };
  try {
    payload = JSON.parse(text) as {
      features?: unknown[];
      exceededTransferLimit?: boolean;
      error?: unknown;
    };
  } catch {
    return { ok: false, features: [], exceededTransferLimit: false };
  }
  if (payload.error) {
    return { ok: false, features: [], exceededTransferLimit: false };
  }

  return {
    ok: true,
    features: parseArcGisPolygonFeatures(payload.features ?? [], source),
    exceededTransferLimit: Boolean(payload.exceededTransferLimit),
  };
}

async function queryArcGisPolygonsForBbox(
  source: ActiveBathySource,
  xmin: number,
  ymin: number,
  xmax: number,
  ymax: number,
  maxAllowableOffset: number,
  depth = 0,
): Promise<RegionalChunkResult> {
  let attempt = await queryArcGisPolygonsOnce(
    source,
    xmin,
    ymin,
    xmax,
    ymax,
    maxAllowableOffset,
    18_000,
  ).catch(() => ({ ok: false, features: [], exceededTransferLimit: false }));

  // Some ArcGIS Servers error or time out when generalizing intricate multi-island
  // polygons at fine offsets. Retry once with a coarser generalization offset.
  if (!attempt.ok && maxAllowableOffset < 50) {
    attempt = await queryArcGisPolygonsOnce(
      source,
      xmin,
      ymin,
      xmax,
      ymax,
      Math.max(55, maxAllowableOffset * 3),
      15_000,
    ).catch(() => ({ ok: false, features: [], exceededTransferLimit: false }));
  }

  if (!attempt.ok) {
    return { ok: false, features: [] };
  }

  // If the chunk hit MaxRecordCount (e.g. 2000), subdivide into 4 quadrants once.
  if (attempt.exceededTransferLimit && depth < 1) {
    const midX = (xmin + xmax) * 0.5;
    const midY = (ymin + ymax) * 0.5;
    const quads = await Promise.all([
      queryArcGisPolygonsForBbox(
        source,
        xmin,
        ymin,
        midX,
        midY,
        maxAllowableOffset,
        depth + 1,
      ),
      queryArcGisPolygonsForBbox(
        source,
        midX,
        ymin,
        xmax,
        midY,
        maxAllowableOffset,
        depth + 1,
      ),
      queryArcGisPolygonsForBbox(
        source,
        xmin,
        midY,
        midX,
        ymax,
        maxAllowableOffset,
        depth + 1,
      ),
      queryArcGisPolygonsForBbox(
        source,
        midX,
        midY,
        xmax,
        ymax,
        maxAllowableOffset,
        depth + 1,
      ),
    ]);
    const allOk = quads.every((q) => q.ok);
    const merged = quads.flatMap((q) => q.features);
    merged.sort((a, b) => {
      if (a.isIsland !== b.isIsland) return a.isIsland ? 1 : -1;
      return a.depthMeters - b.depthMeters;
    });
    return { ok: allOk, features: merged };
  }

  return { ok: true, features: attempt.features };
}

async function fetchRegionalPolygonChunk(
  source: ActiveBathySource,
  z: number,
  x: number,
  y: number,
): Promise<RegionalChunkResult> {
  // Use fast z=10 macro chunks (~39km) for overview/regional zooms (z <= 11)
  // and finer z=12 detail chunks (~9.7km) when zoomed into individual lakes.
  const chunkZ =
    z >= REGIONAL_DETAIL_ZOOM
      ? REGIONAL_DETAIL_ZOOM
      : Math.min(z, REGIONAL_COARSE_ZOOM);
  const shift = z - chunkZ;
  const cx = x >> shift;
  const cy = y >> shift;
  const chunkKey = `${source.id}|${source.endpointUrl}|${source.minField}|${source.maxField}|${source.depthUnit}|${chunkZ}/${cx}/${cy}`;

  const cached = lruGet(regionalChunkCache, chunkKey);
  if (cached) {
    return { ok: true, features: cached };
  }

  let pending = inFlightRegionalChunk.get(chunkKey);
  if (!pending) {
    pending = (async (): Promise<RegionalChunkResult> => {
      try {
        const { xmin, ymin, xmax, ymax, span } = tileToMercatorBbox(
          chunkZ,
          cx,
          cy,
        );
        // Keep z<=10 chunks super fast (~50m offset, <1s on NH GRANIT) and
        // z=12 detail chunks crisp (~15m offset, auto-retrying coarser if needed).
        const maxAllowableOffset =
          chunkZ >= REGIONAL_DETAIL_ZOOM
            ? 15
            : Math.max(50, Math.round((span / TILE_SIZE) * 0.5));
        const result = await queryArcGisPolygonsForBbox(
          source,
          xmin,
          ymin,
          xmax,
          ymax,
          maxAllowableOffset,
        );
        if (result.ok) {
          lruSet(
            regionalChunkCache,
            chunkKey,
            result.features,
            REGIONAL_CHUNK_CACHE_LIMIT,
          );
        }
        return result;
      } catch (error) {
        console.warn(
          `[bathymetry] Regional source "${source.name}" chunk fetch failed (${chunkZ}/${cx}/${cy}):`,
          error,
        );
        return { ok: false, features: [] };
      }
    })().finally(() => {
      inFlightRegionalChunk.delete(chunkKey);
    });
    inFlightRegionalChunk.set(chunkKey, pending);
  }

  return pending;
}

/**
 * Even-odd scanline rasterizer painting regional depth polygons onto an
 * elevation grid (negative meters for water, clamping back to >= 0 for islands).
 */
function rasterizePolygonsOntoElevations(
  features: ParsedPolygonFeature[],
  elevations: Float32Array,
  xmin: number,
  ymin: number,
  xmax: number,
  ymax: number,
): boolean {
  const invSpanX = TILE_SIZE / (xmax - xmin);
  const invSpanY = TILE_SIZE / (ymax - ymin);
  const intersections: number[] = [];
  let paintedAny = false;

  for (let fIdx = 0; fIdx < features.length; fIdx += 1) {
    const feat = features[fIdx]!;
    if (
      feat.maxX < xmin ||
      feat.minX > xmax ||
      feat.maxY < ymin ||
      feat.minY > ymax
    ) {
      continue;
    }

    const pyStart = Math.max(
      0,
      Math.floor((ymax - feat.maxY) * invSpanY),
    );
    const pyEnd = Math.min(
      TILE_SIZE - 1,
      Math.ceil((ymax - feat.minY) * invSpanY),
    );
    if (pyStart > pyEnd) continue;

    for (let py = pyStart; py <= pyEnd; py += 1) {
      const scanY = ymax - (py + 0.5) / invSpanY;
      intersections.length = 0;

      for (let r = 0; r < feat.rings.length; r += 1) {
        const ring = feat.rings[r]!;
        const len = ring.length;
        for (let i = 0, j = len - 1; i < len; j = i, i += 1) {
          const p1 = ring[j]!;
          const p2 = ring[i]!;
          const y1 = p1[1]!;
          const y2 = p2[1]!;
          if ((y1 <= scanY && y2 > scanY) || (y2 <= scanY && y1 > scanY)) {
            const t = (scanY - y1) / (y2 - y1);
            intersections.push(p1[0]! + t * (p2[0]! - p1[0]!));
          }
        }
      }

      if (intersections.length < 2) continue;
      intersections.sort((a, b) => a - b);

      const rowOff = py * TILE_SIZE;
      for (let k = 0; k + 1 < intersections.length; k += 2) {
        const wx0 = intersections[k]!;
        const wx1 = intersections[k + 1]!;
        if (wx1 < xmin || wx0 > xmax) continue;
        const px0 = Math.max(0, Math.floor((wx0 - xmin) * invSpanX));
        const px1 = Math.min(TILE_SIZE - 1, Math.ceil((wx1 - xmin) * invSpanX));
        if (feat.isIsland) {
          for (let px = px0; px <= px1; px += 1) {
            if (elevations[rowOff + px]! < 0) {
              elevations[rowOff + px] = 0;
            }
          }
        } else {
          const negDepth = -feat.depthMeters;
          for (let px = px0; px <= px1; px += 1) {
            elevations[rowOff + px] = negDepth;
          }
          paintedAny = true;
        }
      }
    }
  }

  return paintedAny;
}

async function fetchArcGisImageElevations(
  endpointUrl: string,
  xmin: number,
  ymin: number,
  xmax: number,
  ymax: number,
): Promise<Float32Array | null> {
  let cleanBase: string;
  try {
    cleanBase = validatePublicHttpsEndpointUrl(endpointUrl).replace(/\/+$/, "");
  } catch {
    return null;
  }
  const exportUrl = cleanBase.endsWith("/exportImage")
    ? cleanBase
    : `${cleanBase}/exportImage`;
  const url =
    `${exportUrl}?bbox=${xmin},${ymin},${xmax},${ymax}` +
    `&bboxSR=3857&imageSR=3857&size=${TILE_SIZE},${TILE_SIZE}` +
    `&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`;

  const res = await fetchWithTimeout(url, 12_000);
  if (!res.ok) return null;
  const tiffBuf = Buffer.from(await res.arrayBuffer());
  const decoded = parseUncompressedFloat32Tiff(tiffBuf);
  if (!decoded || decoded.width !== TILE_SIZE || decoded.height !== TILE_SIZE) {
    return null;
  }
  return decoded.pixels;
}

/**
 * Fetches a 256x256 topobathymetric elevation tile by combining NOAA NCEI's
 * DEM_global_mosaic (or enabled regional ArcGIS ImageServer/Polygon bathymetry
 * sources from PostgreSQL, such as NH GRANIT Lake Bathymetry) and encodes it as
 * a Terrarium RGB PNG. Falls back to Mapzen Terrarium if NOAA is unavailable.
 */
export async function fetchBathymetryTerrariumPng(
  z: number,
  x: number,
  y: number,
): Promise<Buffer | null> {
  const cacheKey = `${z}/${x}/${y}`;
  const cached = lruGet(bathyPngCache, cacheKey);
  if (cached) {
    return cached;
  }

  let pending = inFlightBathyPng.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      const { xmin, ymin, xmax, ymax } = tileToMercatorBbox(z, x, y);
      const tileWgs84 = tileToWgs84Bbox(z, x, y);
      const activeSources = await getActiveBathySources();

      const matchingRegionalPolygons = activeSources
        .filter(
          (src) =>
            src.providerType === "arcgis_polygons" &&
            bboxesIntersect(tileWgs84, src),
        )
        // Sort ascending by priority so higher-priority sources paint on top.
        .sort((a, b) => a.priority - b.priority);

      const matchingImageSources = activeSources
        .filter(
          (src) =>
            src.providerType === "arcgis_image" &&
            bboxesIntersect(tileWgs84, src),
        )
        .sort((a, b) => a.priority - b.priority);

      const noaaEnabled =
        activeSources.length === 0 ||
        matchingImageSources.some(
          (src) => src.id === "noaa-global-bathymetry",
        );

      // Fetch base NOAA (or highest-priority matching ImageServer) AND regional
      // polygon chunks in parallel for minimum latency.
      const baseImagePromise = (async (): Promise<Float32Array | null> => {
        // Try higher-priority regional ImageServers first, then NOAA.
        for (let i = matchingImageSources.length - 1; i >= 0; i -= 1) {
          const src = matchingImageSources[i]!;
          try {
            const pixels = await fetchArcGisImageElevations(
              src.endpointUrl,
              xmin,
              ymin,
              xmax,
              ymax,
            );
            if (pixels) return pixels;
          } catch {
            // Try next ImageServer.
          }
        }
        if (noaaEnabled && matchingImageSources.length === 0) {
          try {
            return await fetchArcGisImageElevations(
              NOAA_GLOBAL_MOSAIC_EXPORT_URL,
              xmin,
              ymin,
              xmax,
              ymax,
            );
          } catch {
            return null;
          }
        }
        return null;
      })();

      const regionalChunksPromise =
        matchingRegionalPolygons.length > 0 && z >= 6
          ? Promise.all(
              matchingRegionalPolygons.map((src) =>
                fetchRegionalPolygonChunk(src, z, x, y),
              ),
            )
          : Promise.resolve<RegionalChunkResult[]>([]);

      const [baseElevations, regionalResults] = await Promise.all([
        baseImagePromise,
        regionalChunksPromise,
      ]);

      const allRegionalOk = regionalResults.every((r) => r.ok);
      const hasRegionalFeatures = regionalResults.some(
        (r) => r.features.length > 0,
      );

      if (baseElevations || hasRegionalFeatures) {
        const merged = baseElevations
          ? new Float32Array(baseElevations)
          : new Float32Array(TILE_SIZE * TILE_SIZE);

        for (const result of regionalResults) {
          if (result.features.length > 0) {
            rasterizePolygonsOntoElevations(
              result.features,
              merged,
              xmin,
              ymin,
              xmax,
              ymax,
            );
          }
        }

        const png = encodeElevationsToTerrariumPng(
          merged,
          TILE_SIZE,
          TILE_SIZE,
        );
        if (allRegionalOk) {
          lruSet(bathyPngCache, cacheKey, png, BATHY_TILE_CACHE_LIMIT);
        }
        return png;
      }

      // Fallback: Mapzen Terrarium ocean bathymetry (z <= 10 has global ocean depths).
      try {
        const fallbackZ = Math.min(z, 10);
        const shift = z - fallbackZ;
        const fx = x >> shift;
        const fy = y >> shift;
        const terrariumUrl = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${fallbackZ}/${fx}/${fy}.png`;
        const fallbackRes = await fetchWithTimeout(terrariumUrl, 10_000);
        if (fallbackRes.ok) {
          const png = Buffer.from(await fallbackRes.arrayBuffer());
          if (shift === 0) {
            lruSet(bathyPngCache, cacheKey, png, BATHY_TILE_CACHE_LIMIT);
          }
          return png;
        }
      } catch {
        // Ignore fallback failure.
      }

      return null;
    })().finally(() => {
      inFlightBathyPng.delete(cacheKey);
    });
    inFlightBathyPng.set(cacheKey, pending);
  }

  return pending;
}
