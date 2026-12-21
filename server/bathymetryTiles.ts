import zlib from "node:zlib";

const TILE_SIZE = 256;
const WORLD_HALF_MERCATOR = 20037508.342789244;
const MAX_UPSTREAM_TIFF_BYTES = 4 * 1024 * 1024;
const BATHY_TILE_CACHE_LIMIT = 256;
const NOAA_GLOBAL_MOSAIC_EXPORT_URL =
  "https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_global_mosaic/ImageServer/exportImage";

const bathyPngCache = new Map<string, Buffer>();
const inFlightBathyPng = new Map<string, Promise<Buffer | null>>();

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

function lruGetTile(key: string): Buffer | undefined {
  const existing = bathyPngCache.get(key);
  if (existing) {
    bathyPngCache.delete(key);
    bathyPngCache.set(key, existing);
  }
  return existing;
}

function lruSetTile(key: string, value: Buffer): void {
  if (bathyPngCache.has(key)) {
    bathyPngCache.delete(key);
  } else if (bathyPngCache.size >= BATHY_TILE_CACHE_LIMIT) {
    const oldest = bathyPngCache.keys().next().value;
    if (oldest !== undefined) {
      bathyPngCache.delete(oldest);
    }
  }
  bathyPngCache.set(key, value);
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
        "User-Agent": "Terraink/0.4",
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches a 256x256 topobathymetric elevation tile from NOAA NCEI's
 * DEM_global_mosaic (includes Great Lakes bathymetry, high-res US coastal
 * bathymetry, and global ocean bathymetry) and encodes it as a Terrarium RGB
 * PNG. Falls back to Mapzen Terrarium if NOAA is unavailable.
 */
export async function fetchBathymetryTerrariumPng(
  z: number,
  x: number,
  y: number,
): Promise<Buffer | null> {
  const cacheKey = `${z}/${x}/${y}`;
  const cached = lruGetTile(cacheKey);
  if (cached) {
    return cached;
  }

  let pending = inFlightBathyPng.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      try {
        const span = (WORLD_HALF_MERCATOR * 2) / (1 << z);
        const xmin = -WORLD_HALF_MERCATOR + x * span;
        const xmax = xmin + span;
        const ymax = WORLD_HALF_MERCATOR - y * span;
        const ymin = ymax - span;

        const noaaUrl =
          `${NOAA_GLOBAL_MOSAIC_EXPORT_URL}?bbox=${xmin},${ymin},${xmax},${ymax}` +
          `&bboxSR=3857&imageSR=3857&size=${TILE_SIZE},${TILE_SIZE}` +
          `&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`;

        const noaaRes = await fetchWithTimeout(noaaUrl, 12_000);
        if (noaaRes.ok) {
          const tiffBuf = Buffer.from(await noaaRes.arrayBuffer());
          const decoded = parseUncompressedFloat32Tiff(tiffBuf);
          if (decoded) {
            const png = encodeElevationsToTerrariumPng(
              decoded.pixels,
              decoded.width,
              decoded.height,
            );
            lruSetTile(cacheKey, png);
            return png;
          }
        }
      } catch {
        // Fall through to Terrarium fallback.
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
            lruSetTile(cacheKey, png);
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
