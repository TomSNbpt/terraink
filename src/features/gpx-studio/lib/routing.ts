import type {
  ControlWaypoint,
  LatLng,
  OverlayTransform,
  RouteSegment,
  RoutingProfile,
  VisionCourseResponse,
  VisionGeorefResponse,
} from '../types/studio';
import {
  distanceMeters,
  extractGpxDirectionalLegs,
  extractSparseControlWaypoints,
  imageRelativeToLatLng,
  overlayBoundsFromTransform,
  polylineDistanceMeters,
  simplifyDouglasPeuckerMeters,
} from './geo';
import { routeStreetSnapSegment, snapPointToStreetCenterline } from './streetGraph';

const NOMINATIM_BASE = 'https://nominatim.openstreetmap.org/search';

/**
 * FOSSGIS OpenStreetMap OSRM servers host dedicated pedestrian, bike, and car graphs.
 * (Unlike router.project-osrm.org which only runs a car graph even when "/foot/" is requested.)
 */
function getOsrmEndpoint(profile: RoutingProfile, service: 'route' | 'match'): string {
  if (profile === 'bike') {
    return `https://routing.openstreetmap.de/routed-bike/${service}/v1/bike`;
  }
  if (profile === 'car') {
    return `https://routing.openstreetmap.de/routed-car/${service}/v1/driving`;
  }
  return `https://routing.openstreetmap.de/routed-foot/${service}/v1/foot`;
}

