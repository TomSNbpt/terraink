import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  APIProvider,
  AltitudeMode,
  Pin,
} from "@vis.gl/react-google-maps";
import {
  GestureHandling,
  Map3D,
  MapMode,
  Marker3D,
  Polyline3D,
  type Map3DCameraChangedEvent,
  type Map3DRef,
} from "@vis.gl/react-google-maps/3d";
import type { Route } from "@/features/routes/domain/types";
import {
  routeEndpointMarkerItems,
  type RouteDistanceUnit,
} from "@/features/routes/infrastructure/helpers";
import type { MarkerItem } from "@/features/markers/domain/types";
import { MAP_MAX_PITCH } from "@/features/map/infrastructure/constants";

const GMP_ATTRIBUTION_IDS = ["gmp_mcp_codeassist_v1_aistudio"];
const EARTH_METERS_PER_PIXEL_AT_Z0 = 156543.03392;
// Google Maps 3D vertical FOV is ~45 deg -> 2 * tan(22.5 deg) ≈ 0.828427
const MAP3D_TAN_HALF_FOV_X2 = 2 * Math.tan((22.5 * Math.PI) / 180);
const MIN_RANGE_METERS = 120;
const MAX_RANGE_METERS = 25_000_000;

export interface Google3DCameraState {
  lat: number;
  lon: number;
  zoom: number;
  bearing: number;
  pitch: number;
}

interface GoogleMap3DViewProps {
  center: { lat: number; lon: number };
  zoom: number;
  bearing: number;
  pitch: number;
  interactive: boolean;
  cameraSyncSeq: number;
  routes: Route[];
  showRoutes: boolean;
  distanceUnit?: RouteDistanceUnit;
  markers: MarkerItem[];
  showMarkers: boolean;
  onCameraMove: (camera: Google3DCameraState) => void;
  onCameraMoveEnd: (camera: Google3DCameraState) => void;
  onSwitchToDraped: () => void;
}

function normalizeHeading(bearing: number): number {
  const normalized = ((bearing % 360) + 360) % 360;
  return Math.abs(normalized - 360) < 0.001 || Math.abs(normalized) < 0.001
    ? 0
    : normalized;
}

function normalizeBearing(heading: number): number {
  const normalized = ((((heading + 180) % 360) + 360) % 360) - 180;
  return Math.abs(normalized) < 0.001 ? 0 : normalized;
}

function clampPitch(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(MAP_MAX_PITCH, value));
}

function zoomToRangeMeters(
  zoom: number,
  lat: number,
  viewportHeightPx: number,
): number {
  const safeLat = Math.max(-85, Math.min(85, lat));
  const cosLat = Math.max(0.05, Math.cos((safeLat * Math.PI) / 180));
  const metersPerPixel =
    (EARTH_METERS_PER_PIXEL_AT_Z0 * cosLat) / Math.pow(2, zoom);
  const verticalSpanMeters = metersPerPixel * Math.max(viewportHeightPx, 240);
  const range = verticalSpanMeters / MAP3D_TAN_HALF_FOV_X2;
  return Math.max(MIN_RANGE_METERS, Math.min(MAX_RANGE_METERS, range));
}

function rangeMetersToZoom(
  range: number,
  lat: number,
  viewportHeightPx: number,
): number {
  const safeLat = Math.max(-85, Math.min(85, lat));
  const cosLat = Math.max(0.05, Math.cos((safeLat * Math.PI) / 180));
  const safeRange = Math.max(MIN_RANGE_METERS, range);
  const verticalSpanMeters = safeRange * MAP3D_TAN_HALF_FOV_X2;
  const metersPerPixel = verticalSpanMeters / Math.max(viewportHeightPx, 240);
  const zoom = Math.log2(
    (EARTH_METERS_PER_PIXEL_AT_Z0 * cosLat) / Math.max(metersPerPixel, 1e-6),
  );
  return Math.max(0.5, Math.min(20, zoom));
}

function checkWebGL2Available(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    return Boolean(gl);
  } catch {
    return false;
  }
}

function getRoutePolylineSegments(route: Route): {
  key: string;
  coordinates: google.maps.LatLngLiteral[];
}[] {
  const rawSegments = route.segments ?? [];
  const segments: {
    key: string;
    coordinates: google.maps.LatLngLiteral[];
  }[] = [];

  for (let s = 0; s < rawSegments.length; s += 1) {
    const seg = rawSegments[s];
    if (!seg || seg.length < 2) continue;
    // Keep high vertex fidelity so polylines hug steep terrain slopes cleanly.
    const step = seg.length > 2500 ? Math.ceil(seg.length / 2500) : 1;
    const coords: google.maps.LatLngLiteral[] = [];
    for (let i = 0; i < seg.length; i += step) {
      const pt = seg[i];
      if (!Number.isFinite(pt.lat) || !Number.isFinite(pt.lon)) continue;
      coords.push({ lat: pt.lat, lng: pt.lon });
    }
    const last = seg[seg.length - 1];
    if (
      last &&
      Number.isFinite(last.lat) &&
      Number.isFinite(last.lon) &&
      (coords.length === 0 ||
        coords[coords.length - 1].lat !== last.lat ||
        coords[coords.length - 1].lng !== last.lon)
    ) {
      coords.push({ lat: last.lat, lng: last.lon });
    }
    if (coords.length >= 2) {
      segments.push({ key: `${route.id}:${s}`, coordinates: coords });
    }
  }
  return segments;
}

