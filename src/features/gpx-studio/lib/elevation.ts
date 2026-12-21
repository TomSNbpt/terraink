import type { ElevationSummary, LatLng } from '../types/studio';
import { computeElevationStats } from './geo';
import { fetchWithBackoff } from './routing';

const CACHE_KEY = 'mgs_elevation_cache_v1';
const MAX_CACHE_ENTRIES = 5000;
const CHUNK_SIZE = 95; // Open-Meteo Elevation API supports up to 100 coordinates per request

const memoryCache = new Map<string, number>();
let cacheHydrated = false;

function coordKey(pt: LatLng): string {
  return `${pt.lat.toFixed(5)},${pt.lng.toFixed(5)}`;
}

function hydrateCache(): void {
  if (cacheHydrated) return;
  cacheHydrated = true;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, number>;
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        memoryCache.set(k, v);
      }
    }
  } catch {
    // Ignore storage parse failures
  }
}

function persistCache(): void {
  try {
    const entries = Array.from(memoryCache.entries());
    const trimmed =
      entries.length > MAX_CACHE_ENTRIES
        ? entries.slice(entries.length - MAX_CACHE_ENTRIES)
        : entries;
    const obj: Record<string, number> = {};
    for (const [k, v] of trimmed) {
      obj[k] = v;
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage quota errors
  }
}

export function lookupCachedElevations(points: LatLng[]): ElevationSummary {
  hydrateCache();
  const values: Array<number | null> = points.map((pt) => {
    const cached = memoryCache.get(coordKey(pt));
    return typeof cached === 'number' ? cached : null;
  });

  const stats = computeElevationStats(values);
  const status: ElevationSummary['status'] =
    points.length === 0
      ? 'idle'
      : stats.populatedCount === points.length
        ? 'ready'
        : stats.populatedCount > 0
          ? 'partial'
          : 'idle';

  return {
    status,
    populatedCount: stats.populatedCount,
    totalCount: points.length,
    gainMeters: stats.gainMeters,
    lossMeters: stats.lossMeters,
    minMeters: stats.minMeters,
    maxMeters: stats.maxMeters,
    values,
  };
}

/**
 * Fetch elevation data in chunks of up to 95 coordinates from Open-Meteo Elevation API.
 */
export async function fetchElevationsOpenMeteo(
  points: LatLng[],
  options?: {
    forceRefresh?: boolean;
    onProgress?: (text: string) => void;
  }
): Promise<ElevationSummary> {
  hydrateCache();
  if (points.length === 0) {
    return {
      status: 'idle',
      populatedCount: 0,
      totalCount: 0,
      gainMeters: 0,
      lossMeters: 0,
      minMeters: null,
      maxMeters: null,
      values: [],
    };
  }

  const missingIndices: number[] = [];
  const values: Array<number | null> = points.map((pt, idx) => {
    if (!options?.forceRefresh) {
      const cached = memoryCache.get(coordKey(pt));
      if (typeof cached === 'number') return cached;
    }
    missingIndices.push(idx);
    return null;
  });

  let lastError: string | undefined;
  const totalChunks = Math.ceil(missingIndices.length / CHUNK_SIZE);

  for (let c = 0; c < totalChunks; c++) {
    const batchIndices = missingIndices.slice(c * CHUNK_SIZE, (c + 1) * CHUNK_SIZE);
    options?.onProgress?.(`Fetching elevation chunk ${c + 1} of ${totalChunks} from Open-Meteo...`);

    const lats = batchIndices.map((idx) => points[idx].lat.toFixed(5)).join(',');
    const lngs = batchIndices.map((idx) => points[idx].lng.toFixed(5)).join(',');
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`;

    try {
      const res = await fetchWithBackoff(url, undefined, 2);
      if (!res.ok) {
        throw new Error(`Open-Meteo returned HTTP ${res.status}`);
      }
      const data = await res.json();
      const elevations = data?.elevation;
      if (!Array.isArray(elevations) || elevations.length !== batchIndices.length) {
        throw new Error('Unexpected elevation array length from Open-Meteo.');
      }

      for (let i = 0; i < batchIndices.length; i++) {
        const ele = Number(elevations[i]);
        if (Number.isFinite(ele)) {
          const ptIdx = batchIndices[i];
          values[ptIdx] = ele;
          memoryCache.set(coordKey(points[ptIdx]), ele);
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Open-Meteo Elevation API request failed.';
    }
  }

  persistCache();

  const stats = computeElevationStats(values);
  let status: ElevationSummary['status'] = 'ready';
  if (stats.populatedCount === 0 && lastError) {
    status = 'error';
  } else if (stats.populatedCount < points.length) {
    status = lastError ? 'error' : 'partial';
  }

  return {
    status,
    populatedCount: stats.populatedCount,
    totalCount: points.length,
    gainMeters: stats.gainMeters,
    lossMeters: stats.lossMeters,
    minMeters: stats.minMeters,
    maxMeters: stats.maxMeters,
    lastError,
    values,
  };
}