export function profileLabel(profile: RoutingProfile): string {
  if (profile === 'street-snap') return 'Street Snap';
  if (profile === 'bike') return 'OSM Bike';
  if (profile === 'car') return 'OSM Car';
  return 'OSM Foot';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithBackoff(
  url: string,
  init?: RequestInit,
  maxRetries = 2
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.status === 429 || res.status >= 500) {
        if (attempt < maxRetries) {
          await sleep(650 * Math.pow(2, attempt));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await sleep(650 * Math.pow(2, attempt));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Network request failed.');
}

function geoJsonLineToLatLngs(coords: [number, number][]): LatLng[] {
  return coords.map(([lng, lat]) => ({ lat, lng }));
}

function isWildDetour(directMeters: number, routedMeters: number): boolean {
  if (directMeters < 35) return false;
  const excess = routedMeters - directMeters;
  // Allow legitimate city L-turns (sqrt(2) ~= 1.41x) & curved park paths (~1.9x),
  // but reject wild detours caused by closed bridges, expressways, or one-way block loops.
  return excess > 200 && routedMeters > Math.max(directMeters * 2.35, directMeters + 260);
}

export interface RouteSegmentResult {
  coords: LatLng[];
  distanceMeters: number;
  snappedFrom?: LatLng;
  snappedTo?: LatLng;
  fallback: boolean;
  detourFallback?: boolean;
  error?: string;
}

/**
 * Route or snap a single segment between two control waypoints.
 * - 'street-snap' (default): Rule-free undirected shortest path along raw OSM street & major park path centerlines
 *   (ignores all one-way signs, turn restrictions, and traffic rules; snaps endpoints onto road centerlines).
 * - 'foot' | 'bike' | 'car': FOSSGIS OpenStreetMap OSRM servers with detour guard auto-fallback.
 */
export async function routeFootSegment(
  from: LatLng,
  to: LatLng,
  options?: { profile?: RoutingProfile; detourGuard?: boolean }
): Promise<RouteSegmentResult> {
  const profile: RoutingProfile = options?.profile ?? 'street-snap';
  const detourGuard = options?.detourGuard ?? true;
  const directM = distanceMeters(from, to);

  if (profile === 'street-snap') {
    const res = await routeStreetSnapSegment(from, to);
    return {
      coords: res.coords,
      distanceMeters: res.distanceMeters,
      snappedFrom: res.snappedFrom,
      snappedTo: res.snappedTo,
      fallback: res.fallback,
      error: res.error,
    };
  }

  if (directM < 3) {
    return { coords: [from, to], distanceMeters: directM, fallback: false };
  }

  const coordStr = `${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}`;
  const primaryUrl = `${getOsrmEndpoint(profile, 'route')}/${coordStr}?overview=full&geometries=geojson&steps=false&continue_straight=true`;

  try {
    let res = await fetchWithBackoff(primaryUrl, undefined, 2);
    // Secondary fallback strictly for car profile if FOSSGIS car server is temporarily busy
    if (!res.ok && profile === 'car') {
      res = await fetchWithBackoff(
        `https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson&steps=false&continue_straight=true`,
        undefined,
        1
      );
    }
    if (!res.ok) {
      throw new Error(`OSRM (${profileLabel(profile)}) returned HTTP ${res.status}`);
    }
    const data = await res.json();
    const geom = data?.routes?.[0]?.geometry?.coordinates;
    if (Array.isArray(geom) && geom.length >= 2) {
      const coords = geoJsonLineToLatLngs(geom);
      const routedDist =
        typeof data.routes[0].distance === 'number'
          ? data.routes[0].distance
          : polylineDistanceMeters(coords);

      if (detourGuard && isWildDetour(directM, routedDist)) {
        return {
          coords: [from, to],
          distanceMeters: directM,
          fallback: true,
          detourFallback: true,
          error: `Detour detected (${Math.round(routedDist)}m routed vs ${Math.round(directM)}m direct) — switched to freehand.`,
        };
      }

      return {
        coords,
        distanceMeters: routedDist,
        fallback: false,
      };
    }
    throw new Error(`No routable ${profile} path returned.`);
  } catch (err) {
    return {
      coords: [from, to],
      distanceMeters: directM,
      fallback: true,
      error: err instanceof Error ? err.message : `${profileLabel(profile)} routing unavailable.`,
    };
  }
}

/**
 * Map-match a single directional chunk (<= 75 points) via FOSSGIS OSRM match endpoint,
 * automatically falling back to route endpoint and then raw cleaned geometry.
 */
async function matchOrRouteChunk(
  chunk: LatLng[],
  profile: RoutingProfile
): Promise<{ coords: LatLng[]; usedFallback: boolean }> {
  if (chunk.length < 2) {
    return { coords: chunk, usedFallback: false };
  }

  const coordStr = chunk.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
  const radiuses = chunk.map(() => '25').join(';');
  const matchUrl = `${getOsrmEndpoint(profile, 'match')}/${coordStr}?overview=full&geometries=geojson&gaps=ignore&tidy=true&radiuses=${radiuses}`;

  try {
    const res = await fetchWithBackoff(matchUrl, undefined, 2);
    if (res.ok) {
      const data = await res.json();
      if (data.code === 'Ok' && Array.isArray(data.matchings) && data.matchings.length > 0) {
        const stitched: LatLng[] = [];
        for (const m of data.matchings) {
          const pts = m?.geometry?.coordinates;
          if (!Array.isArray(pts) || pts.length < 2) continue;
          const converted = geoJsonLineToLatLngs(pts);
          if (stitched.length > 0 && distanceMeters(stitched[stitched.length - 1], converted[0]) < 15) {
            stitched.push(...converted.slice(1));
          } else {
            stitched.push(...converted);
          }
        }
        if (stitched.length >= 2) {
          return { coords: stitched, usedFallback: false };
        }
      }
    }
  } catch {
    // Proceed to route fallback
  }

  // Fallback 1: OSRM route on a lighter subset (max 22 anchors)
  try {
    let anchors = simplifyDouglasPeuckerMeters(chunk, 30);
    if (anchors.length > 22) {
      const step = (anchors.length - 1) / 21;
      anchors = Array.from({ length: 22 }, (_, i) => anchors[Math.round(i * step)]);
    }
    const routeCoords = anchors.map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
    const routeUrl = `${getOsrmEndpoint(profile, 'route')}/${routeCoords}?overview=full&geometries=geojson&continue_straight=true`;
    const res = await fetchWithBackoff(routeUrl, undefined, 1);
    if (res.ok) {
      const data = await res.json();
      const geom = data?.routes?.[0]?.geometry?.coordinates;
      if (Array.isArray(geom) && geom.length >= 2) {
        return { coords: geoJsonLineToLatLngs(geom), usedFallback: false };
      }
    }
  } catch {
    // Proceed to straight-line fallback
  }

  return { coords: chunk, usedFallback: true };
}

/**
 * Full Messy GPX Auto-Trace pipeline:
 * - 'street-snap' (default): Extracts directional legs & sparse control waypoints directly from the GPX,
 *   snaps pins to OSM road centerlines, and traces rule-free undirected street centerlines (zero one-way detours).
 * - 'foot' | 'bike' | 'car': Map-matches directional chunks via FOSSGIS OSRM and routes clean editable segments.
 */
export async function autoTraceMessyGpx(
  rawPoints: LatLng[],
  profile: RoutingProfile = 'street-snap',
  onProgress?: (statusText: string) => void
): Promise<{
  waypoints: ControlWaypoint[];
  segments: RouteSegment[];
  fallbackCount: number;
  detourCount: number;
}> {
  onProgress?.('Analyzing GPX track for loops and turnarounds...');
  const { legs } = extractGpxDirectionalLegs(rawPoints, 72);

  let fallbackCount = 0;
  let detourCount = 0;
  let waypoints: ControlWaypoint[];

  if (profile === 'street-snap') {
    onProgress?.('Extracting control waypoints for rule-free Street Snap...');
    waypoints = extractSparseControlWaypoints(legs);
    if (waypoints.length < 2) {
      throw new Error('Could not extract enough control waypoints from this GPX track.');
    }
  } else {
    const matchedLegs: Array<{ coords: LatLng[]; endsAtTurnaround: boolean }> = [];
    for (let i = 0; i < legs.length; i++) {
      onProgress?.(
        `Map-matching track chunk ${i + 1} of ${legs.length} via ${profileLabel(profile)}...`
      );
      const result = await matchOrRouteChunk(legs[i].coords, profile);
      if (result.usedFallback) fallbackCount++;
      matchedLegs.push({
        coords: result.coords,
        endsAtTurnaround: legs[i].endsAtTurnaround,
      });
      if (i < legs.length - 1) {
        await sleep(220);
      }
    }

    onProgress?.('Extracting sparse control waypoints...');
    waypoints = extractSparseControlWaypoints(matchedLegs);
    if (waypoints.length < 2) {
      throw new Error('Could not extract enough control waypoints from this GPX track.');
    }
  }

  const finalWaypoints = waypoints.map((w) => ({ ...w }));
  const segments: RouteSegment[] = [];

  for (let i = 0; i < finalWaypoints.length - 1; i++) {
    onProgress?.(
      `Snapping segment ${i + 1} of ${finalWaypoints.length - 1} (${profileLabel(profile)})...`
    );
    const a = finalWaypoints[i];
    const b = finalWaypoints[i + 1];
    const routed = await routeFootSegment(a, b, { profile, detourGuard: true });
    if (routed.detourFallback) detourCount++;
    else if (routed.fallback) fallbackCount++;

    if (profile === 'street-snap' && !routed.fallback) {
      if (i === 0 && routed.snappedFrom) {
        finalWaypoints[0] = {
          ...finalWaypoints[0],
          lat: routed.snappedFrom.lat,
          lng: routed.snappedFrom.lng,
        };
      }
      if (routed.snappedTo) {
        finalWaypoints[i + 1] = {
          ...finalWaypoints[i + 1],
          lat: routed.snappedTo.lat,
          lng: routed.snappedTo.lng,
        };
      }
    }

    segments.push({
      id: `seg_${a.id}_${b.id}`,
      fromId: a.id,
      toId: b.id,
      mode: routed.fallback ? 'freehand' : 'road',
      coords: routed.coords,
      distanceMeters: routed.distanceMeters,
      routingStatus: routed.fallback ? 'fallback' : 'ok',
    });
    if (profile !== 'street-snap' && i < finalWaypoints.length - 2) {
      await sleep(140);
    }
  }

  return { waypoints: finalWaypoints, segments, fallbackCount, detourCount };
}

/**
 * Re-snaps all existing waypoints & segments in the current course using the selected profile.
 * In Street Snap mode, both the waypoint pins and connecting lines align to underlying OSM street centerlines.
 */
export async function resnapCourseSegments(
  waypoints: ControlWaypoint[],
  profile: RoutingProfile,
  onProgress?: (statusText: string) => void
): Promise<{
  waypoints: ControlWaypoint[];
  segments: RouteSegment[];
  fallbackCount: number;
  detourCount: number;
}> {
  const nextWaypoints = waypoints.map((w) => ({ ...w }));
  const segments: RouteSegment[] = [];
  let fallbackCount = 0;
  let detourCount = 0;

  if (profile === 'street-snap' && nextWaypoints.length === 1) {
    const snap = await snapPointToStreetCenterline(nextWaypoints[0]);
    if (snap.didSnap) {
      nextWaypoints[0] = { ...nextWaypoints[0], lat: snap.snapped.lat, lng: snap.snapped.lng };
    }
    return { waypoints: nextWaypoints, segments: [], fallbackCount: 0, detourCount: 0 };
  }

  for (let i = 0; i < nextWaypoints.length - 1; i++) {
    onProgress?.(
      `Re-snapping segment ${i + 1} of ${nextWaypoints.length - 1} via ${profileLabel(profile)}...`
    );
    const a = nextWaypoints[i];
    const b = nextWaypoints[i + 1];
    const routed = await routeFootSegment(a, b, { profile, detourGuard: true });
    if (routed.detourFallback) detourCount++;
    else if (routed.fallback) fallbackCount++;

    if (profile === 'street-snap' && !routed.fallback) {
      if (i === 0 && routed.snappedFrom) {
        nextWaypoints[0] = {
          ...nextWaypoints[0],
          lat: routed.snappedFrom.lat,
          lng: routed.snappedFrom.lng,
        };
      }
      if (routed.snappedTo) {
        nextWaypoints[i + 1] = {
          ...nextWaypoints[i + 1],
          lat: routed.snappedTo.lat,
          lng: routed.snappedTo.lng,
        };
      }
    }

    segments.push({
      id: `seg_rs_${Date.now().toString(36)}_${i}`,
      fromId: a.id,
      toId: b.id,
      mode: routed.fallback ? 'freehand' : 'road',
      coords: routed.coords,
      distanceMeters: routed.distanceMeters,
      routingStatus: routed.fallback ? 'fallback' : 'ok',
    });

    if (profile !== 'street-snap' && i < nextWaypoints.length - 2) {
      await sleep(150);
    }
  }

  return { waypoints: nextWaypoints, segments, fallbackCount, detourCount };
}

/**
 * Geocode a place or street intersection via OpenStreetMap Nominatim.
 */
export async function geocodeNominatim(
  query: string,
  bounds?: { south: number; west: number; north: number; east: number }
): Promise<{
  lat: number;
  lng: number;
  boundingbox?: [number, number, number, number];
  displayName: string;
} | null> {
  const clean = query.trim();
  if (!clean) return null;

  const params = new URLSearchParams({
    q: clean,
    format: 'jsonv2',
    limit: '1',
  });

  if (bounds) {
    params.set(
      'viewbox',
      `${bounds.west.toFixed(5)},${bounds.north.toFixed(5)},${bounds.east.toFixed(5)},${bounds.south.toFixed(5)}`
    );
    params.set('bounded', '1');
  }

  try {
    const res = await fetchWithBackoff(`${NOMINATIM_BASE}?${params.toString()}`, undefined, 1);
    if (!res.ok) return null;
    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) {
      if (bounds) {
        params.delete('bounded');
        await sleep(350);
        const res2 = await fetchWithBackoff(`${NOMINATIM_BASE}?${params.toString()}`, undefined, 1);
        if (!res2.ok) return null;
        const items2 = await res2.json();
        if (!Array.isArray(items2) || items2.length === 0) return null;
        return parseNominatimHit(items2[0]);
      }
      return null;
    }
    return parseNominatimHit(items[0]);
  } catch {
    return null;
  }
}

function parseNominatimHit(hit: Record<string, unknown>) {
  const lat = Number.parseFloat(String(hit.lat));
  const lng = Number.parseFloat(String(hit.lon));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let boundingbox: [number, number, number, number] | undefined;
  if (Array.isArray(hit.boundingbox) && hit.boundingbox.length === 4) {
    const nums = hit.boundingbox.map((v) => Number.parseFloat(String(v)));
    if (nums.every((n) => Number.isFinite(n))) {
      boundingbox = [nums[0], nums[1], nums[2], nums[3]];
    }
  }
  return {
    lat,
    lng,
    boundingbox,
    displayName: String(hit.display_name || ''),
  };
}

/**
 * Calls server-side Gemini Vision georeferencing route.
 */
export async function requestVisionGeoreference(
  imageDataUrl: string,
  fileName: string
): Promise<VisionGeorefResponse> {
  const res = await fetch('/api/vision/georeference', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageDataUrl, fileName }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || `Vision georeferencing failed (HTTP ${res.status}).`);
  }
  return payload as VisionGeorefResponse;
}

