import type { LatLng } from '../types/studio';
import {
  distanceMeters,
  metersPerDegreeLat,
  metersPerDegreeLng,
  polylineDistanceMeters,
} from './geo';

export type WayTier = 'street' | 'trail' | 'sidewalk';

export interface OsmStreetWay {
  id: number;
  highway: string;
  name?: string;
  layer: number;
  isTunnel: boolean;
  isPath: boolean;
  tier: WayTier;
  nodeIds: number[];
  coords: LatLng[];
}

interface RawServerStreetWay {
  id: number;
  highway: string;
  name?: string;
  layer: number;
  isTunnel: boolean;
  isPath: boolean;
  tier?: WayTier;
  nodeIds: number[];
  coords: Array<[number, number]>;
}

const TILE_DEG = 0.02; // ~2.2 km lat x ~1.6 km lng per cached tile
const MAX_CACHED_TILES = 160;
const tileCache = new Map<string, OsmStreetWay[]>();
const inflightTileFetches = new Map<string, Promise<OsmStreetWay[]>>();

function tileKey(tx: number, ty: number): string {
  return `v2:${tx}:${ty}`;
}

function hydrateWays(rawWays: RawServerStreetWay[]): OsmStreetWay[] {
  const out: OsmStreetWay[] = [];
  for (const w of rawWays) {
    if (!Array.isArray(w.coords) || !Array.isArray(w.nodeIds) || w.coords.length < 2) continue;
    const tier: WayTier =
      w.tier === 'street' || w.tier === 'trail' || w.tier === 'sidewalk'
        ? w.tier
        : w.isPath
          ? 'trail'
          : 'street';
    out.push({
      id: w.id,
      highway: w.highway,
      name: w.name,
      layer: typeof w.layer === 'number' ? w.layer : 0,
      isTunnel: Boolean(w.isTunnel),
      isPath: Boolean(w.isPath),
      tier,
      nodeIds: w.nodeIds,
      coords: w.coords.map(([lat, lng]) => ({ lat, lng })),
    });
  }
  return out;
}

