import type { ControlWaypoint, LatLng, OverlayTransform } from '../types/studio';

export const METERS_PER_MILE = 1609.344;
export const EARTH_RADIUS_M = 6371008.8;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function distanceMeters(a: LatLng, b: LatLng): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function polylineDistanceMeters(points: LatLng[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += distanceMeters(points[i - 1], points[i]);
  }
  return total;
}

export function bearingDegrees(a: LatLng, b: LatLng): number {
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * RAD_TO_DEG) + 360) % 360;
}

export function angleDeltaDegrees(b1: number, b2: number): number {
  const diff = Math.abs(b1 - b2) % 360;
  return diff > 180 ? 360 - diff : diff;
}

export function metersPerDegreeLat(): number {
  return 111320;
}

export function metersPerDegreeLng(lat: number): number {
  return 111320 * Math.max(0.05, Math.cos(lat * DEG_TO_RAD));
}

function projectToLocalMeters(points: LatLng[], refLat: number, refLng: number): Array<{ x: number; y: number }> {
  const mLat = metersPerDegreeLat();
  const mLng = metersPerDegreeLng(refLat);
  return points.map((p) => ({
    x: (p.lng - refLng) * mLng,
    y: (p.lat - refLat) * mLat,
  }));
}

function perpendicularDistanceSq(
  p: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number }
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) {
    const px = p.x - a.x;
    const py = p.y - a.y;
    return px * px + py * py;
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  const ex = p.x - projX;
  const ey = p.y - projY;
  return ex * ex + ey * ey;
}

/**
 * Douglas-Peucker simplification in real-world meters.
 * Optionally preserves pinned indices (e.g., out-and-back turnarounds) so reversals never collapse.
 */
export function simplifyDouglasPeuckerMeters(
  points: LatLng[],
  toleranceMeters: number,
  pinnedIndices?: Set<number>
): LatLng[] {
  if (points.length <= 2 || toleranceMeters <= 0) {
    return points.slice();
  }

  const ref = points[Math.floor(points.length / 2)];
  const projected = projectToLocalMeters(points, ref.lat, ref.lng);
  const tolSq = toleranceMeters * toleranceMeters;

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  // Split DP runs at any pinned indices so reversals / loops are preserved exactly
  const splitPoints: number[] = [0];
  if (pinnedIndices && pinnedIndices.size > 0) {
    const sorted = Array.from(pinnedIndices)
      .filter((idx) => idx > 0 && idx < points.length - 1)
      .sort((a, b) => a - b);
    for (const idx of sorted) {
      keep[idx] = 1;
      splitPoints.push(idx);
    }
  }
  splitPoints.push(points.length - 1);

  const stack: Array<[number, number]> = [];
  for (let s = 0; s < splitPoints.length - 1; s++) {
    if (splitPoints[s + 1] - splitPoints[s] > 1) {
      stack.push([splitPoints[s], splitPoints[s + 1]]);
    }
  }

  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDistSq = -1;
    let maxIdx = -1;
    const a = projected[start];
    const b = projected[end];

    for (let i = start + 1; i < end; i++) {
      const dSq = perpendicularDistanceSq(projected[i], a, b);
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        maxIdx = i;
      }
    }

    if (maxDistSq > tolSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      if (maxIdx - start > 1) stack.push([start, maxIdx]);
      if (end - maxIdx > 1) stack.push([maxIdx, end]);
    }
  }

  const out: LatLng[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

/**
 * Deduplicate near-identical consecutive points (< minSpacingMeters apart).
 */
export function filterJitterPoints(points: LatLng[], minSpacingMeters = 3): LatLng[] {
  if (points.length <= 2) return points.slice();
  const out: LatLng[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    if (distanceMeters(out[out.length - 1], points[i]) >= minSpacingMeters) {
      out.push(points[i]);
    }
  }
  const last = points[points.length - 1];
  if (distanceMeters(out[out.length - 1], last) >= 0.5) {
    out.push(last);
  }
  return out;
}

/**
 * Detect reversal / out-and-back turnaround indices on a cleaned track.
 */
export function detectReversalIndices(points: LatLng[]): number[] {
  if (points.length < 5) return [];
  const reversals: number[] = [];
  const windowMeters = 55;
  let lastReversalDist = -9999;

  // Precompute cumulative distance
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + distanceMeters(points[i - 1], points[i]));
  }

  for (let i = 2; i < points.length - 2; i++) {
    if (cum[i] - lastReversalDist < 150) continue;

    // Look backward ~windowMeters and forward ~windowMeters
    let backIdx = i - 1;
    while (backIdx > 0 && cum[i] - cum[backIdx] < windowMeters) {
      backIdx--;
    }
    let fwdIdx = i + 1;
    while (fwdIdx < points.length - 1 && cum[fwdIdx] - cum[i] < windowMeters) {
      fwdIdx++;
    }

    if (cum[i] - cum[backIdx] < 25 || cum[fwdIdx] - cum[i] < 25) continue;

    const bIn = bearingDegrees(points[backIdx], points[i]);
    const bOut = bearingDegrees(points[i], points[fwdIdx]);
    const delta = angleDeltaDegrees(bIn, bOut);

    if (delta >= 138) {
      // Pick the local apex within +/- 3 points around i
      let apexIdx = i;
      let maxDistFromBack = distanceMeters(points[backIdx], points[i]);
      for (let k = Math.max(1, i - 3); k <= Math.min(points.length - 2, i + 3); k++) {
        const d = distanceMeters(points[backIdx], points[k]);
        if (d > maxDistFromBack) {
          maxDistFromBack = d;
          apexIdx = k;
        }
      }
      reversals.push(apexIdx);
      lastReversalDist = cum[apexIdx];
    }
  }

  return reversals;
}

