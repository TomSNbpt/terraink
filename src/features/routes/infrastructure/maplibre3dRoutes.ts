import type {
  LayerSpecification,
  Map as MaplibreMap,
  StyleSpecification,
} from "maplibre-gl";
import type { Route } from "../domain/types";
import { ROUTE_DASH_PATTERN } from "../domain/constants";
import { resolveRouteOutline, resolveRouteOutline2 } from "./helpers";
import { resolveProjectedRouteGeometry } from "./overlapSeparation";

export const ROUTE_3D_SOURCE_ID = "terraink-routes-3d-source";
export const ROUTE_3D_LAYER_PREFIX = "terraink-route-3d-";

export function isRoute3dLayerId(layerId: string): boolean {
  return layerId.startsWith(ROUTE_3D_LAYER_PREFIX);
}

export function hasNative3dRouteLayers(
  style: StyleSpecification | null | undefined,
): boolean {
  if (!style) return false;
  if (style.sources && ROUTE_3D_SOURCE_ID in style.sources) {
    return true;
  }
  return Boolean(style.layers?.some((layer) => isRoute3dLayerId(layer.id)));
}

export function stripMaplibre3dRoutes(
  style: StyleSpecification,
): StyleSpecification {
  if (!hasNative3dRouteLayers(style)) {
    return style;
  }
  const nextSources = { ...style.sources };
  delete nextSources[ROUTE_3D_SOURCE_ID];
  return {
    ...style,
    sources: nextSources,
    layers: style.layers.filter((layer) => !isRoute3dLayerId(layer.id)),
  };
}

const MAX_MERCATOR_LAT = 85.05112878;

function latLonToMercatorPx(
  lat: number,
  lon: number,
  worldSize: number,
): { x: number; y: number } {
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const x = ((lon + 180) / 360) * worldSize;
  const y =
    (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize;
  return { x, y };
}

function mercatorPxToLonLat(
  x: number,
  y: number,
  worldSize: number,
): [number, number] {
  const lon = (x / worldSize) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / worldSize;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return [lon, lat];
}

function buildRouteGeoJsonCoordinates(
  route: Route,
  zoom: number,
  overzoomScale: number,
): [number, number][][] {
  if (route.separateOverlaps) {
    const safeZoom = Number.isFinite(zoom) ? Math.max(0, Math.min(22, zoom)) : 12;
    const worldSize = 512 * Math.pow(2, safeZoom);
    const widthScale = Math.max(1, overzoomScale);
    const { segments } = resolveProjectedRouteGeometry(
      route,
      (lat, lon) => {
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
        return latLonToMercatorPx(lat, lon, worldSize);
      },
      widthScale,
    );
    const out: [number, number][][] = [];
    for (const seg of segments) {
      if (seg.length < 2) continue;
      const coords: [number, number][] = [];
      for (const pt of seg) {
        if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        coords.push(mercatorPxToLonLat(pt.x, pt.y, worldSize));
      }
      if (coords.length >= 2) out.push(coords);
    }
    return out;
  }

  const out: [number, number][][] = [];
  for (const segment of route.segments) {
    if (segment.length < 2) continue;
    const coords: [number, number][] = [];
    for (const pt of segment) {
      if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lon)) continue;
      coords.push([pt.lon, pt.lat]);
    }
    if (coords.length >= 2) out.push(coords);
  }
  return out;
}

export interface Maplibre3dRouteOptions {
  enabled: boolean;
  overzoomScale: number;
  zoom?: number;
}

/**
 * Injects visible GPS routes as native MapLibre GeoJSON line layers so that
 * when 3D terrain is active, MapLibre drapes the tracks directly onto the
 * elevation mesh with true WebGL depth-buffer ridge occlusion.
 *
 * Route layers are inserted just below the first symbol layer so they sit
 * cleanly above satellite, roads, hillshade, and contour lines while leaving
 * optional place labels readable.
 */
