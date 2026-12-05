import type { Coordinate } from "@/shared/geo/types";
import type {
  ROUTE_LINE_STYLES,
  ROUTE_MILE_MARKER_INTERVALS,
} from "./constants";

export type RouteLineStyle = (typeof ROUTE_LINE_STYLES)[number];
export type RouteMileMarkerInterval =
  (typeof ROUTE_MILE_MARKER_INTERVALS)[number];

export type RouteSource = "gpx" | "manual";

export interface RouteEndpointMarker {
  iconId: string;
  color: string;
  size: number;
  outlineEnabled?: boolean;
}

export interface Route {
  id: string;
  label: string;
  source: RouteSource;
  sourceFilename?: string;
  gpxFile?: string;
  segments: Coordinate[][];
  color: string;
  strokeWidth: number;
  outlineEnabled?: boolean;
  outlineColor?: string;
  outlineWidth?: number;
  outline2Enabled?: boolean;
  outline2Color?: string;
  outline2Width?: number;
  opacity: number;
  lineStyle: RouteLineStyle;
  visible: boolean;
  showEndpoints: boolean;
  showMileMarkers?: boolean;
  mileMarkerInterval?: RouteMileMarkerInterval;
  mileMarkerSize?: number;
  showMileMarkerNumbers?: boolean;
  separateOverlaps?: boolean;
  overlapSpacing?: number;
  startMarker: RouteEndpointMarker;
  finishMarker: RouteEndpointMarker;
}

export interface RouteDefaults {
  color: string;
  strokeWidth: number;
  outlineEnabled?: boolean;
  outlineColor?: string;
  outlineWidth?: number;
  outline2Enabled?: boolean;
  outline2Color?: string;
  outline2Width?: number;
  opacity: number;
  lineStyle: RouteLineStyle;
  startIconId: string;
  finishIconId: string;
}

export interface RouteBounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

export interface ParsedGpx {
  label: string;
  segments: Coordinate[][];
  bounds: RouteBounds;
  pointCount: number;
}