export interface DirectionalGpxLeg {
  coords: LatLng[];
  endsAtTurnaround: boolean;
}

/**
 * Prepares a messy GPX track for chunked OSRM map matching:
 * 1. Filters jitter
 * 2. Detects out-and-back reversals and splits into ordered legs so overlapping roads never collapse
 * 3. Lightly simplifies & subsamples each leg so chunks stay <= maxPointsPerChunk with 1-point overlap
 */
export function extractGpxDirectionalLegs(
  rawPoints: LatLng[],
  maxPointsPerChunk = 72
): { legs: DirectionalGpxLeg[]; turnaroundCoords: LatLng[] } {
  const cleaned = filterJitterPoints(rawPoints, 5);
  if (cleaned.length <= 2) {
    return {
      legs: [{ coords: cleaned, endsAtTurnaround: false }],
      turnaroundCoords: [],
    };
  }

  const reversals = detectReversalIndices(cleaned);
  const turnaroundCoords = reversals.map((idx) => cleaned[idx]);

  const splitIndices = [0, ...reversals, cleaned.length - 1];
  const legs: DirectionalGpxLeg[] = [];

  for (let s = 0; s < splitIndices.length - 1; s++) {
    const startIdx = splitIndices[s];
    const endIdx = splitIndices[s + 1];
    if (endIdx <= startIdx) continue;

    const rawSlice = cleaned.slice(startIdx, endIdx + 1);
    const endsAtTurnaround = s < splitIndices.length - 2;

    // Lightly simplify to 8m to remove GPS squiggles while keeping every street turn
    let simplified = simplifyDouglasPeuckerMeters(rawSlice, 8);
    if (simplified.length < 2) {
      simplified = [rawSlice[0], rawSlice[rawSlice.length - 1]];
    }

    // Also densify any unusually long straight gaps (> 450m) with a midpoint for reliable map matching
    const balanced: LatLng[] = [simplified[0]];
    for (let i = 1; i < simplified.length; i++) {
      const prev = balanced[balanced.length - 1];
      const next = simplified[i];
      const d = distanceMeters(prev, next);
      if (d > 450) {
        const steps = Math.min(8, Math.ceil(d / 350));
        for (let k = 1; k < steps; k++) {
          const t = k / steps;
          balanced.push({
            lat: prev.lat + (next.lat - prev.lat) * t,
            lng: prev.lng + (next.lng - prev.lng) * t,
          });
        }
      }
      balanced.push(next);
    }

    // Split into chunks of <= maxPointsPerChunk with 1-point overlap
    if (balanced.length <= maxPointsPerChunk) {
      legs.push({ coords: balanced, endsAtTurnaround });
    } else {
      let cursor = 0;
      while (cursor < balanced.length - 1) {
        const nextCursor = Math.min(balanced.length - 1, cursor + maxPointsPerChunk - 1);
        const chunk = balanced.slice(cursor, nextCursor + 1);
        legs.push({
          coords: chunk,
          endsAtTurnaround: endsAtTurnaround && nextCursor === balanced.length - 1,
        });
        cursor = nextCursor;
      }
    }
  }

  return { legs, turnaroundCoords };
}

