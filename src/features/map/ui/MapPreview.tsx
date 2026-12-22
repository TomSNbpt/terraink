import { useCallback, useEffect, useRef, type CSSProperties } from "react";
import maplibregl from "maplibre-gl";
import type { LayerSpecification, StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { MapInstanceRef } from "@/features/map/domain/types";
import {
  MAP_CENTER_SYNC_EPSILON,
  MAP_FINE_WHEEL_ZOOM_STEP,
  MAP_MAX_PITCH,
  MAP_ZOOM_SYNC_EPSILON,
  transformMapRequest,
} from "@/features/map/infrastructure";
import {
  TERRAIN_3D_SOURCE_ID,
  TERRAIN_CONTOUR_SOURCE_ID,
  TERRAIN_DEM_SOURCE_ID,
} from "@/features/map/infrastructure/terrainDem";
import { SATELLITE_SOURCE_ID } from "@/features/map/infrastructure/satelliteImagery";
import {
  PAPERCUT_BATHY_SOURCE_ID,
  PAPERCUT_SOURCE_ID,
} from "@/features/map/infrastructure/papercutTerrain";
import {
  WATERCOLOR_BATHY_SOURCE_ID,
  WATERCOLOR_SOURCE_ID,
} from "@/features/map/infrastructure/watercolorTerrain";
import { ROUTE_3D_SOURCE_ID } from "@/features/routes/infrastructure/maplibre3dRoutes";

const TERRAIN_SOURCE_IDS = new Set<string>([
  TERRAIN_DEM_SOURCE_ID,
  TERRAIN_3D_SOURCE_ID,
  TERRAIN_CONTOUR_SOURCE_ID,
  SATELLITE_SOURCE_ID,
  PAPERCUT_SOURCE_ID,
  PAPERCUT_BATHY_SOURCE_ID,
  WATERCOLOR_SOURCE_ID,
  WATERCOLOR_BATHY_SOURCE_ID,
  ROUTE_3D_SOURCE_ID,
]);

function getLayerSourceId(layer: LayerSpecification): string | null {
  return "source" in layer && typeof layer.source === "string"
    ? layer.source
    : null;
}

function canApplyIncrementalWithTerrainSwap(
  prev: StyleSpecification,
  next: StyleSpecification,
): boolean {
  const prevBaseSources = Object.keys(prev.sources).filter(
    (id) => !TERRAIN_SOURCE_IDS.has(id),
  );
  const nextBaseSources = Object.keys(next.sources).filter(
    (id) => !TERRAIN_SOURCE_IDS.has(id),
  );
  if (prevBaseSources.length !== nextBaseSources.length) {
    return false;
  }
  for (const id of prevBaseSources) {
    if (JSON.stringify(prev.sources[id]) !== JSON.stringify(next.sources[id])) {
      return false;
    }
  }

  const prevBaseLayers = prev.layers.filter((layer) => {
    const sourceId = getLayerSourceId(layer);
    return !sourceId || !TERRAIN_SOURCE_IDS.has(sourceId);
  });
  const nextBaseLayers = next.layers.filter((layer) => {
    const sourceId = getLayerSourceId(layer);
    return !sourceId || !TERRAIN_SOURCE_IDS.has(sourceId);
  });
  if (prevBaseLayers.length !== nextBaseLayers.length) {
    return false;
  }
  return prevBaseLayers.every(
    (layer, index) =>
      layer.id === nextBaseLayers[index]?.id &&
      layer.type === nextBaseLayers[index]?.type,
  );
}

/**
 * Apply style changes incrementally via setPaintProperty / setLayoutProperty
 * instead of calling setStyle() which triggers a full style diff.
 */
function applyIncrementalStyleUpdate(
  map: maplibregl.Map,
  prev: StyleSpecification,
  next: StyleSpecification,
  skipLayerIds?: Set<string>,
): void {
  const prevLayerMap = new Map(
    prev.layers.map((l) => [l.id, l] as [string, LayerSpecification]),
  );

  for (const layer of next.layers) {
    if (skipLayerIds?.has(layer.id)) continue;
    const prevLayer = prevLayerMap.get(layer.id);
    if (!prevLayer) continue;

    // Diff paint properties
    const nextPaint = (layer as Record<string, unknown>).paint as
      | Record<string, unknown>
      | undefined;
    const prevPaint = (prevLayer as Record<string, unknown>).paint as
      | Record<string, unknown>
      | undefined;
    if (nextPaint) {
      const prevMethod = prevPaint?.["hillshade-method"];
      const nextMethod = nextPaint["hillshade-method"];
      const switchedMulti =
        layer.type === "hillshade" &&
        prevMethod !== nextMethod &&
        (prevMethod === "multidirectional" || nextMethod === "multidirectional");

      if (switchedMulti && map.getLayer(layer.id)) {
        const layerIndex = next.layers.findIndex((l) => l.id === layer.id);
        const beforeId =
          layerIndex >= 0 && layerIndex + 1 < next.layers.length
            ? next.layers[layerIndex + 1]?.id
            : undefined;
        map.removeLayer(layer.id);
        map.addLayer(layer, beforeId);
        continue;
      }

      for (const key of Object.keys(nextPaint)) {
        if (JSON.stringify(nextPaint[key]) !== JSON.stringify(prevPaint?.[key])) {
          map.setPaintProperty(layer.id, key, nextPaint[key]);
        }
      }
      if (prevPaint) {
        for (const key of Object.keys(prevPaint)) {
          if (!(key in nextPaint)) {
            map.setPaintProperty(layer.id, key, undefined);
          }
        }
      }
    }

    // Diff layout properties
    const nextLayout = (layer as Record<string, unknown>).layout as
      | Record<string, unknown>
      | undefined;
    const prevLayout = (prevLayer as Record<string, unknown>).layout as
      | Record<string, unknown>
      | undefined;
    if (nextLayout) {
      for (const key of Object.keys(nextLayout)) {
        if (
          JSON.stringify(nextLayout[key]) !== JSON.stringify(prevLayout?.[key])
        ) {
          map.setLayoutProperty(layer.id, key, nextLayout[key]);
        }
      }
    }

    // Diff minzoom / maxzoom
    const nextAny = layer as Record<string, unknown>;
    const prevAny = prevLayer as Record<string, unknown>;
    if (nextAny.minzoom !== prevAny.minzoom || nextAny.maxzoom !== prevAny.maxzoom) {
      map.setLayerZoomRange(
        layer.id,
        (nextAny.minzoom as number) ?? 0,
        (nextAny.maxzoom as number) ?? 24,
      );
    }

    // Diff layer filter (e.g. placename detail rank filters)
    if (JSON.stringify(nextAny.filter ?? null) !== JSON.stringify(prevAny.filter ?? null)) {
      map.setFilter(layer.id, (nextAny.filter as maplibregl.FilterSpecification) ?? null);
    }
  }
}

function applyIncrementalStyleWithTerrainSwap(
  map: maplibregl.Map,
  prev: StyleSpecification,
  next: StyleSpecification,
): void {
  const changedTerrainSources = new Set<string>();

  const liveLayers = (map.getStyle()?.layers ?? []) as LayerSpecification[];

  for (const sourceId of TERRAIN_SOURCE_IDS) {
    const prevSpec = prev.sources[sourceId];
    const nextSpec = next.sources[sourceId];
    const prevLayers = prev.layers.filter(
      (layer) => getLayerSourceId(layer) === sourceId,
    );
    const nextLayers = next.layers.filter(
      (layer) => getLayerSourceId(layer) === sourceId,
    );
    const liveHasSource = Boolean(map.getSource(sourceId));
    const liveHasLayer = liveLayers.some(
      (layer) => getLayerSourceId(layer) === sourceId,
    );
    const liveOutOfSync =
      liveHasSource !== Boolean(nextSpec) ||
      liveHasLayer !== (nextLayers.length > 0);
    const layersStructureChanged =
      prevLayers.length !== nextLayers.length ||
      prevLayers.some(
        (layer, index) =>
          layer.id !== nextLayers[index]?.id ||
          layer.type !== nextLayers[index]?.type,
      );

    if (
      liveOutOfSync ||
      JSON.stringify(prevSpec) !== JSON.stringify(nextSpec) ||
      layersStructureChanged
    ) {
      changedTerrainSources.add(sourceId);
    }
  }

  const rebuiltLayerIds = new Set<string>();
  const terrainSpecChanged =
    JSON.stringify(prev.terrain ?? null) !==
    JSON.stringify(next.terrain ?? null);
  const mustClearTerrainFirst =
    Boolean(prev.terrain || map.getTerrain()) &&
    (!next.terrain || changedTerrainSources.has(TERRAIN_3D_SOURCE_ID));

  if (mustClearTerrainFirst) {
    map.setTerrain(null);
  }

  if (changedTerrainSources.size > 0) {
    for (const sourceId of changedTerrainSources) {
      for (const layer of liveLayers) {
        if (getLayerSourceId(layer) === sourceId && map.getLayer(layer.id)) {
          map.removeLayer(layer.id);
        }
      }
      for (const layer of prev.layers) {
        if (getLayerSourceId(layer) === sourceId && map.getLayer(layer.id)) {
          map.removeLayer(layer.id);
        }
      }
      for (const layer of next.layers) {
        if (getLayerSourceId(layer) === sourceId && map.getLayer(layer.id)) {
          map.removeLayer(layer.id);
        }
      }
      if (map.getSource(sourceId)) {
        map.removeSource(sourceId);
      }
      const nextSpec = next.sources[sourceId];
      if (nextSpec) {
        map.addSource(sourceId, nextSpec);
      }
    }

    for (let i = 0; i < next.layers.length; i += 1) {
      const layer = next.layers[i];
      const sourceId = getLayerSourceId(layer);
      if (!sourceId || !changedTerrainSources.has(sourceId)) continue;

      let beforeId: string | undefined;
      for (let j = i + 1; j < next.layers.length; j += 1) {
        const candidateId = next.layers[j]?.id;
        if (candidateId && map.getLayer(candidateId)) {
          beforeId = candidateId;
          break;
        }
      }

      map.addLayer(layer, beforeId);
      rebuiltLayerIds.add(layer.id);
    }
  }

  applyIncrementalStyleUpdate(map, prev, next, rebuiltLayerIds);

  if (
    next.terrain &&
    (terrainSpecChanged ||
      changedTerrainSources.has(TERRAIN_3D_SOURCE_ID) ||
      !map.getTerrain())
  ) {
    map.setTerrain(next.terrain);
  }
}

interface MapPreviewProps {
  style: StyleSpecification;
  center: [lon: number, lat: number];
  zoom: number;
  bearing?: number;
  pitch?: number;
  presetLoadSeq?: number;
  mapRef: MapInstanceRef;
  interactive?: boolean;
  allowRotation?: boolean;
  minZoom?: number;
  maxZoom?: number;
  onMoveEnd?: (center: [number, number], zoom: number) => void;
  onMove?: (center: [number, number], zoom: number) => void;
  containerStyle?: CSSProperties;
  overzoomScale?: number;
}

/**
 * MapLibre preview wrapper.
 *
 * - Keeps `preserveDrawingBuffer` enabled for export snapshots.
 * - Syncs controlled style/center/zoom from form state.
 * - Exposes full map instance via a shared ref for export/controls.
 */
export default function MapPreview({
  style,
  center,
  zoom,
  bearing = 0,
  pitch = 0,
  presetLoadSeq = 0,
  mapRef,
  interactive = false,
  allowRotation = false,
  minZoom,
  maxZoom,
  onMoveEnd,
  onMove,
  containerStyle,
  overzoomScale = 1,
}: MapPreviewProps) {
  const outerContainerRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isSyncing = useRef(false);
  const hasMountedStyleRef = useRef(false);
  const hasInitialLoadedRef = useRef(false);
  const prevStyleRef = useRef<StyleSpecification | null>(null);
  const lastPresetLoadSeqRef = useRef(presetLoadSeq);
  const centerRef = useRef(center);
  const zoomRef = useRef(zoom);
  const styleRef = useRef(style);
  const onMoveEndRef = useRef(onMoveEnd);
  const onMoveRef = useRef(onMove);
  const overzoomScaleRef = useRef(overzoomScale);
  const fineWheelDeltaAccumRef = useRef(0);
  centerRef.current = center;
  zoomRef.current = zoom;
  styleRef.current = style;
  onMoveEndRef.current = onMoveEnd;
  onMoveRef.current = onMove;
  overzoomScaleRef.current = overzoomScale;

  const runSyncing = useCallback((fn: () => void) => {
    const prev = isSyncing.current;
    isSyncing.current = true;
    try {
      fn();
    } finally {
      isSyncing.current = prev;
    }
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style,
      center,
      zoom,
      bearing,
      pitch,
      maxPitch: MAP_MAX_PITCH,
      interactive: false,
      attributionControl: false,
      trackResize: false,
      transformRequest: transformMapRequest,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });

    mapRef.current = map;

    let isDisposed = false;
    let retryCount = 0;
    let retryTimer: number | null = null;
    const MAX_SOURCE_RETRIES = 3;

    const clearRetryTimer = () => {
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    map.on("load", () => {
      hasInitialLoadedRef.current = true;
      retryCount = 0;
      clearRetryTimer();
    });

    map.on("error", (event) => {
      if (isDisposed) return;
      const errName = String(
        (event?.error as { name?: unknown } | undefined)?.name ?? "",
      );
      const errMessage = String(event?.error?.message ?? "");
      if (errName === "AbortError" || errMessage === "Aborted") {
        return;
      }
      const sourceId = (event as { sourceId?: string })?.sourceId;
      const isTransientFetchError =
        errMessage.includes("Failed to fetch") ||
        errMessage.includes("AJAXError") ||
        sourceId === "openfreemap";

      if (
        isTransientFetchError &&
        !map.isStyleLoaded() &&
        retryCount < MAX_SOURCE_RETRIES &&
        retryTimer === null
      ) {
        retryCount += 1;
        const delayMs = retryCount === 1 ? 1000 : retryCount === 2 ? 2500 : 5000;
        retryTimer = window.setTimeout(() => {
          retryTimer = null;
          if (isDisposed || map.isStyleLoaded()) return;
          try {
            map.setStyle(styleRef.current);
            prevStyleRef.current = styleRef.current;
          } catch {
            // Ignore errors if map was disposed mid-retry
          }
        }, delayMs);
      }
    });

    map.on("moveend", () => {
      if (isSyncing.current) return;
      const currentCenter = map.getCenter();
      onMoveEndRef.current?.([currentCenter.lng, currentCenter.lat], map.getZoom());
    });
    map.on("move", () => {
      if (isSyncing.current) return;
      const currentCenter = map.getCenter();
      onMoveRef.current?.([currentCenter.lng, currentCenter.lat], map.getZoom());
    });

    // Tell MapLibre to re-measure its canvas whenever the outer frame or
    // overzoomed container resizes, and re-anchor the controlled camera so
    // layout/aspect-ratio transitions never leave the map off-center or emit
    // spurious moveend updates back into form state.
    const resizeObserver = new ResizeObserver(() => {
      runSyncing(() => {
        map.resize();
        if (!map.isMoving()) {
          map.jumpTo({
            center: centerRef.current,
            zoom: zoomRef.current,
            bearing: map.getBearing(),
            pitch: map.getPitch(),
          });
        }
      });
    });
    if (outerContainerRef.current) {
      resizeObserver.observe(outerContainerRef.current);
    }
    resizeObserver.observe(containerRef.current);

    return () => {
      isDisposed = true;
      hasInitialLoadedRef.current = false;
      clearRetryTimer();
      resizeObserver.disconnect();
      mapRef.current = null;
      map.remove();
    };
    // Mount once; follow-up updates are handled by effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (interactive) {
      map.scrollZoom.enable();
      map.dragPan.enable();
      map.touchZoomRotate.enable();
      map.doubleClickZoom.enable();
      map.keyboard.enable();
      if (allowRotation) {
        map.dragRotate.enable();
        map.touchZoomRotate.enableRotation();
        map.touchPitch.enable();
      } else {
        map.dragRotate.disable();
        map.touchZoomRotate.disableRotation();
        map.touchPitch.disable();
      }
    } else {
      map.scrollZoom.disable();
      map.dragPan.disable();
      map.touchZoomRotate.disable();
      map.doubleClickZoom.disable();
      map.keyboard.disable();
      map.touchZoomRotate.disableRotation();
      map.dragRotate.disable();
      map.touchPitch.disable();
    }
  }, [interactive, allowRotation, mapRef]);

  useEffect(() => {
    const outerContainer = outerContainerRef.current;
    if (!outerContainer || !interactive) {
      fineWheelDeltaAccumRef.current = 0;
      return;
    }

    const FINE_WHEEL_PIXEL_THRESHOLD = 40;

    const handleWheel = (event: WheelEvent) => {
      if (!event.shiftKey) return;

      const map = mapRef.current;
      if (!map) return;

      event.preventDefault();
      event.stopPropagation();

      // Some browsers convert Shift + vertical wheel into deltaX.
      const rawDelta =
        Math.abs(event.deltaY) >= Math.abs(event.deltaX)
          ? event.deltaY
          : event.deltaX;
      if (!Number.isFinite(rawDelta) || rawDelta === 0) return;

      let steps = 0;
      if (event.deltaMode !== 0) {
        steps = -Math.sign(rawDelta);
        fineWheelDeltaAccumRef.current = 0;
      } else {
        if (
          fineWheelDeltaAccumRef.current !== 0 &&
          Math.sign(fineWheelDeltaAccumRef.current) !== Math.sign(rawDelta)
        ) {
          fineWheelDeltaAccumRef.current = 0;
        }
        fineWheelDeltaAccumRef.current += rawDelta;

        if (Math.abs(fineWheelDeltaAccumRef.current) >= FINE_WHEEL_PIXEL_THRESHOLD) {
          steps = -Math.sign(fineWheelDeltaAccumRef.current);
          fineWheelDeltaAccumRef.current = 0;
        }
      }

      if (steps === 0) return;

      const rect = outerContainer.getBoundingClientRect();
      const scale = Math.max(1, overzoomScaleRef.current);
      const internalX = (event.clientX - rect.left) * scale;
      const internalY = (event.clientY - rect.top) * scale;
      const around = map.unproject([internalX, internalY]);

      const currentZoom = map.getZoom();
      const targetZoom = Math.min(
        map.getMaxZoom(),
        Math.max(
          map.getMinZoom(),
          currentZoom + steps * MAP_FINE_WHEEL_ZOOM_STEP,
        ),
      );
      if (Math.abs(targetZoom - currentZoom) < 0.0001) return;

      map.zoomTo(targetZoom, { duration: 0, around });
    };

    outerContainer.addEventListener("wheel", handleWheel, {
      passive: false,
      capture: true,
    });
    return () => {
      fineWheelDeltaAccumRef.current = 0;
      outerContainer.removeEventListener("wheel", handleWheel, {
        capture: true,
      });
    };
  }, [interactive, mapRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (typeof minZoom === "number") {
      map.setMinZoom(minZoom);
    }
    if (typeof maxZoom === "number") {
      map.setMaxZoom(maxZoom);
    }
  }, [minZoom, maxZoom, mapRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // Initial style is already provided in map constructor — record it and skip.
    if (!hasMountedStyleRef.current) {
      hasMountedStyleRef.current = true;
      prevStyleRef.current = style;
      return;
    }

    // Only defer to the one-time "load" event before the initial map load
    // completes. After initial load, map.isStyleLoaded() can transiently be
    // false while raster/DEM tiles fetch — waiting on "load" then would drop
    // style updates forever (leaving satellite/terrain layers stuck on).
    if (!hasInitialLoadedRef.current && !map.isStyleLoaded()) {
      const applyWhenReady = () => {
        map.setStyle(style);
        prevStyleRef.current = style;
      };
      map.once("load", applyWhenReady);
      return () => {
        map.off("load", applyWhenReady);
      };
    }

    // Fast path: apply paint/layout/zoom changes directly, and swap terrain
    // DEM/contour/satellite sources in place so adjusting elevation exaggeration
    // or toggling terrain layers never flashes the base map.
    const liveStyleReady = Boolean(map.getStyle()?.layers?.length);
    if (
      liveStyleReady &&
      prevStyleRef.current &&
      canApplyIncrementalWithTerrainSwap(prevStyleRef.current, style)
    ) {
      try {
        applyIncrementalStyleWithTerrainSwap(map, prevStyleRef.current, style);
      } catch {
        map.setStyle(style);
      }
    } else {
      map.setStyle(style);
    }

    prevStyleRef.current = style;
  }, [style, mapRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const presetChanged = lastPresetLoadSeqRef.current !== presetLoadSeq;
    if (presetChanged) {
      lastPresetLoadSeqRef.current = presetLoadSeq;
    }

    const currentCenter = map.getCenter();
    const centerDelta = Math.max(
      Math.abs(currentCenter.lng - center[0]),
      Math.abs(currentCenter.lat - center[1]),
    );
    const zoomDelta = Math.abs(map.getZoom() - zoom);
    const bearingDelta = Math.abs(map.getBearing() - bearing);
    const pitchDelta = Math.abs(map.getPitch() - pitch);

    const container = containerRef.current;
    const canvas = map.getCanvas();
    const needsResize = Boolean(
      container &&
        container.clientWidth > 0 &&
        container.clientHeight > 0 &&
        (Math.abs(container.clientWidth - canvas.clientWidth) > 1 ||
          Math.abs(container.clientHeight - canvas.clientHeight) > 1),
    );

    if (
      !presetChanged &&
      !needsResize &&
      centerDelta < MAP_CENTER_SYNC_EPSILON &&
      zoomDelta < MAP_ZOOM_SYNC_EPSILON
    ) {
      return;
    }

    if (
      presetChanged &&
      !needsResize &&
      centerDelta < MAP_CENTER_SYNC_EPSILON &&
      zoomDelta < MAP_ZOOM_SYNC_EPSILON &&
      bearingDelta < 0.05 &&
      pitchDelta < 0.05
    ) {
      return;
    }

    runSyncing(() => {
      map.stop();
      if (needsResize) {
        map.resize();
      }
      map.jumpTo({
        center,
        zoom,
        ...(presetChanged ? { bearing, pitch } : {}),
      });
    });
  }, [center, zoom, bearing, pitch, presetLoadSeq, overzoomScale, mapRef, runSyncing]);

  const normalizedOverzoomScale = Math.max(1, overzoomScale);
  const innerStyle: CSSProperties =
    normalizedOverzoomScale === 1
      ? { width: "100%", height: "100%" }
      : {
          width: `${normalizedOverzoomScale * 100}%`,
          height: `${normalizedOverzoomScale * 100}%`,
          transform: `scale(${1 / normalizedOverzoomScale})`,
          transformOrigin: "top left",
        };

  return (
    <div
      ref={outerContainerRef}
      className="map-container"
      style={{ ...containerStyle, overflow: "hidden" }}
    >
      <div ref={containerRef} style={innerStyle} />
    </div>
  );
}