async function fetchBboxWaysFromServer(
  south: number,
  west: number,
  north: number,
  east: number
): Promise<OsmStreetWay[]> {
  const params = new URLSearchParams({
    v: '2',
    south: south.toFixed(5),
    west: west.toFixed(5),
    north: north.toFixed(5),
    east: east.toFixed(5),
  });
  const res = await fetch(`/api/osm/streets?${params.toString()}`);
  const data = (await res.json().catch(() => ({}))) as {
    ways?: RawServerStreetWay[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Street geometry request failed (HTTP ${res.status}).`);
  }
  return hydrateWays(Array.isArray(data.ways) ? data.ways : []);
}

async function fetchTile(tx: number, ty: number): Promise<OsmStreetWay[]> {
  const key = tileKey(tx, ty);
  const existing = tileCache.get(key);
  if (existing) return existing;

  const inflight = inflightTileFetches.get(key);
  if (inflight) return inflight;

  const south = ty * TILE_DEG;
  const north = (ty + 1) * TILE_DEG;
  const west = tx * TILE_DEG;
  const east = (tx + 1) * TILE_DEG;

  const promise = fetchBboxWaysFromServer(south, west, north, east)
    .then((ways) => {
      if (tileCache.size >= MAX_CACHED_TILES) {
        const oldest = tileCache.keys().next().value;
        if (oldest) tileCache.delete(oldest);
      }
      tileCache.set(key, ways);
      return ways;
    })
    .finally(() => {
      inflightTileFetches.delete(key);
    });

  inflightTileFetches.set(key, promise);
  return promise;
}

/**
 * Fetches and caches OpenStreetMap street + major park path ways covering a bounding box.
 * Uses a 0.02 deg tile grid so repeated clicks/drags in the same neighborhood are instant.
 */
export async function loadStreetWaysForBounds(
  south: number,
  west: number,
  north: number,
  east: number
): Promise<OsmStreetWay[]> {
  const txMin = Math.floor(west / TILE_DEG);
  const txMax = Math.floor(east / TILE_DEG);
  const tyMin = Math.floor(south / TILE_DEG);
  const tyMax = Math.floor(north / TILE_DEG);

  const tiles: Array<{ tx: number; ty: number }> = [];
  for (let tx = txMin; tx <= txMax; tx++) {
    for (let ty = tyMin; ty <= tyMax; ty++) {
      tiles.push({ tx, ty });
    }
  }

  let allLists: OsmStreetWay[][] = [];

  if (tiles.length <= 12) {
    // Fetch missing tiles with bounded concurrency (max 3) to stay friendly to Overpass
    const results: OsmStreetWay[][] = new Array(tiles.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(3, tiles.length) }, async () => {
      while (cursor < tiles.length) {
        const idx = cursor++;
        const { tx, ty } = tiles[idx];
        results[idx] = await fetchTile(tx, ty);
      }
    });
    await Promise.all(workers);
    allLists = results;
  } else {
    // Wide single span: fetch direct bbox (clamped to server max 0.24 deg)
    if (north - south > 0.24 || east - west > 0.24) {
      throw new Error('Segment is too long for single-step Street Snap (place an intermediate pin).');
    }
    allLists = [await fetchBboxWaysFromServer(south, west, north, east)];
  }

  // Deduplicate ways by OSM way ID
  const byId = new Map<number, OsmStreetWay>();
  for (const list of allLists) {
    for (const w of list) {
      if (!byId.has(w.id)) {
        byId.set(w.id, w);
      }
    }
  }
  return Array.from(byId.values());
}

/**
 * Silently preloads OSM street tiles for the visible map viewport so subsequent
 * cursor hover previews, clicks, and pin drags snap instantaneously (< 5ms).
 */
export async function preloadStreetWaysForBounds(
  south: number,
  west: number,
  north: number,
  east: number
): Promise<void> {
  if (north - south > 0.14 || east - west > 0.14) return;
  try {
    await loadStreetWaysForBounds(south, west, north, east);
  } catch {
    // Non-blocking background warm-up; ignore transient errors
  }
}

/**
 * Returns cached OSM ways from tiles immediately covering pt (plus neighbor tile if near a tile boundary).
 * Purely synchronous — executes in < 1ms.
 */
function getCachedWaysNearPoint(pt: LatLng, radiusMeters = 120): OsmStreetWay[] {
  const mLat = metersPerDegreeLat();
  const mLng = metersPerDegreeLng(pt.lat);
  const dLat = radiusMeters / mLat;
  const dLng = radiusMeters / mLng;

  const txMin = Math.floor((pt.lng - dLng) / TILE_DEG);
  const txMax = Math.floor((pt.lng + dLng) / TILE_DEG);
  const tyMin = Math.floor((pt.lat - dLat) / TILE_DEG);
  const tyMax = Math.floor((pt.lat + dLat) / TILE_DEG);

  const byId = new Map<number, OsmStreetWay>();
  for (let tx = txMin; tx <= txMax; tx++) {
    for (let ty = tyMin; ty <= tyMax; ty++) {
      const list = tileCache.get(tileKey(tx, ty));
      if (!list) continue;
      for (const w of list) {
        if (!byId.has(w.id)) byId.set(w.id, w);
      }
    }
  }
  return Array.from(byId.values());
}

interface EdgeCandidate {
  way: OsmStreetWay;
  segIdx: number;
  uId: number;
  vId: number;
  t: number; // 0..1 along (u -> v)
  point: LatLng;
  snapDistMeters: number;
  score: number;
}

/**
 * Projects a query LatLng orthogonally onto segment (a -> b) in local tangent-plane meters.
 */
function projectPointToEdge(
  pt: LatLng,
  a: LatLng,
  b: LatLng,
  mLat: number,
  mLng: number
): { t: number; point: LatLng; distMeters: number } {
  const ax = (a.lng - pt.lng) * mLng;
  const ay = (a.lat - pt.lat) * mLat;
  const bx = (b.lng - pt.lng) * mLng;
  const by = (b.lat - pt.lat) * mLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  let t = 0;
  if (lenSq > 1e-9) {
    t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
  }

  const px = ax + t * dx;
  const py = ay + t * dy;
  const distMeters = Math.hypot(px, py);

  return {
    t,
    point: {
      lat: a.lat + t * (b.lat - a.lat),
      lng: a.lng + t * (b.lng - a.lng),
    },
    distMeters,
  };
}

/**
 * Finds the best distinct-way street centerline projections within maxSnapMeters of pt.
 * Mildly favors surface streets over underground tunnels/lower-level decks when stacked vertically.
 */
function findNearestStreetCandidates(
  pt: LatLng,
  ways: OsmStreetWay[],
  maxSnapMeters = 65,
  maxCandidates = 5
): EdgeCandidate[] {
  const mLat = metersPerDegreeLat();
  const mLng = metersPerDegreeLng(pt.lat);
  const latDegRadius = (maxSnapMeters + 120) / mLat;
  const lngDegRadius = (maxSnapMeters + 120) / mLng;

  const bestPerWay = new Map<number, EdgeCandidate>();

  for (const way of ways) {
    const coords = way.coords;
    const nodeIds = way.nodeIds;
    const n = coords.length;
    if (n < 2) continue;

    // Favor main streets unless clicking right on a trail/path (or sidewalk when no street/trail is closer)
    const tunnelPenalty = way.isTunnel ? 24 : 0;
    const tierPenalty = way.tier === 'street' ? 0 : way.tier === 'trail' ? 6 : 12;

    let bestForWay: EdgeCandidate | null = null;

    for (let i = 0; i < n - 1; i++) {
      const a = coords[i];
      const b = coords[i + 1];

      // Fast bbox rejection
      const minLat = a.lat < b.lat ? a.lat : b.lat;
      const maxLat = a.lat > b.lat ? a.lat : b.lat;
      if (pt.lat < minLat - latDegRadius || pt.lat > maxLat + latDegRadius) continue;

      const minLng = a.lng < b.lng ? a.lng : b.lng;
      const maxLng = a.lng > b.lng ? a.lng : b.lng;
      if (pt.lng < minLng - lngDegRadius || pt.lng > maxLng + lngDegRadius) continue;

      const proj = projectPointToEdge(pt, a, b, mLat, mLng);
      if (proj.distMeters > maxSnapMeters) continue;

      const score = proj.distMeters + tunnelPenalty + tierPenalty;
      if (!bestForWay || score < bestForWay.score) {
        bestForWay = {
          way,
          segIdx: i,
          uId: nodeIds[i],
          vId: nodeIds[i + 1],
          t: proj.t,
          point: proj.point,
          snapDistMeters: proj.distMeters,
          score,
        };
      }
    }

    if (bestForWay) {
      bestPerWay.set(way.id, bestForWay);
    }
  }

  const sorted = Array.from(bestPerWay.values()).sort((a, b) => a.score - b.score);
  return sorted.slice(0, maxCandidates);
}

export interface SnapPinResult {
  snapped: LatLng;
  didSnap: boolean;
  snapDistMeters: number;
  roadName?: string;
}

/**
 * Synchronously snaps a cursor/drag LatLng onto the nearest already-cached OSM street centerline.
 * Used for real-time magnetic snap previews and zero-flicker click/drop snapping.
 */
export function snapPointToCachedStreetSync(
  pt: LatLng,
  maxSnapMeters = 55
): SnapPinResult {
  const ways = getCachedWaysNearPoint(pt, maxSnapMeters + 90);
  if (ways.length === 0) {
    return { snapped: pt, didSnap: false, snapDistMeters: Infinity };
  }
  const candidates = findNearestStreetCandidates(pt, ways, maxSnapMeters, 1);
  if (candidates.length === 0) {
    return { snapped: pt, didSnap: false, snapDistMeters: Infinity };
  }
  const best = candidates[0];
  return {
    snapped: best.point,
    didSnap: true,
    snapDistMeters: best.snapDistMeters,
    roadName: best.way.name,
  };
}

/**
 * Snaps a single clicked or dragged waypoint directly onto the nearest OSM street/park-path centerline.
 */
export async function snapPointToStreetCenterline(
  pt: LatLng,
  maxSnapMeters = 65
): Promise<SnapPinResult> {
  const mLat = metersPerDegreeLat();
  const mLng = metersPerDegreeLng(pt.lat);
  const padLat = 220 / mLat;
  const padLng = 220 / mLng;

  try {
    const ways = await loadStreetWaysForBounds(
      pt.lat - padLat,
      pt.lng - padLng,
      pt.lat + padLat,
      pt.lng + padLng
    );
    const candidates = findNearestStreetCandidates(pt, ways, maxSnapMeters, 1);
    if (candidates.length === 0) {
      return { snapped: pt, didSnap: false, snapDistMeters: Infinity };
    }
    const best = candidates[0];
    return {
      snapped: best.point,
      didSnap: true,
      snapDistMeters: best.snapDistMeters,
      roadName: best.way.name,
    };
  } catch {
    return { snapped: pt, didSnap: false, snapDistMeters: Infinity };
  }
}

// ---------------- FAST BINARY MIN-HEAP FOR A* ----------------

interface HeapItem {
  id: number;
  f: number;
}

class MinHeap {
  private data: HeapItem[] = [];

  get size(): number {
    return this.data.length;
  }

  push(item: HeapItem) {
    const d = this.data;
    d.push(item);
    let i = d.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (d[parent].f <= d[i].f) break;
      const tmp = d[parent];
      d[parent] = d[i];
      d[i] = tmp;
      i = parent;
    }
  }

  pop(): HeapItem | undefined {
    const d = this.data;
    if (d.length === 0) return undefined;
    const top = d[0];
    const last = d.pop()!;
    if (d.length > 0) {
      d[0] = last;
      let i = 0;
      const len = d.length;
      while (true) {
        const left = (i << 1) + 1;
        const right = left + 1;
        let smallest = i;
        if (left < len && d[left].f < d[smallest].f) smallest = left;
        if (right < len && d[right].f < d[smallest].f) smallest = right;
        if (smallest === i) break;
        const tmp = d[i];
        d[i] = d[smallest];
        d[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

interface GraphEdge {
  to: number;
  cost: number;
}

export interface StreetSnapRouteResult {
  coords: LatLng[];
  distanceMeters: number;
  snappedFrom: LatLng;
  snappedTo: LatLng;
  fallback: boolean;
  error?: string;
}

function runUndirectedStreetAStar(
  from: LatLng,
  to: LatLng,
  ways: OsmStreetWay[],
  maxSnapMeters = 65
): StreetSnapRouteResult | null {
  const startCandidates = findNearestStreetCandidates(from, ways, maxSnapMeters, 5);
  const goalCandidates = findNearestStreetCandidates(to, ways, maxSnapMeters, 5);

  if (startCandidates.length === 0 || goalCandidates.length === 0) {
    return null;
  }

  // Build compact integer-indexed undirected graph from OSM nodeIds (ignoring all traffic rules/oneways)
  const osmIdToIdx = new Map<number, number>();
  const nodeCoords: LatLng[] = [];
  const adj: GraphEdge[][] = [];

  const getOrAddNode = (osmId: number, pt: LatLng): number => {
    const existing = osmIdToIdx.get(osmId);
    if (existing !== undefined) return existing;
    const idx = nodeCoords.length;
    osmIdToIdx.set(osmId, idx);
    nodeCoords.push(pt);
    adj.push([]);
    return idx;
  };

  const getWayWeightFactor = (way: OsmStreetWay): number => {
    const base = way.tier === 'street' ? 1.0 : way.tier === 'trail' ? 1.04 : 1.14;
    return way.isTunnel ? base + 0.18 : base;
  };

  const getTierEntryPenalty = (way: OsmStreetWay): number => {
    const tierPen = way.tier === 'street' ? 0 : way.tier === 'trail' ? 6 : 12;
    return (way.isTunnel ? 22 : 0) + tierPen;
  };

  for (const way of ways) {
    const { nodeIds, coords } = way;
    const weightFactor = getWayWeightFactor(way);

    for (let i = 0; i < nodeIds.length - 1; i++) {
      const u = getOrAddNode(nodeIds[i], coords[i]);
      const v = getOrAddNode(nodeIds[i + 1], coords[i + 1]);
      if (u === v) continue;
      const dist = distanceMeters(coords[i], coords[i + 1]);
      const cost = Math.max(0.1, dist * weightFactor);
      adj[u].push({ to: v, cost });
      adj[v].push({ to: u, cost });
    }
  }

  // Create virtual super-source, per-candidate start nodes, per-candidate goal nodes, and super-goal
  const addVirtualNode = (pt: LatLng): number => {
    const idx = nodeCoords.length;
    nodeCoords.push(pt);
    adj.push([]);
    return idx;
  };

  const superStart = addVirtualNode(from);
  const superGoal = addVirtualNode(to);

  const startVirtuals: Array<{ idx: number; cand: EdgeCandidate }> = [];
  for (const cand of startCandidates) {
    const sIdx = addVirtualNode(cand.point);
    startVirtuals.push({ idx: sIdx, cand });
    // Entry penalty rewards snapping close & favoring main streets unless clicking right on a trail
    const entryCost = cand.snapDistMeters * 1.4 + getTierEntryPenalty(cand.way);
    adj[superStart].push({ to: sIdx, cost: entryCost });

    const u = osmIdToIdx.get(cand.uId);
    const v = osmIdToIdx.get(cand.vId);
    if (u !== undefined && v !== undefined) {
      const segLen = distanceMeters(nodeCoords[u], nodeCoords[v]);
      const wf = getWayWeightFactor(cand.way);
      const costToU = Math.max(0.05, cand.t * segLen * wf);
      const costToV = Math.max(0.05, (1 - cand.t) * segLen * wf);
      adj[sIdx].push({ to: u, cost: costToU });
      adj[sIdx].push({ to: v, cost: costToV });
    }
  }

  const goalVirtuals: Array<{ idx: number; cand: EdgeCandidate }> = [];
  for (const cand of goalCandidates) {
    const gIdx = addVirtualNode(cand.point);
    goalVirtuals.push({ idx: gIdx, cand });
    const exitCost = cand.snapDistMeters * 1.4 + getTierEntryPenalty(cand.way);
    adj[gIdx].push({ to: superGoal, cost: exitCost });

    const u = osmIdToIdx.get(cand.uId);
    const v = osmIdToIdx.get(cand.vId);
    if (u !== undefined && v !== undefined) {
      const segLen = distanceMeters(nodeCoords[u], nodeCoords[v]);
      const wf = getWayWeightFactor(cand.way);
      const costFromU = Math.max(0.05, cand.t * segLen * wf);
      const costFromV = Math.max(0.05, (1 - cand.t) * segLen * wf);
      adj[u].push({ to: gIdx, cost: costFromU });
      adj[v].push({ to: gIdx, cost: costFromV });
    }
  }

  // Direct connection when start and goal snap onto the exact same OSM edge segment
  for (const sv of startVirtuals) {
    for (const gv of goalVirtuals) {
      if (sv.cand.way.id === gv.cand.way.id && sv.cand.segIdx === gv.cand.segIdx) {
        const directOnEdge = distanceMeters(sv.cand.point, gv.cand.point);
        const wf = getWayWeightFactor(sv.cand.way);
        adj[sv.idx].push({ to: gv.idx, cost: Math.max(0.05, directOnEdge * wf) });
      }
    }
  }

  // Run A* from superStart to superGoal
  const totalNodes = nodeCoords.length;
  const gScore = new Float64Array(totalNodes);
  gScore.fill(Infinity);
  const prev = new Int32Array(totalNodes);
  prev.fill(-1);
  const visited = new Uint8Array(totalNodes);

  gScore[superStart] = 0;
  const heap = new MinHeap();
  heap.push({ id: superStart, f: distanceMeters(from, to) });

  let found = false;
  while (heap.size > 0) {
    const cur = heap.pop()!;
    const u = cur.id;
    if (visited[u]) continue;
    visited[u] = 1;

    if (u === superGoal) {
      found = true;
      break;
    }

    const baseG = gScore[u];
    const edges = adj[u];
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (visited[e.to]) continue;
      const ng = baseG + e.cost;
      if (ng < gScore[e.to]) {
        gScore[e.to] = ng;
        prev[e.to] = u;
        const h = e.to === superGoal ? 0 : distanceMeters(nodeCoords[e.to], to);
        heap.push({ id: e.to, f: ng + h });
      }
    }
  }

  if (!found) return null;

  // Reconstruct node index path excluding superStart and superGoal
  const revPath: number[] = [];
  let curNode = prev[superGoal];
  while (curNode !== -1 && curNode !== superStart) {
    revPath.push(curNode);
    curNode = prev[curNode];
  }
  revPath.reverse();

  if (revPath.length < 2) return null;

  // Deduplicate consecutive near-identical coordinates (< 0.35m)
  const rawCoords = revPath.map((idx) => nodeCoords[idx]);
  const coords: LatLng[] = [rawCoords[0]];
  for (let i = 1; i < rawCoords.length; i++) {
    const p = rawCoords[i];
    if (i === rawCoords.length - 1 || distanceMeters(coords[coords.length - 1], p) >= 0.35) {
      coords.push(p);
    }
  }

  if (coords.length < 2) {
    coords.push(rawCoords[rawCoords.length - 1]);
  }

  return {
    coords,
    distanceMeters: polylineDistanceMeters(coords),
    snappedFrom: coords[0],
    snappedTo: coords[coords.length - 1],
    fallback: false,
  };
}

/**
 * Computes a rule-free shortest path along underlying OpenStreetMap street & major park path centerlines.
 * Completely ignores one-way signs, turn restrictions, pedestrian/car access rules, and traffic laws.
 * Returns both the snapped centerline polyline and the snapped endpoint coordinates.
 */
export async function routeStreetSnapSegment(
  from: LatLng,
  to: LatLng
): Promise<StreetSnapRouteResult> {
  const directM = distanceMeters(from, to);
  if (directM < 2.5) {
    const snap = await snapPointToStreetCenterline(to);
    return {
      coords: [from, snap.snapped],
      distanceMeters: distanceMeters(from, snap.snapped),
      snappedFrom: from,
      snappedTo: snap.snapped,
      fallback: false,
    };
  }

  const midLat = (from.lat + to.lat) / 2;
  const mLat = metersPerDegreeLat();
  const mLng = metersPerDegreeLng(midLat);

  const attemptPaddings = [
    Math.min(2200, Math.max(400, directM * 0.35)),
    Math.min(4000, Math.max(1000, directM * 0.7)),
  ];

  let lastError: string | undefined;

  for (let attempt = 0; attempt < attemptPaddings.length; attempt++) {
    const padM = attemptPaddings[attempt];
    const padLat = padM / mLat;
    const padLng = padM / mLng;

    const south = Math.min(from.lat, to.lat) - padLat;
    const north = Math.max(from.lat, to.lat) + padLat;
    const west = Math.min(from.lng, to.lng) - padLng;
    const east = Math.max(from.lng, to.lng) + padLng;

    try {
      const ways = await loadStreetWaysForBounds(south, west, north, east);
      if (ways.length === 0) {
        lastError = 'No OpenStreetMap streets found in this area.';
        continue;
      }

      const maxSnap = attempt === 0 ? 65 : 120;
      const result = runUndirectedStreetAStar(from, to, ways, maxSnap);
      if (result) {
        return result;
      }
      lastError = 'Could not connect these two points along nearby streets.';
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Street geometry lookup unavailable.';
      break;
    }
  }

  return {
    coords: [from, to],
    distanceMeters: directM,
    snappedFrom: from,
    snappedTo: to,
    fallback: true,
    error: lastError || 'No connected street centerline found — kept straight line.',
  };
}