/**
 * Extracts sparse editable control waypoints from road-snapped/matched geometry.
 * Keeps Start, Finish, turnaround pins, and key corners so the user edits 15–55 clean pins
 * rather than hundreds of dense road vertices.
 */
export function extractSparseControlWaypoints(
  matchedLegGeometries: Array<{ coords: LatLng[]; endsAtTurnaround: boolean }>
): ControlWaypoint[] {
  const waypoints: ControlWaypoint[] = [];
  const makeId = (i: number) => `wp_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 6)}`;

  const pushUnique = (pt: LatLng, kind: ControlWaypoint['kind'], label?: string) => {
    const prev = waypoints[waypoints.length - 1];
    if (prev && distanceMeters(prev, pt) < 18 && kind !== 'turnaround' && kind !== 'finish') {
      return;
    }
    waypoints.push({
      id: makeId(waypoints.length),
      lat: pt.lat,
      lng: pt.lng,
      kind,
      label,
    });
  };

  for (let legIdx = 0; legIdx < matchedLegGeometries.length; legIdx++) {
    const { coords, endsAtTurnaround } = matchedLegGeometries[legIdx];
    if (coords.length < 2) continue;

    if (legIdx === 0) {
      pushUnique(coords[0], 'start', 'Start');
    }

    // Simplify leg fairly aggressively (~35m) to find structural turns/corners
    const coarse = simplifyDouglasPeuckerMeters(coords, 35);
    let distSinceLastPin = 0;

    for (let i = 1; i < coarse.length - 1; i++) {
      const prev = coarse[i - 1];
      const curr = coarse[i];
      const next = coarse[i + 1];

      const segIn = distanceMeters(prev, curr);
      const segOut = distanceMeters(curr, next);
      distSinceLastPin += segIn;

      const b1 = bearingDegrees(prev, curr);
      const b2 = bearingDegrees(curr, next);
      const turnAngle = angleDeltaDegrees(b1, b2);

      // Keep sharp turns, significant corners after >= 180m, or long straight anchors every 1.4km
      const isSignificantTurn = turnAngle >= 34 && segIn >= 60 && segOut >= 60 && distSinceLastPin >= 160;
      const isLongRunAnchor = distSinceLastPin >= 1450;

      if (isSignificantTurn || isLongRunAnchor) {
        pushUnique(curr, 'via');
        distSinceLastPin = 0;
      }
    }

    const endPt = coords[coords.length - 1];
    if (endsAtTurnaround) {
      pushUnique(endPt, 'turnaround', 'Turnaround');
    } else if (legIdx === matchedLegGeometries.length - 1) {
      pushUnique(endPt, 'finish', 'Finish');
    }
  }

  // Ensure start and finish kinds are assigned accurately
  if (waypoints.length >= 1) {
    waypoints[0].kind = 'start';
    waypoints[0].label = waypoints[0].label || 'Start';
  }
  if (waypoints.length >= 2) {
    waypoints[waypoints.length - 1].kind = 'finish';
    waypoints[waypoints.length - 1].label = 'Finish';
  }

  // If still overly dense (> 65 pins on an intricate city marathon), thin non-turnaround intermediate pins
  if (waypoints.length > 65) {
    const thinned: ControlWaypoint[] = [waypoints[0]];
    const stride = Math.ceil((waypoints.length - 2) / 55);
    for (let i = 1; i < waypoints.length - 1; i++) {
      if (waypoints[i].kind === 'turnaround' || i % stride === 0) {
        thinned.push(waypoints[i]);
      }
    }
    thinned.push(waypoints[waypoints.length - 1]);
    return thinned;
  }

  return waypoints;
}

/**
 * Convert geographic bounding box (south, west, north, east) + image dimensions into an OverlayTransform
 * preserving the image's natural aspect ratio.
 */
export function transformFromBounds(
  bounds: { south: number; west: number; north: number; east: number },
  imageWidth: number,
  imageHeight: number
): OverlayTransform {
  const centerLat = (bounds.south + bounds.north) / 2;
  const centerLng = (bounds.west + bounds.east) / 2;
  const boxHeightM = Math.max(200, (bounds.north - bounds.south) * metersPerDegreeLat());
  const boxWidthM = Math.max(200, (bounds.east - bounds.west) * metersPerDegreeLng(centerLat));

  const aspect = imageWidth > 0 && imageHeight > 0 ? imageWidth / imageHeight : 1;
  let widthMeters = boxWidthM;
  let heightMeters = boxWidthM / aspect;

  // Fit inside or match average scale of bounding box
  if (heightMeters > boxHeightM * 1.25) {
    heightMeters = boxHeightM;
    widthMeters = boxHeightM * aspect;
  }

  return {
    centerLat,
    centerLng,
    widthMeters,
    heightMeters,
    rotationDeg: 0,
  };
}

