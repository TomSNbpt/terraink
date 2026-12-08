import maplibregl from "maplibre-gl";
import { transformMapRequest } from "@/features/map/infrastructure/maplibreStyle";
import { MAP_MAX_PITCH } from "@/features/map/infrastructure/constants";
import type { Map as MaplibreMap } from "maplibre-gl";
import type {
  MarkerItem,
  MarkerProjectionInput,
} from "@/features/markers/domain/types";
import { projectMarkerToCanvas } from "@/features/markers/infrastructure/projection";
import type { Route } from "@/features/routes/domain/types";
import {
  getRouteMileMarkerInterval,
  routeEndpoints,
  routeFinishApproachPoint,
  routeMileMarkers,
  type RouteDistanceUnit,
} from "@/features/routes/infrastructure/helpers";
import {
  createMaplibre3dRouteProjector,
  densifyRoutesFor3dTerrain,
  hasNative3dRouteLayers,
  isLngLatOccludedByTerrain,
  stripMaplibre3dRoutes,
} from "@/features/routes/infrastructure/maplibre3dRoutes";
import { drawRoutesWithProjector } from "@/features/routes/infrastructure/rendering";
import type { ExportPointProjector } from "@/features/poster/domain/types";
import {
  settleLiveMapForExport,
  waitForMapIdle,
  createOffscreenContainer,
  resolveExportRenderParams,
  type ExportBleedRenderOptions,
} from "./exportUtils";

export interface CapturedMapResult {
  canvas: HTMLCanvasElement;
  markerProjection: MarkerProjectionInput;
  markerScaleX: number;
  markerScaleY: number;
  markerSizeScale: number;
  projectPoint?: ExportPointProjector;
  routesRenderedInMap: boolean;
  routesOverlayCanvas?: HTMLCanvasElement;
}

export interface CaptureMapOverlayContext {
  routes?: Route[];
  markers?: MarkerItem[];
  distanceUnit?: RouteDistanceUnit;
  /** Strip native 3D route layers from base map so routes composite above overlay gradients. */
  excludeRoutesFromMap?: boolean;
}

function coordKey(lat: number, lon: number): string {
  return `${lat.toFixed(7)},${lon.toFixed(7)}`;
}

/**
 * Captures the currently visible map view at full export resolution.
 * Uses a hidden offscreen map so PNG/PDF output remains sharp.
 */