export function withMaplibre3dRoutes(
  style: StyleSpecification,
  routes: Route[],
  options: Maplibre3dRouteOptions,
): StyleSpecification {
  const { enabled, overzoomScale, zoom = 12 } = options;
  const visibleRoutes = enabled
    ? routes.filter((route) => route.visible && route.segments.length > 0)
    : [];

  if (visibleRoutes.length === 0) {
    if (!hasNative3dRouteLayers(style)) {
      return style;
    }
    const nextSources = { ...style.sources };
    delete nextSources[ROUTE_3D_SOURCE_ID];
    return {
      ...style,
      sources: nextSources,
      layers: style.layers.filter((layer) => !isRoute3dLayerId(layer.id)),
    };
  }

  const scale = Math.max(1, Number.isFinite(overzoomScale) ? overzoomScale : 1);
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  const routeLayers: LayerSpecification[] = [];

  for (let routeIdx = 0; routeIdx < visibleRoutes.length; routeIdx += 1) {
    const route = visibleRoutes[routeIdx]!;
    const segmentCoords = buildRouteGeoJsonCoordinates(route, zoom, scale);
    if (segmentCoords.length === 0) continue;

    for (const coords of segmentCoords) {
      features.push({
        type: "Feature",
        properties: { routeId: route.id },
        geometry: {
          type: "LineString",
          coordinates: coords,
        },
      });
    }

    const width = Math.max(0.5, route.strokeWidth) * scale;
    const outline = resolveRouteOutline(route);
    const outline2 = resolveRouteOutline2(route);
    const opacity = Math.max(0, Math.min(1, route.opacity));
    const filter: ["==", ["get", "routeId"], string] = [
      "==",
      ["get", "routeId"],
      route.id,
    ];
    const idBase = `${ROUTE_3D_LAYER_PREFIX}${routeIdx}`;

    if (outline2.active) {
      const totalExtra = (outline.width + outline2.width) * scale;
      routeLayers.push({
        id: `${idBase}-outline2`,
        type: "line",
        source: ROUTE_3D_SOURCE_ID,
        filter,
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": outline2.color,
          "line-width": width + totalExtra * 2,
          "line-opacity": opacity,
        },
      });
    }

    if (outline.enabled && outline.width > 0) {
      const outlineExtra = outline.width * scale;
      routeLayers.push({
        id: `${idBase}-outline1`,
        type: "line",
        source: ROUTE_3D_SOURCE_ID,
        filter,
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": outline.color,
          "line-width": width + outlineExtra * 2,
          "line-opacity": opacity,
        },
      });
    }

    routeLayers.push({
      id: `${idBase}-main`,
      type: "line",
      source: ROUTE_3D_SOURCE_ID,
      filter,
      layout: {
        "line-cap": "round",
        "line-join": "round",
      },
      paint: {
        "line-color": route.color,
        "line-width": width,
        "line-opacity": opacity,
        ...(route.lineStyle === "dashed"
          ? { "line-dasharray": [ROUTE_DASH_PATTERN[0], ROUTE_DASH_PATTERN[1]] }
          : {}),
      },
    });
  }

  if (routeLayers.length === 0) {
    return style;
  }

  const baseLayers = style.layers.filter((layer) => !isRoute3dLayerId(layer.id));
  const firstSymbolIndex = baseLayers.findIndex((layer) => layer.type === "symbol");
  const nextLayers =
    firstSymbolIndex >= 0
      ? [
          ...baseLayers.slice(0, firstSymbolIndex),
          ...routeLayers,
          ...baseLayers.slice(firstSymbolIndex),
        ]
      : [...baseLayers, ...routeLayers];

  return {
    ...style,
    sources: {
      ...style.sources,
      [ROUTE_3D_SOURCE_ID]: {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features,
        },
        // Keep full geometric precision for winding mountain GPX trails.
        tolerance: 0.15,
      },
    },
    layers: nextLayers,
  };
}

interface MapTransformWithCamera {
  getCameraLngLat?: () => { lng: number; lat: number };
  getCameraAltitude?: () => number;
}

/**
 * Pure-CPU line-of-sight test against MapLibre's loaded 3D terrain DEM.
 * Returns true when a foreground mountain ridge blocks the camera's view
 * of the target (lat, lon) surface point.
 */