/**
 * Compute axis-aligned geographic bounding box (SW/NE) enclosing a rotated overlay transform.
 */
export function overlayBoundsFromTransform(transform: OverlayTransform): {
  south: number;
  west: number;
  north: number;
  east: number;
} {
  const corners = [
    imageRelativeToLatLng(0, 0, transform),
    imageRelativeToLatLng(1, 0, transform),
    imageRelativeToLatLng(1, 1, transform),
    imageRelativeToLatLng(0, 1, transform),
  ];
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const c of corners) {
    if (c.lat < south) south = c.lat;
    if (c.lat > north) north = c.lat;
    if (c.lng < west) west = c.lng;
    if (c.lng > east) east = c.lng;
  }
  return { south, west, north, east };
}

/**
 * Maps a normalized point (u in [0..1] left->right, v in [0..1] top->bottom) on the overlay image
 * into WGS84 LatLng given the overlay's center, metric size, and clockwise rotationDeg.
 */
export function imageRelativeToLatLng(u: number, v: number, transform: OverlayTransform): LatLng {
  // Local unrotated offset from image center in meters (+x east, +y north)
  const dx = (u - 0.5) * transform.widthMeters;
  const dy = (0.5 - v) * transform.heightMeters;

  // CSS rotate(theta deg) rotates clockwise visually; in (x=east, y=north) math coordinates that is -theta
  const rad = -transform.rotationDeg * DEG_TO_RAD;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;

  const lat = transform.centerLat + ry / metersPerDegreeLat();
  const lng = transform.centerLng + rx / metersPerDegreeLng(transform.centerLat);
  return { lat, lng };
}

/**
 * Inverse of imageRelativeToLatLng: converts a WGS84 LatLng clicked directly on the map
 * into normalized overlay image coordinates (u in [0..1] left->right, v in [0..1] top->bottom).
 */
export function latLngToImageRelative(
  pt: LatLng,
  transform: OverlayTransform
): { u: number; v: number } {
  const rx = (pt.lng - transform.centerLng) * metersPerDegreeLng(transform.centerLat);
  const ry = (pt.lat - transform.centerLat) * metersPerDegreeLat();

  const invRad = transform.rotationDeg * DEG_TO_RAD;
  const cos = Math.cos(invRad);
  const sin = Math.sin(invRad);

  const dx = rx * cos - ry * sin;
  const dy = rx * sin + ry * cos;

  const u = 0.5 + dx / Math.max(1, transform.widthMeters);
  const v = 0.5 - dy / Math.max(1, transform.heightMeters);
  return { u, v };
}

/**
 * Computes exact OverlayTransform (center, scale, rotation) from 2 image anchor clicks
 * and 2 matching OSM map anchor clicks via 2D similarity transformation.
 */
export function computeTwoPointOverlayTransform(
  imageWidth: number,
  imageHeight: number,
  imgPt1: { u: number; v: number },
  imgPt2: { u: number; v: number },
  mapPt1: LatLng,
  mapPt2: LatLng
): OverlayTransform | null {
  const safeW = Math.max(1, imageWidth);
  const safeH = Math.max(1, imageHeight);

  // Image local coordinates centered at (0,0) with +x right, +y up (in pixels)
  const p1x = (imgPt1.u - 0.5) * safeW;
  const p1y = (0.5 - imgPt1.v) * safeH;
  const p2x = (imgPt2.u - 0.5) * safeW;
  const p2y = (0.5 - imgPt2.v) * safeH;

  const ipDx = p2x - p1x;
  const ipDy = p2y - p1y;
  const imgDistPx = Math.hypot(ipDx, ipDy);
  if (imgDistPx < 4) return null;

  // Map local metric coordinates centered at mapPt1 with +x east, +y north
  const refLat = (mapPt1.lat + mapPt2.lat) / 2;
  const mLat = metersPerDegreeLat();
  const mLng = metersPerDegreeLng(refLat);

  const mapDx = (mapPt2.lng - mapPt1.lng) * mLng;
  const mapDy = (mapPt2.lat - mapPt1.lat) * mLat;
  const mapDistM = Math.hypot(mapDx, mapDy);
  if (mapDistM < 5) return null;

  // Scale: meters per image pixel
  const metersPerPx = mapDistM / imgDistPx;

  // Angle of vector in image space (+y up) vs map space (+y north)
  const imgAngle = Math.atan2(ipDy, ipDx);
  const mapAngle = Math.atan2(mapDy, mapDx);

  // Counter-clockwise math rotation from image vector to map vector
  const mathRotRad = mapAngle - imgAngle;
  // CSS clockwise rotation in degrees normalized to [-180, 180]
  let rotationDeg = -(mathRotRad * RAD_TO_DEG);
  while (rotationDeg > 180) rotationDeg -= 360;
  while (rotationDeg < -180) rotationDeg += 360;

  // Find image center in map metric space relative to mapPt1:
  // mapPt1 = center + R(mathRotRad) * (p1 * metersPerPx)
  // => center = mapPt1 - R(mathRotRad) * (p1 * metersPerPx)
  const cos = Math.cos(mathRotRad);
  const sin = Math.sin(mathRotRad);
  const p1mX = p1x * metersPerPx;
  const p1mY = p1y * metersPerPx;
  const rotP1X = p1mX * cos - p1mY * sin;
  const rotP1Y = p1mX * sin + p1mY * cos;

  const centerLat = mapPt1.lat - rotP1Y / mLat;
  const centerLng = mapPt1.lng - rotP1X / mLng;

  return {
    centerLat,
    centerLng,
    widthMeters: safeW * metersPerPx,
    heightMeters: safeH * metersPerPx,
    rotationDeg: Math.round(rotationDeg * 10) / 10,
  };
}

