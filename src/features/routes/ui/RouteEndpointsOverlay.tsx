import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { MapInstanceRef } from "@/features/map/domain/types";
import type { Route } from "@/features/routes/domain/types";
import type { MarkerIconDefinition } from "@/features/markers/domain/types";
import { findMarkerIcon } from "@/features/markers/infrastructure/iconRegistry";
import MarkerVisual from "@/features/markers/ui/MarkerVisual";
import {
  routeEndpointMarkerItems,
  type RouteDistanceUnit,
} from "@/features/routes/infrastructure/helpers";
import {
  isLngLatOccludedByTerrain,
  projectLngLatOnMap,
  subscribeMapOverlaySync,
} from "@/features/routes/infrastructure/maplibre3dRoutes";

interface RouteEndpointsOverlayProps {
  routes: Route[];
  customIcons: MarkerIconDefinition[];
  mapRef: MapInstanceRef;
  visible: boolean;
  overzoomScale: number;
  distanceUnit?: RouteDistanceUnit;
}

export default function RouteEndpointsOverlay({
  routes,
  customIcons,
  mapRef,
  visible,
  overzoomScale,
  distanceUnit = "ft",
}: RouteEndpointsOverlayProps) {
  const [renderTick, setRenderTick] = useState(0);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const sync = () => setRenderTick((value) => value + 1);
    return subscribeMapOverlaySync(map, sync);
  }, [mapRef]);

  const map = mapRef.current;
  const projected = useMemo(() => {
    if (!map || !visible) return [];

    const projectPoint = (lat: number, lon: number) => {
      const p = projectLngLatOnMap(map, lat, lon, { overzoomScale });
      return p ? { x: p.x, y: p.y } : null;
    };

    const markerItems = routeEndpointMarkerItems(
      routes,
      {
        project: projectPoint,
        sizeScale: 1,
        strokeScale: 1,
      },
      distanceUnit,
    );

    const items: {
      key: string;
      x: number;
      y: number;
      icon: MarkerIconDefinition;
      color: string;
      size: number;
      strokeColor?: string;
      strokeWidth?: number;
      outerStrokeColor?: string;
      outerStrokeWidth?: number;
      labelText?: string;
      labelColor?: string;
    }[] = [];

    for (const marker of markerItems) {
      const icon = findMarkerIcon(marker.iconId, customIcons);
      if (!icon) continue;
      if (isLngLatOccludedByTerrain(map, marker.lat, marker.lon)) continue;
      const p = projectPoint(marker.lat, marker.lon);
      if (!p) continue;
      items.push({
        key: marker.id,
        x: p.x + (marker.offsetX ?? 0),
        y: p.y + (marker.offsetY ?? 0),
        icon,
        color: marker.color,
        size: marker.size,
        strokeColor: marker.strokeColor,
        strokeWidth: marker.strokeWidth,
        outerStrokeColor: marker.outerStrokeColor,
        outerStrokeWidth: marker.outerStrokeWidth,
        labelText: marker.labelText,
        labelColor: marker.labelColor,
      });
    }

    return items;
    // renderTick drives recomputation when the map view or 3D terrain changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, routes, customIcons, visible, overzoomScale, distanceUnit, renderTick]);

  if (!visible || projected.length === 0) {
    return null;
  }

  return (
    <div className="poster-route-endpoints" aria-hidden="true">
      {projected.map(
        ({
          key,
          x,
          y,
          icon,
          color,
          size,
          strokeColor,
          strokeWidth,
          outerStrokeColor,
          outerStrokeWidth,
          labelText,
          labelColor,
        }) => (
          <div
            key={key}
            className="poster-route-endpoint"
            style={{ left: `${x}px`, top: `${y}px` } as CSSProperties}
          >
            <MarkerVisual
              icon={icon}
              size={size}
              color={color}
              strokeColor={strokeColor}
              strokeWidth={strokeWidth}
              outerStrokeColor={outerStrokeColor}
              outerStrokeWidth={outerStrokeWidth}
              labelText={labelText}
              labelColor={labelColor}
            />
          </div>
        ),
      )}
    </div>
  );
}