export function isLngLatOccludedByTerrain(
  map: MaplibreMap,
  lat: number,
  lon: number,
): boolean {
  const terrain = map.getTerrain();
  if (!terrain) return false;

  const pitch = map.getPitch();
  if (!Number.isFinite(pitch) || pitch < 8) return false;

  const transform = (
    map as unknown as { transform?: MapTransformWithCamera }
  ).transform;
  if (!transform?.getCameraLngLat || !transform?.getCameraAltitude) {
    return false;
  }

  let zTarget: number | null;
  let camLngLat: { lng: number; lat: number };
  let camAlt: number;
  try {
    zTarget = map.queryTerrainElevation([lon, lat]);
    camLngLat = transform.getCameraLngLat();
    camAlt = transform.getCameraAltitude();
  } catch {
    return false;
  }

  if (
    zTarget === null ||
    !Number.isFinite(zTarget) ||
    !camLngLat ||
    !Number.isFinite(camLngLat.lng) ||
    !Number.isFinite(camLngLat.lat) ||
    !Number.isFinite(camAlt) ||
    camAlt <= zTarget + 5
  ) {
    return false;
  }

  const exaggeration = Math.max(
    0.1,
    Number.isFinite(terrain.exaggeration) ? Number(terrain.exaggeration) : 1,
  );
  // Highest point on Earth (~8850m) plus safety margin, scaled by exaggeration
  const maxTerrainCeiling = 9500 * exaggeration;
  // Tolerance prevents self-occlusion on steep ridge crests and slopes
  const toleranceMeters = Math.max(25, 42 * exaggeration);

  const dLon = camLngLat.lng - lon;
  const dLat = camLngLat.lat - lat;
  const dAlt = camAlt - zTarget;

  const steps = 22;
  for (let i = 1; i <= steps; i += 1) {
    // Non-linear spacing: denser samples near the target point where local
    // ridges are most likely to occlude, extending out toward the camera.
    const u = i / steps;
    const t = 0.025 + 0.825 * (u * u);
    const rayZ = zTarget + dAlt * t;
    if (rayZ > maxTerrainCeiling) break;

    const sampleLon = lon + dLon * t;
    const sampleLat = lat + dLat * t;
    let sampleZ: number | null = null;
    try {
      sampleZ = map.queryTerrainElevation([sampleLon, sampleLat]);
    } catch {
      continue;
    }
    if (sampleZ !== null && Number.isFinite(sampleZ) && sampleZ > rayZ + toleranceMeters) {
      return true;
    }
  }

  return false;
}

export interface ProjectedMapPoint {
  x: number;
  y: number;
  occluded: boolean;
}

/**
 * Projects a geographic coordinate onto MapLibre's viewport using its active
 * 3D terrain heightmap and camera tilt, optionally testing ridge occlusion.
 */
export function projectLngLatOnMap(
  map: MaplibreMap,
  lat: number,
  lon: number,
  options: { overzoomScale?: number; checkOcclusion?: boolean } = {},
): ProjectedMapPoint | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const scale = Math.max(1, options.overzoomScale ?? 1);
  try {
    const p = map.project([lon, lat]);
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    const occluded = options.checkOcclusion
      ? isLngLatOccludedByTerrain(map, lat, lon)
      : false;
    return {
      x: p.x / scale,
      y: p.y / scale,
      occluded,
    };
  } catch {
    return null;
  }
}

export interface Route3dProjectorOptions {
  overzoomScale?: number;
  scaleX?: number;
  scaleY?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  checkOcclusion?: boolean;
  /** Minimum screen-space pixel spacing between terrain raymarch tests. */
  occlusionStridePx?: number;
}

/**
 * Builds a fast per-frame route vertex projector for MapLibre 3D terrain.
 * Caches camera parameters once per render pass and uses screen-space striding
 * for terrain line-of-sight checks so thousands of GPX points stay 60fps while
 * remaining draped onto the 3D elevation mesh and occluded behind ridges.
 */