export async function captureMapAsCanvas(
  map: MaplibreMap,
  exportWidth: number,
  exportHeight: number,
  bleedOptions?: ExportBleedRenderOptions,
  overlayContext?: CaptureMapOverlayContext,
): Promise<CapturedMapResult> {
  await settleLiveMapForExport(map);

  const {
    center,
    zoom,
    pitch,
    bearing,
    style,
    renderWidth,
    renderHeight,
    pixelRatio,
    markerProjection,
    markerScaleX,
    markerScaleY,
    markerSizeScale,
  } = resolveExportRenderParams(map, exportWidth, exportHeight, bleedOptions);

  const excludeRoutesFromMap = Boolean(overlayContext?.excludeRoutesFromMap);
  const exportStyle = excludeRoutesFromMap
    ? stripMaplibre3dRoutes(style)
    : style;
  const routesRenderedInMap =
    !excludeRoutesFromMap &&
    Boolean(exportStyle.terrain) &&
    hasNative3dRouteLayers(exportStyle);

  const offscreenContainer = createOffscreenContainer(renderWidth, renderHeight);
  document.body.appendChild(offscreenContainer);

  const exportMap = new maplibregl.Map({
    container: offscreenContainer,
    style: exportStyle,
    center: [center.lng, center.lat],
    zoom,
    pitch,
    maxPitch: MAP_MAX_PITCH,
    bearing,
    interactive: false,
    attributionControl: false,
    pixelRatio,
    transformRequest: transformMapRequest,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  exportMap.on("error", () => {});

  try {
    await waitForMapIdle(exportMap);

    let projectPoint: ExportPointProjector | undefined;
    const has3dOrTilt = pitch > 0.01 || Boolean(exportMap.getTerrain());
    if (has3dOrTilt && overlayContext) {
      const projectedLookup = new Map<
        string,
        { x: number; y: number; occluded: boolean }
      >();

      const recordPoint = (lat: number, lon: number, testOcclusion: boolean) => {
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
        const key = coordKey(lat, lon);
        const existing = projectedLookup.get(key);
        if (existing) {
          if (testOcclusion && !existing.occluded) {
            existing.occluded = isLngLatOccludedByTerrain(exportMap, lat, lon);
          }
          return;
        }
        try {
          const p = exportMap.project([lon, lat]);
          if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return;
          projectedLookup.set(key, {
            x: p.x * markerScaleX,
            y: p.y * markerScaleY,
            occluded: testOcclusion
              ? isLngLatOccludedByTerrain(exportMap, lat, lon)
              : false,
          });
        } catch {
          // Ignore projection errors for out-of-range coordinates
        }
      };

      for (const marker of overlayContext.markers ?? []) {
        recordPoint(marker.lat, marker.lon, true);
      }

      for (const route of overlayContext.routes ?? []) {
        if (!route.visible || route.segments.length === 0) continue;
        if (route.showEndpoints) {
          const endpoints = routeEndpoints(route);
          if (endpoints) {
            recordPoint(endpoints.start.lat, endpoints.start.lon, true);
            recordPoint(endpoints.finish.lat, endpoints.finish.lon, true);
          }
          const approach = routeFinishApproachPoint(route);
          if (approach) {
            recordPoint(approach.lat, approach.lon, false);
          }
        }
        if (route.showMileMarkers) {
          for (const milePt of routeMileMarkers(
            route,
            getRouteMileMarkerInterval(route),
            overlayContext.distanceUnit ?? "ft",
          )) {
            recordPoint(milePt.lat, milePt.lon, true);
          }
        }
        if (route.separateOverlaps) {
          for (const segment of route.segments) {
            for (const pt of segment) {
              recordPoint(pt.lat, pt.lon, false);
            }
          }
        }
      }

      projectPoint = (lat, lon, opts) => {
        const hit = projectedLookup.get(coordKey(lat, lon));
        if (hit) {
          if (opts?.checkOcclusion && hit.occluded) return null;
          return { x: hit.x, y: hit.y };
        }
        const fallback = projectMarkerToCanvas(lat, lon, markerProjection);
        return { x: fallback.x * markerScaleX, y: fallback.y * markerScaleY };
      };
    }

    let routesOverlayCanvas: HTMLCanvasElement | undefined;
    const visibleExportRoutes = (overlayContext?.routes ?? []).filter(
      (route) => route.visible && route.segments.length > 0,
    );
    if (!routesRenderedInMap && has3dOrTilt && visibleExportRoutes.length > 0) {
      const rCanvas = document.createElement("canvas");
      rCanvas.width = exportWidth;
      rCanvas.height = exportHeight;
      const rCtx = rCanvas.getContext("2d");
      if (rCtx) {
        const widthScale = ((markerScaleX + markerScaleY) / 2) * markerSizeScale;
        const densified = Boolean(exportMap.getTerrain())
          ? densifyRoutesFor3dTerrain(visibleExportRoutes, exportMap, {
              maxEdgePx: 12,
            })
          : visibleExportRoutes;
        const routeProjector = createMaplibre3dRouteProjector(exportMap, {
          scaleX: markerScaleX,
          scaleY: markerScaleY,
          viewportWidth: exportWidth,
          viewportHeight: exportHeight,
          checkOcclusion: Boolean(exportMap.getTerrain()),
          occlusionStridePx: 4,
        });
        drawRoutesWithProjector(rCtx, densified, routeProjector, { widthScale });
        routesOverlayCanvas = rCanvas;
      }
    }

    const glCanvas = exportMap.getCanvas();
    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = exportWidth;
    exportCanvas.height = exportHeight;
    const ctx = exportCanvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not create 2D context for export canvas");
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(glCanvas, 0, 0, exportWidth, exportHeight);

    return {
      canvas: exportCanvas,
      markerProjection,
      markerScaleX,
      markerScaleY,
      markerSizeScale,
      projectPoint,
      routesRenderedInMap,
      routesOverlayCanvas,
    };
  } finally {
    exportMap.remove();
    offscreenContainer.remove();
  }
}