export interface InterpolatedMarker {
  index: number;
  label: string;
  lat: number;
  lng: number;
  ele: number | null;
  distanceMeters: number;
}

/**
 * Walks cumulative distance along the exported polyline and interpolates Mile or KM markers.
 */
export function interpolateDistanceMarkers(
  points: LatLng[],
  elevations: Array<number | null>,
  unit: 'miles' | 'km'
): InterpolatedMarker[] {
  if (points.length < 2) return [];
  const stepMeters = unit === 'miles' ? METERS_PER_MILE : 1000;
  const prefix = unit === 'miles' ? 'Mile' : 'KM';

  const markers: InterpolatedMarker[] = [];
  let nextMarkIdx = 1;
  let targetDist = stepMeters;
  let cumDist = 0;

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segDist = distanceMeters(a, b);
    if (segDist <= 0.001) continue;

    while (cumDist + segDist >= targetDist) {
      const ratio = (targetDist - cumDist) / segDist;
      const lat = a.lat + (b.lat - a.lat) * ratio;
      const lng = a.lng + (b.lng - a.lng) * ratio;
      const e1 = elevations[i - 1];
      const e2 = elevations[i];
      const ele =
        typeof e1 === 'number' && typeof e2 === 'number' ? e1 + (e2 - e1) * ratio : null;

      markers.push({
        index: nextMarkIdx,
        label: `${prefix} ${nextMarkIdx}`,
        lat,
        lng,
        ele,
        distanceMeters: targetDist,
      });
      nextMarkIdx++;
      targetDist = nextMarkIdx * stepMeters;
    }

    cumDist += segDist;
  }

  return markers;
}

export function computeElevationStats(values: Array<number | null>): {
  populatedCount: number;
  gainMeters: number;
  lossMeters: number;
  minMeters: number | null;
  maxMeters: number | null;
} {
  let populatedCount = 0;
  let gainMeters = 0;
  let lossMeters = 0;
  let minMeters: number | null = null;
  let maxMeters: number | null = null;
  let anchor: number | null = null;

  const noiseDeadband = 1.2; // meters, prevents small DEM micro-jitter inflating gain

  for (const val of values) {
    if (typeof val !== 'number' || !Number.isFinite(val)) continue;
    populatedCount++;
    if (minMeters === null || val < minMeters) minMeters = val;
    if (maxMeters === null || val > maxMeters) maxMeters = val;

    if (anchor === null) {
      anchor = val;
      continue;
    }

    const diff = val - anchor;
    if (diff >= noiseDeadband) {
      gainMeters += diff;
      anchor = val;
    } else if (diff <= -noiseDeadband) {
      lossMeters += Math.abs(diff);
      anchor = val;
    }
  }

  return { populatedCount, gainMeters, lossMeters, minMeters, maxMeters };
}

/**
 * Formats distance cleanly for toolbar and summary readouts.
 */
export function metersToMiles(m: number): number {
  return m / METERS_PER_MILE;
}

export function metersToKm(m: number): number {
  return m / 1000;
}

export function metersToFeet(m: number): number {
  return m * 3.280839895;
}