export function createMaplibre3dRouteProjector(
  map: MaplibreMap,
  options: Route3dProjectorOptions = {},
): (lat: number, lon: number) => { x: number; y: number } | null {
  const overzoom = Math.max(1, options.overzoomScale ?? 1);
  const scaleX = options.scaleX ?? 1 / overzoom;
  const scaleY = options.scaleY ?? 1 / overzoom;
  const checkOcclusion = options.checkOcclusion ?? true;
  const stridePx = Math.max(0, options.occlusionStridePx ?? 6);
  const strideSq = stridePx * stridePx;
  const vpW = options.viewportWidth;
  const vpH = options.viewportHeight;
  const vpMargin = 64;

  const terrain = checkOcclusion ? map.getTerrain() : null;
  const pitch = terrain ? map.getPitch() : 0;
  const transform = (
    map as unknown as { transform?: MapTransformWithCamera }
  ).transform;

  let canTestOcclusion = false;
  let camLng = 0;
  let camLat = 0;
  let camAlt = 0;
  let maxTerrainCeiling = 9500;
  let toleranceMeters = 42;

  if (
    terrain &&
    Number.isFinite(pitch) &&
    pitch >= 8 &&
    transform?.getCameraLngLat &&
    transform?.getCameraAltitude
  ) {
    try {
      const camLngLat = transform.getCameraLngLat();
      const alt = transform.getCameraAltitude();
      if (
        camLngLat &&
        Number.isFinite(camLngLat.lng) &&
        Number.isFinite(camLngLat.lat) &&
        Number.isFinite(alt)
      ) {
        const exaggeration = Math.max(
          0.1,
          Number.isFinite(terrain.exaggeration)
            ? Number(terrain.exaggeration)
            : 1,
        );
        camLng = camLngLat.lng;
        camLat = camLngLat.lat;
        camAlt = alt;
        maxTerrainCeiling = 9500 * exaggeration;
        toleranceMeters = Math.max(25, 42 * exaggeration);
        canTestOcclusion = true;
      }
    } catch {
      canTestOcclusion = false;
    }
  }

  let hasLastSample = false;
  let lastTestX = 0;
  let lastTestY = 0;
  let lastOccluded = false;

  const testPointOccluded = (lat: number, lon: number): boolean => {
    let zTarget: number | null;
    try {
      zTarget = map.queryTerrainElevation([lon, lat]);
    } catch {
      return false;
    }
    if (
      zTarget === null ||
      !Number.isFinite(zTarget) ||
      camAlt <= zTarget + 5
    ) {
      return false;
    }
    const dLon = camLng - lon;
    const dLat = camLat - lat;
    const dAlt = camAlt - zTarget;
    const steps = 18;
    for (let i = 1; i <= steps; i += 1) {
      const u = i / steps;
      const t = 0.025 + 0.825 * (u * u);
      const rayZ = zTarget + dAlt * t;
      if (rayZ > maxTerrainCeiling) break;
      let sampleZ: number | null = null;
      try {
        sampleZ = map.queryTerrainElevation([lon + dLon * t, lat + dLat * t]);
      } catch {
        continue;
      }
      if (
        sampleZ !== null &&
        Number.isFinite(sampleZ) &&
        sampleZ > rayZ + toleranceMeters
      ) {
        return true;
      }
    }
    return false;
  };

  return (lat: number, lon: number) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    let p: { x: number; y: number };
    try {
      p = map.project([lon, lat]);
    } catch {
      return null;
    }
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    const x = p.x * scaleX;
    const y = p.y * scaleY;

    if (!canTestOcclusion) {
      return { x, y };
    }

    if (
      vpW !== undefined &&
      vpH !== undefined &&
      (x < -vpMargin || x > vpW + vpMargin || y < -vpMargin || y > vpH + vpMargin)
    ) {
      hasLastSample = false;
      return { x, y };
    }

    if (hasLastSample && strideSq > 0) {
      const dx = x - lastTestX;
      const dy = y - lastTestY;
      if (dx * dx + dy * dy < strideSq) {
        return lastOccluded ? null : { x, y };
      }
    }

    lastOccluded = testPointOccluded(lat, lon);
    lastTestX = x;
    lastTestY = y;
    hasLastSample = true;

    return lastOccluded ? null : { x, y };
  };
}

