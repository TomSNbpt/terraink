export interface LatLng {
  lat: number;
  lng: number;
  ele?: number | null;
}

export type MapMode = 'view' | 'edit-course' | 'adjust-overlay' | 'two-point-align';

export type WaypointKind = 'start' | 'via' | 'turnaround' | 'finish';

export interface ControlWaypoint {
  id: string;
  lat: number;
  lng: number;
  label?: string;
  kind?: WaypointKind;
}

export type SegmentMode = 'road' | 'freehand';
export type RoutingProfile = 'street-snap' | 'foot' | 'bike' | 'car';

export interface RouteSegment {
  id: string;
  fromId: string;
  toId: string;
  mode: SegmentMode;
  /** Full road-snapped or straight-line coordinates between fromId and toId */
  coords: LatLng[];
  distanceMeters: number;
  routingStatus?: 'ok' | 'loading' | 'fallback';
}

export interface CourseSnapshot {
  waypoints: ControlWaypoint[];
  segments: RouteSegment[];
  isDraftFromVision?: boolean;
  draftNote?: string;
}

export interface MessyGpxLayer {
  id: string;
  type: 'gpx';
  name: string;
  visible: boolean;
  opacity: number; // 0..100
  locked: boolean;
  color: string;
  points: LatLng[];
  waypoints: Array<{ lat: number; lng: number; name?: string }>;
  rawDistanceMeters: number;
  startPoint: LatLng | null;
  endPoint: LatLng | null;
  sourceKind: 'track' | 'route' | 'waypoints';
}

export interface OverlayTransform {
  centerLat: number;
  centerLng: number;
  widthMeters: number;
  heightMeters: number;
  rotationDeg: number; // -180 to +180
}

export interface GeoreferenceMeta {
  city?: string;
  region?: string;
  country?: string;
  eventName?: string;
  keyStreets?: string[];
  startLandmark?: string;
  finishLandmark?: string;
  confidence?: 'high' | 'medium' | 'low';
  method?: 'gemini-bounds' | 'nominatim-fallback' | 'manual' | 'two-point-aligned' | 'map-center';
  notes?: string;
}

export interface RasterOverlayLayer {
  id: string;
  type: 'image' | 'pdf';
  name: string;
  pageNumber?: number;
  pageCount?: number;
  dataUrl: string;
  imageWidth: number;
  imageHeight: number;
  visible: boolean;
  opacity: number; // 0..100
  locked: boolean;
  transform: OverlayTransform;
  georef?: GeoreferenceMeta;
}

export type ReferenceLayer = MessyGpxLayer | RasterOverlayLayer;

export type RacePresetId = 'marathon' | 'half' | '10k' | '5k' | 'custom';

export interface TargetDistanceConfig {
  preset: RacePresetId;
  targetMiles: number;
}

export interface ElevationSummary {
  status: 'idle' | 'fetching' | 'ready' | 'partial' | 'error';
  populatedCount: number;
  totalCount: number;
  gainMeters: number;
  lossMeters: number;
  minMeters: number | null;
  maxMeters: number | null;
  lastError?: string;
  /** Elevations aligned to the simplified export points */
  values: Array<number | null>;
}

export interface ExportOptions {
  description: string;
  includeElevation: boolean;
  includeStartFinishWpts: boolean;
  distanceMarkers: 'none' | 'miles' | 'km';
  includeTimestamps: boolean;
}

export interface ApiNotice {
  id: string;
  tone: 'info' | 'warning' | 'error' | 'success';
  message: string;
  detail?: string;
}

export type TwoPointAlignStep = 'osmA' | 'imgA' | 'osmB' | 'imgB' | 'ready';

export interface TwoPointAlignState {
  layerId: string;
  activeStep: TwoPointAlignStep;
  overlayDimOverride: 'auto' | 'dim' | 'full';
  /** Matching OSM map coordinates */
  mapPt1: LatLng | null;
  mapPt2: LatLng | null;
  /** Normalized image coordinates (0..1, 0..1) */
  imgPt1: { u: number; v: number } | null;
  imgPt2: { u: number; v: number } | null;
}

export interface VisionGeorefResponse {
  eventName: string;
  city: string;
  region: string;
  country: string;
  geocodeQuery: string;
  startLandmark: string;
  finishLandmark: string;
  keyStreets: string[];
  confidence: 'high' | 'medium' | 'low';
  bounds: { south: number; west: number; north: number; east: number } | null;
  notes: string;
}

export interface VisionExtractedAnchor {
  label: string;
  query: string;
  role: 'start' | 'turn' | 'mile' | 'turnaround' | 'finish';
  mileHint?: string;
  relativeX: number;
  relativeY: number;
}

export interface VisionCourseResponse {
  courseName: string;
  city: string;
  estimatedDistanceText: string;
  confidence: 'high' | 'medium' | 'low';
  notes: string;
  orderedAnchors: VisionExtractedAnchor[];
}