export default function GoogleMap3DView({
  center,
  zoom,
  bearing,
  pitch,
  interactive,
  cameraSyncSeq,
  routes,
  showRoutes,
  distanceUnit = "ft",
  markers,
  showMarkers,
  onCameraMove,
  onCameraMoveEnd,
  onSwitchToDraped,
}: GoogleMap3DViewProps) {
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY ?? "").trim();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const map3dRef = useRef<Map3DRef | null>(null);
  const [viewportHeightPx, setViewportHeightPx] = useState(640);
  const [mapError, setMapError] = useState<string | null>(null);
  const hasWebGL2 = useMemo(() => checkWebGL2Available(), []);

  const userInteractingUntilRef = useRef(0);
  const idleTimerRef = useRef<number | null>(null);
  const onCameraMoveRef = useRef(onCameraMove);
  const onCameraMoveEndRef = useRef(onCameraMoveEnd);
  onCameraMoveRef.current = onCameraMove;
  onCameraMoveEndRef.current = onCameraMoveEnd;

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const h = el.getBoundingClientRect().height;
      if (Number.isFinite(h) && h > 40) {
        setViewportHeightPx(h);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const [cameraView, setCameraView] = useState(() => ({
    center: { lat: center.lat, lng: center.lon, altitude: 0 },
    range: zoomToRangeMeters(zoom, center.lat, 640),
    heading: normalizeHeading(bearing),
    tilt: clampPitch(pitch),
    roll: 0,
  }));

  // Sync external camera changes (D-pad, zoom buttons/slider, recenter, search, preset load)
  useEffect(() => {
    if (Date.now() < userInteractingUntilRef.current) {
      return;
    }
    const nextRange = zoomToRangeMeters(zoom, center.lat, viewportHeightPx);
    const nextHeading = normalizeHeading(bearing);
    const nextTilt = clampPitch(pitch);
    setCameraView((prev) => {
      const latDiff = Math.abs(prev.center.lat - center.lat);
      const lngDiff = Math.abs(prev.center.lng - center.lon);
      const rangeDiff = Math.abs(prev.range - nextRange) / Math.max(prev.range, 1);
      const headingDiff = Math.abs(prev.heading - nextHeading);
      const tiltDiff = Math.abs(prev.tilt - nextTilt);
      if (
        latDiff < 1e-6 &&
        lngDiff < 1e-6 &&
        rangeDiff < 0.002 &&
        headingDiff < 0.05 &&
        tiltDiff < 0.05
      ) {
        return prev;
      }
      return {
        center: {
          lat: center.lat,
          lng: center.lon,
          altitude: prev.center.altitude ?? 0,
        },
        range: nextRange,
        heading: nextHeading,
        tilt: nextTilt,
        roll: 0,
      };
    });
  }, [
    center.lat,
    center.lon,
    zoom,
    bearing,
    pitch,
    viewportHeightPx,
    cameraSyncSeq,
  ]);

  useEffect(() => {
    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
    };
  }, []);

  const handleCameraChanged = useCallback(
    (ev: Map3DCameraChangedEvent) => {
      const detail = ev.detail;
      if (!detail || !detail.center) return;

      const lat = Number(detail.center.lat);
      const lon = Number(detail.center.lng);
      const altitude = Number(detail.center.altitude ?? 0);
      const range = Number(detail.range);
      const heading = Number(detail.heading ?? 0);
      const tilt = clampPitch(Number(detail.tilt ?? 0));

      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(range)) {
        return;
      }

      setCameraView({
        center: { lat, lng: lon, altitude: Number.isFinite(altitude) ? altitude : 0 },
        range,
        heading: normalizeHeading(heading),
        tilt,
        roll: Number.isFinite(detail.roll) ? detail.roll : 0,
      });

      if (!interactive) return;

      userInteractingUntilRef.current = Date.now() + 260;
      const nextCamera: Google3DCameraState = {
        lat,
        lon,
        zoom: rangeMetersToZoom(range, lat, viewportHeightPx),
        bearing: normalizeBearing(heading),
        pitch: tilt,
      };
      onCameraMoveRef.current(nextCamera);

      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
      idleTimerRef.current = window.setTimeout(() => {
        idleTimerRef.current = null;
        onCameraMoveEndRef.current(nextCamera);
      }, 180);
    },
    [interactive, viewportHeightPx],
  );

  const visibleRoutePolylines = useMemo(() => {
    if (!showRoutes || routes.length === 0) return [];
    const items: {
      key: string;
      coordinates: google.maps.LatLngLiteral[];
      strokeColor: string;
      strokeWidth: number;
      outerColor?: string;
      outerWidth?: number;
    }[] = [];

    for (const route of routes) {
      if (route.visible === false) continue;
      const segments = getRoutePolylineSegments(route);
      for (const seg of segments) {
        items.push({
          key: seg.key,
          coordinates: seg.coordinates,
          strokeColor: route.color || "#ef4444",
          strokeWidth: Math.max(2, Math.min(20, (route.strokeWidth ?? 3) * 1.6)),
          ...(route.outlineEnabled && route.outlineColor
            ? {
                outerColor: route.outlineColor,
                outerWidth: Math.max(0.15, Math.min(0.6, (route.outlineWidth ?? 1.5) * 0.15)),
              }
            : {}),
        });
      }
    }
    return items;
  }, [routes, showRoutes]);

  const visibleRouteEndpointMarkers = useMemo(() => {
    if (!showRoutes || routes.length === 0) return [];
    return routeEndpointMarkerItems(routes, undefined, distanceUnit).filter(
      (item) => Number.isFinite(item.lat) && Number.isFinite(item.lon),
    );
  }, [routes, showRoutes, distanceUnit]);

  const visibleMarkers = useMemo(() => {
    if (!showMarkers || markers.length === 0) return [];
    return markers.filter(
      (marker) =>
        Number.isFinite(marker.lat) &&
        Number.isFinite(marker.lon),
    );
  }, [markers, showMarkers]);

  if (!apiKey || !hasWebGL2 || mapError) {
    const message = !apiKey
      ? "Google Photorealistic 3D requires VITE_GOOGLE_MAPS_API_KEY."
      : !hasWebGL2
        ? "WebGL2 is unavailable in this browser for Google Photorealistic 3D."
        : mapError;
    return (
      <div className="google-map-3d-fallback" ref={wrapperRef}>
        <div className="google-map-3d-fallback-card">
          <p>{message}</p>
          <button
            type="button"
            className="google-map-3d-fallback-btn"
            onClick={onSwitchToDraped}
          >
            Switch to Draped 3D terrain
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={wrapperRef}
      className={`google-map-3d-layer${interactive ? " is-interactive" : ""}`}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        zIndex: 1,
        pointerEvents: interactive ? "auto" : "none",
      }}
    >
      <APIProvider
        apiKey={apiKey}
        libraries={["maps3d", "marker"]}
        language="en"
        region="US"
        onError={() => {
          setMapError("Unable to load Google Maps Photorealistic 3D.");
        }}
      >
        <Map3D
          ref={map3dRef}
          mode={MapMode.SATELLITE}
          defaultLabelsDisabled
          defaultUIHidden
          gestureHandling={
            interactive ? GestureHandling.GREEDY : GestureHandling.COOPERATIVE
          }
          center={cameraView.center}
          range={cameraView.range}
          heading={cameraView.heading}
          tilt={cameraView.tilt}
          roll={cameraView.roll}
          onCameraChanged={handleCameraChanged}
          onError={() => {
            setMapError("Google Photorealistic 3D encountered a rendering error.");
          }}
          internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
          style={{ width: "100%", height: "100%", display: "block" }}
        >
          {visibleRoutePolylines.map((item) => (
            <Polyline3D
              key={item.key}
              coordinates={item.coordinates}
              altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
              drawsOccludedSegments={false}
              geodesic
              strokeColor={item.strokeColor}
              strokeWidth={item.strokeWidth}
              outerColor={item.outerColor}
              outerWidth={item.outerWidth}
            />
          ))}

          {visibleRouteEndpointMarkers.map((item) => (
            <Marker3D
              key={item.id}
              position={{ lat: item.lat, lng: item.lon }}
              altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
              drawsWhenOccluded={false}
            >
              <Pin
                background={item.color || "#ef4444"}
                borderColor={item.strokeColor || "#ffffff"}
                glyphColor={item.labelColor || "#ffffff"}
                glyphText={item.labelText || undefined}
                scale={Math.max(0.55, Math.min(1.4, (item.size ?? 20) / 24))}
              />
            </Marker3D>
          ))}

          {visibleMarkers.map((marker) => (
            <Marker3D
              key={marker.id}
              position={{ lat: marker.lat, lng: marker.lon }}
              altitudeMode={AltitudeMode.CLAMP_TO_GROUND}
              drawsWhenOccluded={false}
              label={marker.labelText || undefined}
            >
              <Pin
                background={marker.color || "#ef4444"}
                borderColor="#ffffff"
                glyphColor="#ffffff"
                scale={Math.max(0.65, Math.min(1.6, (marker.size ?? 24) / 24))}
              />
            </Marker3D>
          ))}
        </Map3D>
      </APIProvider>
    </div>
  );
}