/**
 * Subdivides long straight GPX edges in screen space when 3D terrain is active
 * so sparse segments drape accurately over curved hills and clip cleanly at
 * mountain ridge crests.
 */
export function densifyRoutesFor3dTerrain(
  routes: Route[],
  map: MaplibreMap,
  options: { overzoomScale?: number; maxEdgePx?: number } = {},
): Route[] {
  if (!map.getTerrain()) return routes;
  const overzoom = Math.max(1, options.overzoomScale ?? 1);
  const maxEdgePx = Math.max(8, options.maxEdgePx ?? 16);
  const maxSubdivisionsPerEdge = 20;

  return routes.map((route) => {
    if (!route.visible || route.segments.length === 0) return route;
    let didSubdivide = false;
    const nextSegments = route.segments.map((segment) => {
      if (segment.length < 2) return segment;
      const out = [segment[0]!];
      let prevPt = segment[0]!;
      let prevScreen: { x: number; y: number } | null = null;
      try {
        const p = map.project([prevPt.lon, prevPt.lat]);
        if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
          prevScreen = { x: p.x / overzoom, y: p.y / overzoom };
        }
      } catch {
        prevScreen = null;
      }

      for (let i = 1; i < segment.length; i += 1) {
        const currPt = segment[i]!;
        let currScreen: { x: number; y: number } | null = null;
        try {
          const p = map.project([currPt.lon, currPt.lat]);
          if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
            currScreen = { x: p.x / overzoom, y: p.y / overzoom };
          }
        } catch {
          currScreen = null;
        }

        if (prevScreen && currScreen) {
          const distPx = Math.hypot(
            currScreen.x - prevScreen.x,
            currScreen.y - prevScreen.y,
          );
          if (distPx > maxEdgePx) {
            const steps = Math.min(
              maxSubdivisionsPerEdge,
              Math.ceil(distPx / maxEdgePx),
            );
            for (let k = 1; k < steps; k += 1) {
              const t = k / steps;
              out.push({
                lat: prevPt.lat + (currPt.lat - prevPt.lat) * t,
                lon: prevPt.lon + (currPt.lon - prevPt.lon) * t,
              });
            }
            didSubdivide = true;
          }
        }

        out.push(currPt);
        prevPt = currPt;
        prevScreen = currScreen;
      }
      return out;
    });

    return didSubdivide ? { ...route, segments: nextSegments } : route;
  });
}

/**
 * Subscribes a DOM/canvas overlay to all MapLibre camera and 3D terrain events
 * so projected overlays immediately resync when pitching, toggling 3D terrain,
 * changing elevation exaggeration, or as DEM elevation tiles stream in.
 */
export function subscribeMapOverlaySync(
  map: MaplibreMap,
  onSync: () => void,
): () => void {
  let rafId: number | null = null;

  const scheduleSync = () => {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      onSync();
    });
  };

  const immediateSync = () => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    onSync();
  };

  const handleSourceData = (event: {
    sourceId?: string;
    isSourceLoaded?: boolean;
  }) => {
    if (map.getTerrain()) {
      scheduleSync();
    } else if (event.isSourceLoaded) {
      scheduleSync();
    }
  };

  map.on("move", immediateSync);
  map.on("moveend", immediateSync);
  map.on("rotate", immediateSync);
  map.on("pitch", immediateSync);
  map.on("resize", immediateSync);
  map.on("load", immediateSync);
  map.on("terrain", scheduleSync);
  map.on("styledata", scheduleSync);
  map.on("sourcedata", handleSourceData);
  map.on("idle", scheduleSync);

  return () => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
    map.off("move", immediateSync);
    map.off("moveend", immediateSync);
    map.off("rotate", immediateSync);
    map.off("pitch", immediateSync);
    map.off("resize", immediateSync);
    map.off("load", immediateSync);
    map.off("terrain", scheduleSync);
    map.off("styledata", scheduleSync);
    map.off("sourcedata", handleSourceData);
    map.off("idle", scheduleSync);
  };
}