/**
 * Calls server-side Gemini Vision ordered course extraction route.
 */
export async function requestVisionExtractCourse(
  imageDataUrl: string,
  cityHint: string,
  bounds: { south: number; west: number; north: number; east: number }
): Promise<VisionCourseResponse> {
  const res = await fetch('/api/vision/extract-course', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageDataUrl, cityHint, bounds }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload?.error || `Vision course extraction failed (HTTP ${res.status}).`);
  }
  return payload as VisionCourseResponse;
}

/**
 * Auto-Trace a georeferenced Image / PDF overlay into a draft editable route using
 * Gemini Vision + Nominatim + FOSSGIS OSRM (default true Foot profile) with detour guard.
 */
export async function autoTraceRasterOverlay(
  imageDataUrl: string,
  transform: OverlayTransform,
  cityHint: string,
  profile: RoutingProfile = 'street-snap',
  onProgress?: (statusText: string) => void
): Promise<{
  waypoints: ControlWaypoint[];
  segments: RouteSegment[];
  courseName?: string;
  draftNote: string;
  fallbackCount: number;
  detourCount: number;
}> {
  const bounds = overlayBoundsFromTransform(transform);
  onProgress?.('Reading course map streets & landmarks with Gemini Vision...');

  const vision = await requestVisionExtractCourse(imageDataUrl, cityHint, bounds);
  if (!vision.orderedAnchors || vision.orderedAnchors.length < 2) {
    throw new Error('Vision could not identify enough ordered route anchors on this map.');
  }

  const latPad = (bounds.north - bounds.south) * 0.25;
  const lngPad = (bounds.east - bounds.west) * 0.25;
  const isNearOverlay = (pt: LatLng) =>
    pt.lat >= bounds.south - latPad &&
    pt.lat <= bounds.north + latPad &&
    pt.lng >= bounds.west - lngPad &&
    pt.lng <= bounds.east + lngPad;

  const waypoints: ControlWaypoint[] = [];
  let geocodedHits = 0;

  for (let i = 0; i < vision.orderedAnchors.length; i++) {
    const anchor = vision.orderedAnchors[i];
    onProgress?.(`Locating anchor ${i + 1} of ${vision.orderedAnchors.length}: ${anchor.label}...`);

    const projected = imageRelativeToLatLng(anchor.relativeX, anchor.relativeY, transform);
    let chosen: LatLng = projected;

    if (anchor.query && anchor.query.length >= 4) {
      const hit = await geocodeNominatim(
        vision.city && !anchor.query.toLowerCase().includes(vision.city.toLowerCase())
          ? `${anchor.query}, ${vision.city}`
          : anchor.query,
        bounds
      );
      if (hit && isNearOverlay(hit)) {
        const maxAgreeDist = Math.max(
          850,
          Math.min(transform.widthMeters, transform.heightMeters) * 0.25
        );
        if (distanceMeters(hit, projected) <= maxAgreeDist) {
          chosen = { lat: hit.lat, lng: hit.lng };
          geocodedHits++;
        }
      }
      if (i < vision.orderedAnchors.length - 1) {
        await sleep(320);
      }
    }

    const kind: ControlWaypoint['kind'] =
      i === 0
        ? 'start'
        : i === vision.orderedAnchors.length - 1
          ? 'finish'
          : anchor.role === 'turnaround'
            ? 'turnaround'
            : 'via';

    waypoints.push({
      id: `wp_v_${Date.now().toString(36)}_${i}`,
      lat: chosen.lat,
      lng: chosen.lng,
      kind,
      label: anchor.mileHint ? `${anchor.label} (${anchor.mileHint})` : anchor.label,
    });
  }

  const segments: RouteSegment[] = [];
  let fallbackCount = 0;
  let detourCount = 0;

  for (let i = 0; i < waypoints.length - 1; i++) {
    onProgress?.(
      `Snapping draft segment ${i + 1} of ${waypoints.length - 1} via ${profileLabel(profile)}...`
    );
    const a = waypoints[i];
    const b = waypoints[i + 1];
    const routed = await routeFootSegment(a, b, { profile, detourGuard: true });
    if (routed.detourFallback) detourCount++;
    else if (routed.fallback) fallbackCount++;

    if (profile === 'street-snap' && !routed.fallback) {
      if (i === 0 && routed.snappedFrom) {
        waypoints[0] = {
          ...waypoints[0],
          lat: routed.snappedFrom.lat,
          lng: routed.snappedFrom.lng,
        };
      }
      if (routed.snappedTo) {
        waypoints[i + 1] = {
          ...waypoints[i + 1],
          lat: routed.snappedTo.lat,
          lng: routed.snappedTo.lng,
        };
      }
    }

    segments.push({
      id: `seg_${a.id}_${b.id}`,
      fromId: a.id,
      toId: b.id,
      mode: routed.fallback ? 'freehand' : 'road',
      coords: routed.coords,
      distanceMeters: routed.distanceMeters,
      routingStatus: routed.fallback ? 'fallback' : 'ok',
    });
    if (profile !== 'street-snap' && i < waypoints.length - 2) {
      await sleep(160);
    }
  }

  const draftNote = `AI Draft (${vision.confidence} confidence · ${waypoints.length} anchors, ${geocodedHits} geocoded via ${profileLabel(profile)}). Review and drag pins to fine-tune turns.`;

  return {
    waypoints,
    segments,
    courseName: vision.courseName || undefined,
    draftNote,
    fallbackCount,
    detourCount,
  };
}
