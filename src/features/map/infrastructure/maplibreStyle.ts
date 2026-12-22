import type { ResolvedTheme } from "@/features/theme/domain/types";
import { MAP_OVERZOOM_SCALE } from "@/features/map/infrastructure/constants";
import {
  CONTOUR_MAJOR_LAYER_ID,
  CONTOUR_MINOR_LAYER_ID,
  DEFAULT_CONTOUR_DENSITY,
  DEFAULT_HILLSHADE_METHOD,
  HILLSHADE_LAYER_ID,
  TERRAIN_3D_SOURCE_ID,
  TERRAIN_CONTOUR_SOURCE_ID,
  TERRAIN_DEM_PACK_SCALE,
  TERRAIN_DEM_SOURCE_ID,
  deriveTerrainColors,
  getTerrainContourTileUrl,
  getTerrainDemTileUrl,
  normalizeContourDensity,
  normalizeHillshadeMethod,
  normalizeTerrainExaggeration,
  type ContourDensity,
  type HillshadeMethod,
} from "@/features/map/infrastructure/terrainDem";
import {
  DEFAULT_SATELLITE_COLOR_MODE,
  DEFAULT_SATELLITE_IMAGERY_SOURCE,
  DEFAULT_SATELLITE_SEAMLESS_COLOR,
  SATELLITE_LAYER_ID,
  SATELLITE_SOURCE_ID,
  getSatelliteSourceMaxZoom,
  getSatelliteTileUrl,
  normalizeSatelliteColorBands,
  normalizeSatelliteColorMode,
  normalizeSatelliteImagerySource,
  normalizeSatelliteOpacity,
  normalizeSatelliteSaturation,
  normalizeSatelliteSimplification,
  type SatelliteColorMode,
  type SatelliteImagerySource,
} from "@/features/map/infrastructure/satelliteImagery";
import {
  DEFAULT_PAPERCUT_BATHY_PALETTE,
  DEFAULT_PAPERCUT_PALETTE,
  PAPERCUT_BATHY_LAYER_ID,
  PAPERCUT_BATHY_SOURCE_ID,
  PAPERCUT_LAYER_ID,
  PAPERCUT_MAX_ZOOM,
  PAPERCUT_SOURCE_ID,
  getPapercutBathyTileUrl,
  getPapercutTileUrl,
  normalizePapercutBathyMaxDepth,
  normalizePapercutBathyMinDepth,
  normalizePapercutBathyPalette,
  normalizePapercutPalette,
  normalizePapercutPaperGrain,
  normalizePapercutShadowDepth,
  normalizePapercutSmoothing,
  normalizePapercutSteps,
  type PapercutBathyPalette,
  type PapercutPalette,
} from "@/features/map/infrastructure/papercutTerrain";
import {
  DEFAULT_WATERCOLOR_BRUSH_STYLE,
  WATERCOLOR_BATHY_LAYER_ID,
  WATERCOLOR_BATHY_SOURCE_ID,
  WATERCOLOR_LAYER_ID,
  WATERCOLOR_MAX_ZOOM,
  WATERCOLOR_SOURCE_ID,
  getWatercolorBathyTileUrl,
  getWatercolorTileUrl,
  normalizeWatercolorBrushStyle,
  normalizeWatercolorEdgeBleed,
  normalizeWatercolorPaperGrain,
  normalizeWatercolorPigmentPooling,
  type WatercolorBrushStyle,
} from "@/features/map/infrastructure/watercolorTerrain";
import {
  ARTISTIC_TRANSPORT_LAYER_ID,
  ARTISTIC_TRANSPORT_SOURCE_ID,
  ARTISTIC_WATERWAYS_LAYER_ID,
  ARTISTIC_WATERWAYS_SOURCE_ID,
  getArtisticLinesTileUrl,
} from "@/features/map/infrastructure/artisticLines";
import {
  DEFAULT_ARTISTIC_RENDERING,
  normalizeArtisticRenderingConfig,
  type ArtisticRenderingConfig,
} from "@/features/map/domain/artisticRendering";
import { clamp } from "@/shared/geo/math";
import { blendHex, normalizeHexColor } from "@/shared/utils/color";
import type { SourceSpecification, StyleSpecification } from "maplibre-gl";

const OPENFREEMAP_FALLBACK_SOURCE = "https://tiles.openfreemap.org/planet";
const OPENFREEMAP_FALLBACK_GLYPHS =
  "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
const SOURCE_ID = "openfreemap";

function resolveOpenFreeMapSourceUrl(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/openfreemap/planet`;
  }
  return OPENFREEMAP_FALLBACK_SOURCE;
}

function resolveOpenFreeMapGlyphsUrl(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/openfreemap/fonts/{fontstack}/{range}.pbf`;
  }
  return OPENFREEMAP_FALLBACK_GLYPHS;
}

export function transformMapRequest(url: string): { url: string } {
  if (typeof window !== "undefined" && window.location?.origin) {
    if (
      url.startsWith("/api/openfreemap/") ||
      url.startsWith("/api/elevation/") ||
      url.startsWith("/api/satellite/")
    ) {
      return { url: `${window.location.origin}${url}` };
    }
    try {
      const parsed = new URL(url);
      if (
        (parsed.pathname.startsWith("/api/openfreemap/") ||
          parsed.pathname.startsWith("/api/elevation/")) &&
        parsed.origin !== window.location.origin
      ) {
        return {
          url: `${window.location.origin}${parsed.pathname}${parsed.search}`,
        };
      }
    } catch {
      // Leave non-URL strings untouched
    }
  }
  return { url };
}

/**
 * OpenFreeMap is OpenMapTiles-based and can generalize data at low zooms.
 * Setting maxzoom explicitly keeps high zoom behavior deterministic (standard overzoom above this level).
 */
const SOURCE_MAX_ZOOM = 14;

const BUILDING_BLEND_FACTOR = 0.14;
const BUILDING_FILL_OPACITY = 0.84;
const MAP_BUILDING_MIN_ZOOM_DEFAULT = 8;
const MAP_BUILDING_MIN_ZOOM_PRESERVE = 8.2;
const DETAIL_PRESERVE_DISTANCE_METERS = 30_000;

const MAP_WATERWAY_WIDTH_STOPS: [number, number][] = [
  [0, 0.2],
  [6, 0.34],
  [12, 0.8],
  [18, 2.4],
];

const MAP_RAIL_WIDTH_STOPS: [number, number][] = [
  [3, 0.4],
  [6, 0.7],
  [10, 1],
  [18, 1.5],
];

/**
 * Road classes are intentionally broad in minor/detail buckets so dense road texture
 * remains visible when the camera zooms out.
 */
const MAP_ROAD_MAJOR_CLASSES = ["motorway"];

const MAP_ROAD_MINOR_HIGH_CLASSES = [
  "primary",
  "primary_link",
  "secondary",
  "secondary_link",
  "motorway_link",
  "trunk",
  "trunk_link",
];

const MAP_ROAD_MINOR_MID_CLASSES = ["tertiary", "tertiary_link", "minor"];

const MAP_ROAD_MINOR_LOW_CLASSES = [
  "residential",
  "living_street",
  "unclassified",
  "road",
  "street",
  "street_limited",
  "service",
];

const MAP_ROAD_PATH_CLASSES = ["path", "pedestrian", "cycleway", "track"];
const MAP_RAIL_CLASSES = ["rail", "transit"];

export type RoadPathStyle = "solid" | "dashed" | "dotted";

export const ROAD_PATH_STYLE_OPTIONS: {
  value: RoadPathStyle;
  label: string;
}[] = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
];

export const DEFAULT_ROAD_PATH_STYLE: RoadPathStyle = "solid";
export const DEFAULT_ROAD_PATH_THICKNESS = "1";
export const MIN_ROAD_PATH_THICKNESS = 0.5;
export const MAX_ROAD_PATH_THICKNESS = 3;

export function normalizeRoadPathStyle(value: unknown): RoadPathStyle {
  if (value === "dashed" || value === "dotted") return value;
  return "solid";
}

export function normalizeRoadPathThickness(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_ROAD_PATH_THICKNESS);
  return Number(
    clamp(
      Math.round(num * 4) / 4,
      MIN_ROAD_PATH_THICKNESS,
      MAX_ROAD_PATH_THICKNESS,
    ).toFixed(2),
  );
}

export const MIN_PLACE_NAME_DETAIL = 1;
export const MAX_PLACE_NAME_DETAIL = 5;
export const DEFAULT_PLACE_NAME_DETAIL = "3";

export const PLACE_NAME_DETAIL_LABELS: Record<number, string> = {
  1: "Countries",
  2: "States & regions",
  3: "Cities",
  4: "Towns",
  5: "Villages & areas",
};

export function normalizePlaceNameDetail(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_PLACE_NAME_DETAIL);
  return Math.round(clamp(num, MIN_PLACE_NAME_DETAIL, MAX_PLACE_NAME_DETAIL));
}

export const MIN_POLITICAL_BOUNDARY_DETAIL = 1;
export const MAX_POLITICAL_BOUNDARY_DETAIL = 3;
export const DEFAULT_POLITICAL_BOUNDARY_DETAIL = "2";

export const POLITICAL_BOUNDARY_DETAIL_LABELS: Record<number, string> = {
  1: "Countries",
  2: "Countries & states",
  3: "Countries, states & cities",
};

export function normalizePoliticalBoundaryDetail(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return Number(DEFAULT_POLITICAL_BOUNDARY_DETAIL);
  return Math.round(
    clamp(num, MIN_POLITICAL_BOUNDARY_DETAIL, MAX_POLITICAL_BOUNDARY_DETAIL),
  );
}

function resolveLabelHaloColor(textHex: string, landHex: string): string {
  const cleanText = normalizeHexColor(textHex) || "#FFFFFF";
  const cleanLand = normalizeHexColor(landHex) || "#14202B";
  const tr = Number.parseInt(cleanText.slice(1, 3), 16);
  const tg = Number.parseInt(cleanText.slice(3, 5), 16);
  const tb = Number.parseInt(cleanText.slice(5, 7), 16);
  const textLum = (0.299 * tr + 0.587 * tg + 0.114 * tb) / 255;

  const lr = Number.parseInt(cleanLand.slice(1, 3), 16);
  const lg = Number.parseInt(cleanLand.slice(3, 5), 16);
  const lb = Number.parseInt(cleanLand.slice(5, 7), 16);
  const landLum = (0.299 * lr + 0.587 * lg + 0.114 * lb) / 255;

  // Use the theme's land color when it already provides clear contrast against
  // the label text; otherwise fall back to a crisp dark/light halo.
  if (Math.abs(textLum - landLum) >= 0.35) {
    return cleanLand;
  }
  return textLum >= 0.5 ? "#0B1218" : "#F5F6F2";
}

/**
 * Two-stage minor/path rendering:
 * - overview layer: very thin roads at low zoom so detail does not disappear abruptly
 * - detail layer: thicker, readable network from mid zoom upward
 */
const MAP_ROAD_MINOR_HIGH_OVERVIEW_WIDTH_STOPS: [number, number][] = [
  [0, 0.1],
  [4, 0.18],
  [8, 0.3],
  [11, 0.46],
];
const MAP_ROAD_MINOR_MID_OVERVIEW_WIDTH_STOPS: [number, number][] = [
  [0, 0.08],
  [4, 0.14],
  [8, 0.24],
  [11, 0.36],
];
const MAP_ROAD_MINOR_LOW_OVERVIEW_WIDTH_STOPS: [number, number][] = [
  [0, 0.06],
  [4, 0.1],
  [8, 0.18],
  [11, 0.3],
];
const MAP_ROAD_MINOR_HIGH_DETAIL_WIDTH_STOPS: [number, number][] = [
  [6, 0.46],
  [10, 0.8],
  [14, 1.48],
  [18, 2.7],
];
const MAP_ROAD_MINOR_MID_DETAIL_WIDTH_STOPS: [number, number][] = [
  [6, 0.34],
  [10, 0.62],
  [14, 1.2],
  [18, 2.35],
];
const MAP_ROAD_MINOR_LOW_DETAIL_WIDTH_STOPS: [number, number][] = [
  [6, 0.24],
  [10, 0.44],
  [14, 0.84],
  [18, 1.65],
];

const MAP_ROAD_PATH_OVERVIEW_WIDTH_STOPS: [number, number][] = [
  [5, 0.06],
  [8, 0.1],
  [11, 0.2],
];
const MAP_ROAD_PATH_DETAIL_WIDTH_STOPS: [number, number][] = [
  [8, 0.2],
  [12, 0.42],
  [16, 0.85],
  [18, 1.3],
];

const MAP_ROAD_MAJOR_WIDTH_STOPS: [number, number][] = [
  [0, 0.36],
  [3, 0.52],
  [9, 1.1],
  [14, 2.05],
  [18, 3.3],
];

const ROAD_MINOR_OVERVIEW_MIN_ZOOM = 0;
const ROAD_MINOR_DETAIL_MIN_ZOOM = 6;
const ROAD_PATH_OVERVIEW_MIN_ZOOM = 5;
const ROAD_PATH_DETAIL_MIN_ZOOM = 8;
const ROAD_OVERVIEW_MAX_ZOOM = 11.8;

const LINE_GEOMETRY_FILTER = [
  "match",
  ["geometry-type"],
  ["LineString", "MultiLineString"],
  true,
  false,
] as const;

/**
 * Over-zoom preview/export shrinks rendered strokes after viewport scale compensation.
 * Apply a global width boost to keep perceived stroke thickness closer to non-overzoom output.
 */
const OVERZOOM_LINE_WIDTH_SCALE = Math.pow(MAP_OVERZOOM_SCALE, 0.8);

function resolveBuildingMinZoom(distanceMeters?: number): number {
  if (
    Number.isFinite(distanceMeters) &&
    Number(distanceMeters) <= DETAIL_PRESERVE_DISTANCE_METERS
  ) {
    return MAP_BUILDING_MIN_ZOOM_PRESERVE;
  }
  return MAP_BUILDING_MIN_ZOOM_DEFAULT;
}

function widthExpr(stops: [number, number][]): any {
  const flat = stops.flatMap(([zoom, width]) => [zoom, width]);
  return ["interpolate", ["linear"], ["zoom"], ...flat];
}

function opacityExpr(stops: [number, number][]): any {
  const flat = stops.flatMap(([zoom, opacity]) => [zoom, opacity]);
  return ["interpolate", ["linear"], ["zoom"], ...flat];
}

function scaledStops(
  stops: [number, number][],
  scale: number,
): [number, number][] {
  return stops.map(([zoom, width]) => [zoom, width * scale]);
}

function compensateLineWidthStops(
  stops: [number, number][],
): [number, number][] {
  return scaledStops(stops, OVERZOOM_LINE_WIDTH_SCALE);
}

function lineClassFilter(classes: string[]): any {
  return [
    "all",
    LINE_GEOMETRY_FILTER,
    ["match", ["get", "class"], classes, true, false],
  ];
}

export function generateMapStyle(
  theme: ResolvedTheme,
  options?: {
    includeLandcover?: boolean;
    includeBuildings?: boolean;
    includeWater?: boolean;
    includeWaterways?: boolean;
    includeParks?: boolean;
    includeAeroway?: boolean;
    includeRail?: boolean;
    includeRoads?: boolean;
    includeRoadPath?: boolean;
    roadPathStyle?: RoadPathStyle;
    roadPathThickness?: number;
    includeRoadMinorLow?: boolean;
    includeRoadOutline?: boolean;
    artisticRendering?: ArtisticRenderingConfig;
    includeTerrain3d?: boolean;
    includeHillshade?: boolean;
    terrainExaggeration?: number;
    hillshadeExaggeration?: number;
    hillshadeDirection?: number;
    hillshadeMethod?: HillshadeMethod;
    hillshadeShadowColor?: string;
    hillshadeHighlightColor?: string;
    includeContours?: boolean;
    contourDensity?: ContourDensity;
    contourOpacity?: number;
    contourColor?: string;
    includeSatelliteLand?: boolean;
    satelliteImagerySource?: SatelliteImagerySource;
    satelliteSeamlessColor?: boolean;
    satelliteColorMode?: SatelliteColorMode;
    satelliteOpacity?: number;
    satelliteSimplification?: number;
    satelliteColorBands?: number;
    satelliteSaturation?: number;
    includePapercut?: boolean;
    papercutPalette?: PapercutPalette;
    papercutSteps?: number;
    papercutSmoothing?: number;
    papercutShadowDepth?: number;
    papercutPaperGrain?: number;
    papercutLowColor?: string;
    papercutHighColor?: string;
    includePapercutBathy?: boolean;
    papercutBathyPalette?: PapercutBathyPalette;
    papercutBathySteps?: number;
    papercutBathySmoothing?: number;
    papercutBathyShadowDepth?: number;
    papercutBathyPaperGrain?: number;
    papercutBathyMinDepth?: number;
    papercutBathyMaxDepth?: number | null;
    papercutBathyShallowColor?: string;
    papercutBathyDeepColor?: string;
    includeWatercolor?: boolean;
    includeWatercolorBathy?: boolean;
    watercolorBrushStyle?: WatercolorBrushStyle;
    watercolorEdgeBleed?: number;
    watercolorPigmentPooling?: number;
    watercolorPaperGrain?: number;
    includePlaceNames?: boolean;
    placeNameDetail?: number;
    placeNamesPolitical?: boolean;
    placeNamesPeaks?: boolean;
    placeNamesParks?: boolean;
    placeNamesWater?: boolean;
    includePoliticalBoundaries?: boolean;
    politicalBoundaryDetail?: number;
    politicalBoundariesCounty?: boolean;
    distanceMeters?: number;
  },
): StyleSpecification {
  const buildingFill =
    theme.map.buildings ||
    blendHex(
      theme.map.land || "#ffffff",
      theme.ui.text || "#111111",
      BUILDING_BLEND_FACTOR,
    );

  const includeLandcover = options?.includeLandcover ?? true;
  const includeBuildings = options?.includeBuildings ?? true;
  const includeWater = options?.includeWater ?? true;
  const includeWaterways = options?.includeWaterways ?? false;
  const includeParks = options?.includeParks ?? true;
  const includeAeroway = options?.includeAeroway ?? true;
  const includeRail = options?.includeRail ?? true;
  const includeRoads = options?.includeRoads ?? true;
  const includeRoadPath = options?.includeRoadPath ?? true;
  const roadPathStyle = normalizeRoadPathStyle(
    options?.roadPathStyle ?? DEFAULT_ROAD_PATH_STYLE,
  );
  const roadPathThickness = normalizeRoadPathThickness(
    options?.roadPathThickness,
  );
  const roadPathDasharray =
    roadPathStyle === "dashed"
      ? [2.5, 2]
      : roadPathStyle === "dotted"
        ? [0.2, 2.2]
        : undefined;
  const roadPathLineCap: "butt" | "round" =
    roadPathStyle === "dashed" ? "butt" : "round";
  const includeRoadMinorLow = options?.includeRoadMinorLow ?? true;
  const includeRoadOutline = options?.includeRoadOutline ?? true;
  const artisticRendering = options?.artisticRendering
    ? normalizeArtisticRenderingConfig(options.artisticRendering)
    : DEFAULT_ARTISTIC_RENDERING;
  const isArtisticLines = artisticRendering.mode === "artistic";
  const includeTerrain3d = options?.includeTerrain3d ?? false;
  const includeHillshade = options?.includeHillshade ?? false;
  const terrainExaggeration = normalizeTerrainExaggeration(
    options?.terrainExaggeration,
  );
  const hillshadeExaggeration = clamp(
    Number.isFinite(options?.hillshadeExaggeration)
      ? Number(options?.hillshadeExaggeration)
      : 0.55,
    0.05,
    1,
  );
  const hillshadeDirection =
    (((Number.isFinite(options?.hillshadeDirection)
      ? Number(options?.hillshadeDirection)
      : 315) %
      360) +
      360) %
    360;
  const hillshadeMethod = normalizeHillshadeMethod(
    options?.hillshadeMethod ?? DEFAULT_HILLSHADE_METHOD,
  );
  const includeContours = options?.includeContours ?? false;
  const contourDensity = normalizeContourDensity(
    options?.contourDensity ?? DEFAULT_CONTOUR_DENSITY,
  );
  const contourOpacity = clamp(
    Number.isFinite(options?.contourOpacity)
      ? Number(options?.contourOpacity)
      : 0.45,
    0.05,
    1,
  );
  const includeSatelliteLand = options?.includeSatelliteLand ?? false;
  const satelliteImagerySource = normalizeSatelliteImagerySource(
    options?.satelliteImagerySource ?? DEFAULT_SATELLITE_IMAGERY_SOURCE,
  );
  const satelliteSeamlessColor =
    options?.satelliteSeamlessColor ?? DEFAULT_SATELLITE_SEAMLESS_COLOR;
  const satelliteColorMode = normalizeSatelliteColorMode(
    options?.satelliteColorMode ?? DEFAULT_SATELLITE_COLOR_MODE,
  );
  const satelliteOpacity = normalizeSatelliteOpacity(options?.satelliteOpacity);
  const satelliteSimplification = normalizeSatelliteSimplification(
    options?.satelliteSimplification,
  );
  const satelliteColorBands = normalizeSatelliteColorBands(
    options?.satelliteColorBands,
  );
  const satelliteSaturation = normalizeSatelliteSaturation(
    options?.satelliteSaturation,
  );
  const satelliteRasterSaturation = clamp(
    Number((satelliteSaturation - 1).toFixed(3)),
    -1,
    1,
  );
  const includePapercut = options?.includePapercut ?? false;
  const papercutPalette = normalizePapercutPalette(
    options?.papercutPalette ?? DEFAULT_PAPERCUT_PALETTE,
  );
  const papercutSteps = normalizePapercutSteps(options?.papercutSteps);
  const papercutSmoothing = normalizePapercutSmoothing(
    options?.papercutSmoothing,
  );
  const papercutShadowDepth = normalizePapercutShadowDepth(
    options?.papercutShadowDepth,
  );
  const papercutPaperGrain = normalizePapercutPaperGrain(
    options?.papercutPaperGrain,
  );
  const papercutLowColor = options?.papercutLowColor ?? "";
  const papercutHighColor = options?.papercutHighColor ?? "";
  const includePapercutBathy = options?.includePapercutBathy ?? false;
  const papercutBathyPalette = normalizePapercutBathyPalette(
    options?.papercutBathyPalette ?? DEFAULT_PAPERCUT_BATHY_PALETTE,
  );
  const papercutBathySteps = normalizePapercutSteps(
    options?.papercutBathySteps,
  );
  const papercutBathySmoothing = normalizePapercutSmoothing(
    options?.papercutBathySmoothing,
  );
  const papercutBathyShadowDepth = normalizePapercutShadowDepth(
    options?.papercutBathyShadowDepth,
  );
  const papercutBathyPaperGrain = normalizePapercutPaperGrain(
    options?.papercutBathyPaperGrain,
  );
  const papercutBathyMinDepth = normalizePapercutBathyMinDepth(
    options?.papercutBathyMinDepth,
  );
  const papercutBathyMaxDepth = normalizePapercutBathyMaxDepth(
    options?.papercutBathyMaxDepth,
  );
  const papercutBathyShallowColor = options?.papercutBathyShallowColor ?? "";
  const papercutBathyDeepColor = options?.papercutBathyDeepColor ?? "";
  const includeWatercolor = options?.includeWatercolor ?? false;
  const includeWatercolorBathy = options?.includeWatercolorBathy ?? false;
  const watercolorBrushStyle = normalizeWatercolorBrushStyle(
    options?.watercolorBrushStyle ?? DEFAULT_WATERCOLOR_BRUSH_STYLE,
  );
  const watercolorEdgeBleed = normalizeWatercolorEdgeBleed(
    options?.watercolorEdgeBleed,
  );
  const watercolorPigmentPooling = normalizeWatercolorPigmentPooling(
    options?.watercolorPigmentPooling,
  );
  const watercolorPaperGrain = normalizeWatercolorPaperGrain(
    options?.watercolorPaperGrain,
  );
  const replacesBaseLand =
    includeSatelliteLand || includePapercut || includeWatercolor;
  const includePlaceNames =
    (options?.includePlaceNames ?? false) && !includeTerrain3d;
  const placeNameDetail = normalizePlaceNameDetail(options?.placeNameDetail);
  const placeNamesPolitical = options?.placeNamesPolitical ?? true;
  const placeNamesPeaks = options?.placeNamesPeaks ?? true;
  const placeNamesParks = options?.placeNamesParks ?? true;
  const placeNamesWater = options?.placeNamesWater ?? true;
  const includePoliticalBoundaries =
    options?.includePoliticalBoundaries ?? false;
  const politicalBoundaryDetail = normalizePoliticalBoundaryDetail(
    options?.politicalBoundaryDetail,
  );
  const politicalBoundariesCounty =
    options?.politicalBoundariesCounty ?? false;
  const placeLabelTextColor =
    normalizeHexColor(theme.ui.text || "") || "#FFFFFF";
  const politicalBoundaryColor =
    normalizeHexColor(theme.ui.text || "") || "#1F2933";
  const placeLabelHaloColor = resolveLabelHaloColor(
    placeLabelTextColor,
    theme.map.land || "#14202B",
  );
  const labelSizeScale = Math.pow(MAP_OVERZOOM_SCALE, 0.85);
  const scaledLabelSizeExpr = (stops: [number, number][]): any =>
    widthExpr(scaledStops(stops, labelSizeScale));
  const labelNameExpr: any = [
    "coalesce",
    ["get", "name:en"],
    ["get", "name:latin"],
    ["get", "name"],
  ];
  const waterNameFilter: any =
    placeNameDetail <= 1
      ? ["match", ["get", "class"], ["ocean", "sea"], true, false]
      : placeNameDetail === 2
        ? [
            "match",
            ["get", "class"],
            ["ocean", "sea", "bay", "strait", "gulf"],
            true,
            false,
          ]
        : ["has", "name"];
  const naturalRankMax =
    placeNameDetail <= 2 ? 2 : placeNameDetail === 3 ? 5 : placeNameDetail === 4 ? 12 : 9999;
  const naturalRankFilter: any =
    placeNameDetail >= 5
      ? ["has", "name"]
      : [
          "all",
          ["has", "name"],
          ["<=", ["coalesce", ["get", "rank"], 99], naturalRankMax],
        ];
  const derivedTerrain = deriveTerrainColors(theme);
  const hillshadeShadowColor =
    normalizeHexColor(options?.hillshadeShadowColor ?? "") ||
    derivedTerrain.shadow;
  const hillshadeHighlightColor =
    normalizeHexColor(options?.hillshadeHighlightColor ?? "") ||
    derivedTerrain.highlight;
  const hillshadeAccentColor =
    normalizeHexColor(options?.hillshadeShadowColor ?? "")
      ? blendHex(theme.map.land || "#ffffff", hillshadeShadowColor, 0.5)
      : derivedTerrain.accent;
  const contourColor =
    normalizeHexColor(options?.contourColor ?? "") || derivedTerrain.contour;
  const buildingMinZoom = resolveBuildingMinZoom(options?.distanceMeters);

  const minorHighCasingStops = scaledStops(
    MAP_ROAD_MINOR_HIGH_DETAIL_WIDTH_STOPS,
    1.45,
  );
  const minorMidCasingStops = scaledStops(
    MAP_ROAD_MINOR_MID_DETAIL_WIDTH_STOPS,
    1.15,
  );
  const pathCasingStops = scaledStops(
    MAP_ROAD_PATH_DETAIL_WIDTH_STOPS,
    1.6 * roadPathThickness,
  );
  const majorCasingStops = scaledStops(MAP_ROAD_MAJOR_WIDTH_STOPS, 1.38);
  const waterwayWidthStops = compensateLineWidthStops(MAP_WATERWAY_WIDTH_STOPS);
  const railWidthStops = compensateLineWidthStops(MAP_RAIL_WIDTH_STOPS);
  const roadMinorOverviewHighWidthStops = compensateLineWidthStops(
    MAP_ROAD_MINOR_HIGH_OVERVIEW_WIDTH_STOPS,
  );
  const roadMinorOverviewMidWidthStops = compensateLineWidthStops(
    MAP_ROAD_MINOR_MID_OVERVIEW_WIDTH_STOPS,
  );
  const roadMinorOverviewLowWidthStops = compensateLineWidthStops(
    MAP_ROAD_MINOR_LOW_OVERVIEW_WIDTH_STOPS,
  );
  const roadPathOverviewWidthStops = compensateLineWidthStops(
    scaledStops(MAP_ROAD_PATH_OVERVIEW_WIDTH_STOPS, roadPathThickness),
  );
  const roadMinorDetailHighWidthStops = compensateLineWidthStops(
    MAP_ROAD_MINOR_HIGH_DETAIL_WIDTH_STOPS,
  );
  const roadMinorDetailMidWidthStops = compensateLineWidthStops(
    MAP_ROAD_MINOR_MID_DETAIL_WIDTH_STOPS,
  );
  const roadMinorDetailLowWidthStops = compensateLineWidthStops(
    MAP_ROAD_MINOR_LOW_DETAIL_WIDTH_STOPS,
  );
  const roadPathDetailWidthStops = compensateLineWidthStops(
    scaledStops(MAP_ROAD_PATH_DETAIL_WIDTH_STOPS, roadPathThickness),
  );
  const roadMajorWidthStops = compensateLineWidthStops(
    MAP_ROAD_MAJOR_WIDTH_STOPS,
  );
  const roadMinorHighCasingStops =
    compensateLineWidthStops(minorHighCasingStops);
  const roadMinorMidCasingStops = compensateLineWidthStops(minorMidCasingStops);
  const roadPathCasingStops = compensateLineWidthStops(pathCasingStops);
  const roadMajorCasingStops = compensateLineWidthStops(majorCasingStops);
  const roadMinorHighColor = theme.map.roads.minor_high;
  const roadMinorMidColor = theme.map.roads.minor_mid;
  const roadMinorLowColor = theme.map.roads.minor_low;
  const roadPathColor = theme.map.roads.path;
  const roadOutlineColor = theme.map.roads.outline;

  const contourMinorWidthStops = compensateLineWidthStops([
    [5, 0.35],
    [10, 0.5],
    [14, 0.72],
    [18, 1.05],
  ]);
  const contourMajorWidthStops = compensateLineWidthStops([
    [5, 0.7],
    [10, 0.95],
    [14, 1.35],
    [18, 1.9],
  ]);

  const sources: Record<string, SourceSpecification> = {
    [SOURCE_ID]: {
      type: "vector",
      url: resolveOpenFreeMapSourceUrl(),
      maxzoom: SOURCE_MAX_ZOOM,
    },
  };

  const buildDemSourceSpec = (): SourceSpecification =>
    terrainExaggeration > 1.001
      ? {
          type: "raster-dem",
          tiles: [getTerrainDemTileUrl(terrainExaggeration)],
          encoding: "custom",
          redFactor: 256 * TERRAIN_DEM_PACK_SCALE,
          greenFactor: TERRAIN_DEM_PACK_SCALE,
          blueFactor: TERRAIN_DEM_PACK_SCALE / 256,
          baseShift: 32768 * TERRAIN_DEM_PACK_SCALE,
          tileSize: 256,
          maxzoom: 14,
        }
      : {
          type: "raster-dem",
          tiles: [getTerrainDemTileUrl(1)],
          encoding: "terrarium",
          tileSize: 256,
          maxzoom: 14,
        };

  if (includeHillshade) {
    sources[TERRAIN_DEM_SOURCE_ID] = buildDemSourceSpec();
  }

  if (includeTerrain3d) {
    sources[TERRAIN_3D_SOURCE_ID] = buildDemSourceSpec();
  }

  if (includeContours) {
    sources[TERRAIN_CONTOUR_SOURCE_ID] = {
      type: "vector",
      tiles: [getTerrainContourTileUrl(contourDensity, terrainExaggeration)],
      maxzoom: 15,
    };
  }

  if (includeSatelliteLand) {
    sources[SATELLITE_SOURCE_ID] = {
      type: "raster",
      tiles: [
        getSatelliteTileUrl(
          satelliteImagerySource,
          satelliteColorMode,
          satelliteSimplification,
          satelliteColorBands,
          satelliteSeamlessColor,
        ),
      ],
      tileSize: 256,
      maxzoom: getSatelliteSourceMaxZoom(satelliteImagerySource),
    };
  }

  if (includePapercut) {
    sources[PAPERCUT_SOURCE_ID] = {
      type: "raster",
      tiles: [
        getPapercutTileUrl({
          theme,
          palette: papercutPalette,
          steps: papercutSteps,
          smoothing: papercutSmoothing,
          shadowDepth: papercutShadowDepth,
          paperGrain: papercutPaperGrain,
          lowColor: papercutLowColor,
          highColor: papercutHighColor,
          exaggeration: terrainExaggeration,
        }),
      ],
      tileSize: 256,
      maxzoom: PAPERCUT_MAX_ZOOM,
    };
  }

  if (includePapercutBathy) {
    sources[PAPERCUT_BATHY_SOURCE_ID] = {
      type: "raster",
      tiles: [
        getPapercutBathyTileUrl({
          theme,
          palette: papercutBathyPalette,
          steps: papercutBathySteps,
          smoothing: papercutBathySmoothing,
          shadowDepth: papercutBathyShadowDepth,
          paperGrain: papercutBathyPaperGrain,
          minDepthMeters: papercutBathyMinDepth,
          maxDepthMeters: papercutBathyMaxDepth,
          shallowColor: papercutBathyShallowColor,
          deepColor: papercutBathyDeepColor,
        }),
      ],
      tileSize: 256,
      maxzoom: PAPERCUT_MAX_ZOOM,
    };
  }

  if (includeWatercolor) {
    sources[WATERCOLOR_SOURCE_ID] = {
      type: "raster",
      tiles: [
        getWatercolorTileUrl({
          theme,
          palette: papercutPalette,
          steps: papercutSteps,
          smoothing: papercutSmoothing,
          brushStyle: watercolorBrushStyle,
          edgeBleed: watercolorEdgeBleed,
          pigmentPooling: watercolorPigmentPooling,
          paperGrain: watercolorPaperGrain,
          lowColor: papercutLowColor,
          highColor: papercutHighColor,
          exaggeration: terrainExaggeration,
        }),
      ],
      tileSize: 256,
      maxzoom: WATERCOLOR_MAX_ZOOM,
    };
  }

  if (includeWatercolorBathy) {
    sources[WATERCOLOR_BATHY_SOURCE_ID] = {
      type: "raster",
      tiles: [
        getWatercolorBathyTileUrl({
          theme,
          palette: papercutBathyPalette,
          steps: papercutBathySteps,
          smoothing: papercutBathySmoothing,
          brushStyle: watercolorBrushStyle,
          edgeBleed: watercolorEdgeBleed,
          pigmentPooling: watercolorPigmentPooling,
          paperGrain: watercolorPaperGrain,
          minDepthMeters: papercutBathyMinDepth,
          maxDepthMeters: papercutBathyMaxDepth,
          shallowColor: papercutBathyShallowColor,
          deepColor: papercutBathyDeepColor,
        }),
      ],
      tileSize: 256,
      maxzoom: WATERCOLOR_MAX_ZOOM,
    };
  }

  const artisticRoadColors = {
    major: theme.map.roads.major,
    minorHigh: roadMinorHighColor,
    minorMid: roadMinorMidColor,
    minorLow: roadMinorLowColor,
    path: roadPathColor,
    outline: roadOutlineColor,
  };
  const artisticPapercutBackdrop = {
    enabled: includePapercut,
    palette: papercutPalette,
    steps: papercutSteps,
    smoothing: papercutSmoothing,
    shadowDepth: papercutShadowDepth,
    paperGrain: papercutPaperGrain,
    exaggeration: terrainExaggeration,
    lowColor: papercutLowColor,
    highColor: papercutHighColor,
  };
  const artisticWatercolorBackdrop = {
    enabled: includeWatercolor,
    palette: papercutPalette,
    steps: papercutSteps,
    smoothing: papercutSmoothing,
    brushStyle: watercolorBrushStyle,
    edgeBleed: watercolorEdgeBleed,
    pigmentPooling: watercolorPigmentPooling,
    paperGrain: watercolorPaperGrain,
    exaggeration: terrainExaggeration,
    lowColor: papercutLowColor,
    highColor: papercutHighColor,
  };

  if (isArtisticLines && includeWaterways) {
    sources[ARTISTIC_WATERWAYS_SOURCE_ID] = {
      type: "raster",
      tiles: [
        getArtisticLinesTileUrl({
          group: "waterways",
          theme,
          config: artisticRendering,
          includeRoads,
          includeRoadPath,
          includeRail,
          includeRoadMinorLow,
          includeRoadOutline,
          roadPathStyle,
          roadPathThickness,
          roadColors: artisticRoadColors,
          papercutBackdrop: artisticPapercutBackdrop,
          watercolorBackdrop: artisticWatercolorBackdrop,
        }),
      ],
      tileSize: 256,
      maxzoom: 18,
    };
  }

  if (isArtisticLines && (includeRoads || includeRoadPath || includeRail)) {
    sources[ARTISTIC_TRANSPORT_SOURCE_ID] = {
      type: "raster",
      tiles: [
        getArtisticLinesTileUrl({
          group: "transport",
          theme,
          config: artisticRendering,
          includeRoads,
          includeRoadPath,
          includeRail,
          includeRoadMinorLow,
          includeRoadOutline,
          roadPathStyle,
          roadPathThickness,
          roadColors: artisticRoadColors,
          papercutBackdrop: artisticPapercutBackdrop,
          watercolorBackdrop: artisticWatercolorBackdrop,
        }),
      ],
      tileSize: 256,
      maxzoom: 18,
    };
  }

  const hillshadePaint: Record<string, unknown> =
    hillshadeMethod === "multidirectional"
      ? {
          "hillshade-method": "multidirectional",
          "hillshade-exaggeration": hillshadeExaggeration,
          "hillshade-exaggeration-transition": { duration: 0 },
          "hillshade-illumination-anchor": "viewport",
          "hillshade-illumination-direction": [
            (hillshadeDirection - 45 + 360) % 360,
            hillshadeDirection,
            (hillshadeDirection + 45) % 360,
          ],
          "hillshade-illumination-altitude": [30, 45, 30],
          "hillshade-shadow-color": [
            hillshadeShadowColor,
            hillshadeShadowColor,
            hillshadeShadowColor,
          ],
          "hillshade-shadow-color-transition": { duration: 0 },
          "hillshade-highlight-color": [
            hillshadeHighlightColor,
            hillshadeHighlightColor,
            hillshadeHighlightColor,
          ],
          "hillshade-highlight-color-transition": { duration: 0 },
          "hillshade-accent-color": hillshadeAccentColor,
        }
      : {
          "hillshade-method": hillshadeMethod,
          "hillshade-exaggeration": hillshadeExaggeration,
          "hillshade-exaggeration-transition": { duration: 0 },
          "hillshade-illumination-anchor": "viewport",
          "hillshade-illumination-direction": hillshadeDirection,
          "hillshade-illumination-altitude": 45,
          "hillshade-shadow-color": hillshadeShadowColor,
          "hillshade-shadow-color-transition": { duration: 0 },
          "hillshade-highlight-color": hillshadeHighlightColor,
          "hillshade-highlight-color-transition": { duration: 0 },
          "hillshade-accent-color": hillshadeAccentColor,
        };

  return {
    version: 8,
    glyphs: resolveOpenFreeMapGlyphsUrl(),
    sources,
    ...(includeTerrain3d
      ? {
          terrain: {
            source: TERRAIN_3D_SOURCE_ID,
            exaggeration: 1,
          },
        }
      : {}),
    layers: [
      {
        id: "background",
        type: "background",
        paint: { "background-color": theme.map.land },
      },

      // Optional stylized satellite land coloring replaces flat land/landcover/parks
      // while sitting underneath hillshading, contours, water, roads, and routes.
      ...(includeSatelliteLand
        ? [
            {
              id: SATELLITE_LAYER_ID,
              source: SATELLITE_SOURCE_ID,
              type: "raster" as const,
              layout: { visibility: "visible" as const },
              paint: {
                "raster-opacity": satelliteOpacity,
                "raster-opacity-transition": { duration: 0 },
                "raster-saturation": satelliteRasterSaturation,
                "raster-resampling": "linear" as const,
              },
            },
          ]
        : []),

      // Optional Papercut terrain replaces landcover/parks with layered hand-cut
      // paper elevation strata, drop shadows, and paper grain underneath water & roads.
      ...(includePapercut
        ? [
            {
              id: PAPERCUT_LAYER_ID,
              source: PAPERCUT_SOURCE_ID,
              type: "raster" as const,
              layout: { visibility: "visible" as const },
              paint: {
                "raster-opacity": 1,
                "raster-opacity-transition": { duration: 0 },
                "raster-resampling": "linear" as const,
              },
            },
          ]
        : []),

      // Optional Watercolor terrain replaces landcover/parks with translucent
      // painted elevation washes, pigment pooling, and cold-press paper grain.
      ...(includeWatercolor
        ? [
            {
              id: WATERCOLOR_LAYER_ID,
              source: WATERCOLOR_SOURCE_ID,
              type: "raster" as const,
              layout: { visibility: "visible" as const },
              paint: {
                "raster-opacity": 1,
                "raster-opacity-transition": { duration: 0 },
                "raster-resampling": "linear" as const,
              },
            },
          ]
        : []),

      // Landcover (forests, grass, farmland, etc.) drawn first so parks and
      // water can paint over it where they overlap. Ignored when satellite
      // land coloring or papercut terrain is active.
      {
        id: "landcover",
        source: SOURCE_ID,
        "source-layer": "landcover",
        type: "fill" as const,
        layout: {
          visibility:
            includeLandcover && !replacesBaseLand
              ? ("visible" as const)
              : ("none" as const),
        },
        paint: {
          "fill-color": theme.map.landcover,
          "fill-opacity": 0.7,
        },
      },

      // Parks are drawn before water so that marine protected areas / ocean parks
      // are always covered by the water layer and don't bleed the parks color onto oceans.
      {
        id: "park",
        source: SOURCE_ID,
        "source-layer": "park",
        type: "fill" as const,
        layout: {
          visibility:
            includeParks && !replacesBaseLand
              ? ("visible" as const)
              : ("none" as const),
        },
        paint: { "fill-color": theme.map.parks },
      },

      // Optional terrain relief and topographic contours sit above landcover/parks
      // and below water/roads so lakes stay clean and trail/road networks stay crisp.
      ...(includeHillshade
        ? [
            {
              id: HILLSHADE_LAYER_ID,
              source: TERRAIN_DEM_SOURCE_ID,
              type: "hillshade" as const,
              layout: { visibility: "visible" as const },
              paint: hillshadePaint as any,
            },
          ]
        : []),

      ...(includeContours
        ? [
            {
              id: CONTOUR_MINOR_LAYER_ID,
              source: TERRAIN_CONTOUR_SOURCE_ID,
              "source-layer": "contours",
              type: "line" as const,
              filter: ["==", ["get", "level"], 0] as any,
              layout: {
                visibility: "visible" as const,
                "line-cap": "round" as const,
                "line-join": "round" as const,
              },
              paint: {
                "line-color": contourColor,
                "line-width": widthExpr(contourMinorWidthStops),
                "line-opacity": Number((contourOpacity * 0.65).toFixed(3)),
              },
            },
            {
              id: CONTOUR_MAJOR_LAYER_ID,
              source: TERRAIN_CONTOUR_SOURCE_ID,
              "source-layer": "contours",
              type: "line" as const,
              filter: ["==", ["get", "level"], 1] as any,
              layout: {
                visibility: "visible" as const,
                "line-cap": "round" as const,
                "line-join": "round" as const,
              },
              paint: {
                "line-color": contourColor,
                "line-width": widthExpr(contourMajorWidthStops),
                "line-opacity": Number(contourOpacity.toFixed(3)),
              },
            },
          ]
        : []),

      {
        id: "water",
        source: SOURCE_ID,
        "source-layer": "water",
        type: "fill" as const,
        layout: { visibility: includeWater ? ("visible" as const) : ("none" as const) },
        paint: { "fill-color": theme.map.water },
      },

      // Optional Papercut bathymetry overlays ocean depth strata with coastline
      // drop shadows above base water while staying transparent on land & inland lakes.
      ...(includePapercutBathy
        ? [
            {
              id: PAPERCUT_BATHY_LAYER_ID,
              source: PAPERCUT_BATHY_SOURCE_ID,
              type: "raster" as const,
              layout: { visibility: "visible" as const },
              paint: {
                "raster-opacity": 1,
                "raster-opacity-transition": { duration: 0 },
                "raster-resampling": "linear" as const,
              },
            },
          ]
        : []),

      // Optional Watercolor bathymetry overlays translucent painted depth washes
      // above base water while staying transparent on land.
      ...(includeWatercolorBathy
        ? [
            {
              id: WATERCOLOR_BATHY_LAYER_ID,
              source: WATERCOLOR_BATHY_SOURCE_ID,
              type: "raster" as const,
              layout: { visibility: "visible" as const },
              paint: {
                "raster-opacity": 1,
                "raster-opacity-transition": { duration: 0 },
                "raster-resampling": "linear" as const,
              },
            },
          ]
        : []),

      {
        id: "waterway",
        source: SOURCE_ID,
        "source-layer": "waterway",
        type: "line" as const,
        metadata: { artisticOriginalVisible: includeWaterways },
        filter: lineClassFilter(["river", "canal", "stream", "ditch"]),
        paint: {
          "line-color": theme.map.waterway,
          "line-width": widthExpr(waterwayWidthStops),
        },
        layout: {
          visibility:
            includeWaterways && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },

      ...(isArtisticLines && includeWaterways
        ? [
            {
              id: ARTISTIC_WATERWAYS_LAYER_ID,
              source: ARTISTIC_WATERWAYS_SOURCE_ID,
              type: "raster" as const,
              layout: { visibility: "visible" as const },
              paint: {
                "raster-opacity": 1,
                "raster-opacity-transition": { duration: 0 },
                "raster-fade-duration": 0,
                "raster-resampling": "linear" as const,
              },
            },
          ]
        : []),

      {
        id: "aeroway",
        source: SOURCE_ID,
        "source-layer": "aeroway",
        type: "fill" as const,
        filter: [
          "match",
          ["geometry-type"],
          ["MultiPolygon", "Polygon"],
          true,
          false,
        ],
        layout: { visibility: includeAeroway ? ("visible" as const) : ("none" as const) },
        paint: {
          "fill-color": theme.map.aeroway,
          "fill-opacity": 0.85,
        },
      },

      {
        id: "building",
        source: SOURCE_ID,
        "source-layer": "building",
        type: "fill" as const,
        minzoom: buildingMinZoom,
        layout: { visibility: includeBuildings ? ("visible" as const) : ("none" as const) },
        paint: {
          "fill-color": buildingFill,
          "fill-opacity": BUILDING_FILL_OPACITY,
        },
      },

      {
        id: "rail",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line" as const,
        metadata: { artisticOriginalVisible: includeRail },
        filter: lineClassFilter(MAP_RAIL_CLASSES),
        paint: {
          "line-color": theme.map.rail,
          "line-width": widthExpr(railWidthStops),
          "line-opacity": opacityExpr([
            [0, 0.56],
            [12, 0.62],
            [18, 0.72],
          ]),
          "line-dasharray": [2, 1.6],
        },
        layout: {
          visibility:
            includeRail && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },

      // Low-zoom road overview layers (smallest -> largest so parent roads stay crisp)
      {
        id: "road-path-overview",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoadPath },
        minzoom: ROAD_PATH_OVERVIEW_MIN_ZOOM,
        maxzoom: ROAD_OVERVIEW_MAX_ZOOM,
        filter: lineClassFilter(MAP_ROAD_PATH_CLASSES),
        paint: {
          "line-color": roadPathColor,
          "line-width": widthExpr(roadPathOverviewWidthStops),
          "line-opacity": includeRoadPath
            ? opacityExpr([
                [5, 0.45],
                [9, 0.58],
                [12, 0],
              ])
            : 0,
          ...(roadPathDasharray ? { "line-dasharray": roadPathDasharray } : {}),
        },
        layout: {
          visibility:
            includeRoadPath && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": roadPathLineCap,
          "line-join": "round" as const,
        },
      },
      {
        id: "road-minor-overview-low",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoads },
        minzoom: ROAD_MINOR_OVERVIEW_MIN_ZOOM,
        maxzoom: ROAD_OVERVIEW_MAX_ZOOM,
        filter: lineClassFilter(MAP_ROAD_MINOR_LOW_CLASSES),
        paint: {
          "line-color": roadMinorLowColor,
          "line-width": widthExpr(roadMinorOverviewLowWidthStops),
          "line-opacity": includeRoadMinorLow
            ? opacityExpr([
                [0, 0.26],
                [8, 0.34],
                [12, 0],
              ])
            : 0,
        },
        layout: {
          visibility:
            includeRoads && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },
      {
        id: "road-minor-overview-mid",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoads },
        minzoom: ROAD_MINOR_OVERVIEW_MIN_ZOOM,
        maxzoom: ROAD_OVERVIEW_MAX_ZOOM,
        filter: lineClassFilter(MAP_ROAD_MINOR_MID_CLASSES),
        paint: {
          "line-color": roadMinorMidColor,
          "line-width": widthExpr(roadMinorOverviewMidWidthStops),
          "line-opacity": opacityExpr([
            [0, 0.46],
            [8, 0.56],
            [12, 0],
          ]),
        },
        layout: {
          visibility:
            includeRoads && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },
      {
        id: "road-minor-overview-high",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoads },
        minzoom: ROAD_MINOR_OVERVIEW_MIN_ZOOM,
        maxzoom: ROAD_OVERVIEW_MAX_ZOOM,
        filter: lineClassFilter(MAP_ROAD_MINOR_HIGH_CLASSES),
        paint: {
          "line-color": roadMinorHighColor,
          "line-width": widthExpr(roadMinorOverviewHighWidthStops),
          "line-opacity": opacityExpr([
            [0, 0.66],
            [8, 0.76],
            [12, 0],
          ]),
        },
        layout: {
          visibility:
            includeRoads && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },

      // Road outlines / casings (smallest -> largest, drawn below all road fills)
      {
        id: "road-path-casing",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: {
          artisticOriginalVisible:
            includeRoadPath && includeRoadOutline && roadPathStyle === "solid",
        },
        minzoom: ROAD_PATH_DETAIL_MIN_ZOOM,
        filter: lineClassFilter(MAP_ROAD_PATH_CLASSES),
        paint: {
          "line-color": roadOutlineColor,
          "line-width": widthExpr(roadPathCasingStops),
          "line-opacity":
            includeRoadOutline && includeRoadPath && roadPathStyle === "solid"
              ? opacityExpr([
                  [8, 0.62],
                  [12, 0.72],
                  [18, 0.85],
                ])
              : 0,
        },
        layout: {
          visibility:
            includeRoadPath &&
            includeRoadOutline &&
            roadPathStyle === "solid" &&
            !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },
      {
        id: "road-minor-mid-casing",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoads },
        minzoom: ROAD_MINOR_DETAIL_MIN_ZOOM,
        filter: lineClassFilter(MAP_ROAD_MINOR_MID_CLASSES),
        paint: {
          "line-color": roadOutlineColor,
          "line-width": widthExpr(roadMinorMidCasingStops),
          "line-opacity": includeRoadOutline
            ? opacityExpr([
                [6, 0.42],
                [12, 0.56],
                [18, 0.66],
              ])
            : 0,
        },
        layout: {
          visibility:
            includeRoads && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },
      {
        id: "road-minor-high-casing",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoads },
        minzoom: ROAD_MINOR_DETAIL_MIN_ZOOM,
        filter: lineClassFilter(MAP_ROAD_MINOR_HIGH_CLASSES),
        paint: {
          "line-color": roadOutlineColor,
          "line-width": widthExpr(roadMinorHighCasingStops),
          "line-opacity": includeRoadOutline
            ? opacityExpr([
                [6, 0.72],
                [12, 0.85],
                [18, 0.92],
              ])
            : 0,
        },
        layout: {
          visibility:
            includeRoads && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },
      {
        id: "road-major-casing",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoads },
        filter: lineClassFilter(MAP_ROAD_MAJOR_CLASSES),
        paint: {
          "line-color": roadOutlineColor,
          "line-width": widthExpr(roadMajorCasingStops),
          "line-opacity": includeRoadOutline ? 0.95 : 0,
        },
        layout: {
          visibility:
            includeRoads && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },

      // Road fills (smallest -> largest so larger roads cover smaller road endpoints)
      {
        id: "road-path",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoadPath },
        minzoom: ROAD_PATH_DETAIL_MIN_ZOOM,
        filter: lineClassFilter(MAP_ROAD_PATH_CLASSES),
        paint: {
          "line-color": roadPathColor,
          "line-width": widthExpr(roadPathDetailWidthStops),
          "line-opacity": includeRoadPath
            ? opacityExpr([
                [8, 0.7],
                [12, 0.82],
                [18, 0.95],
              ])
            : 0,
          ...(roadPathDasharray ? { "line-dasharray": roadPathDasharray } : {}),
        },
        layout: {
          visibility:
            includeRoadPath && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": roadPathLineCap,
          "line-join": "round" as const,
        },
      },
      {
        id: "road-minor-low",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoads },
        minzoom: ROAD_MINOR_DETAIL_MIN_ZOOM,
        filter: lineClassFilter(MAP_ROAD_MINOR_LOW_CLASSES),
        paint: {
          "line-color": roadMinorLowColor,
          "line-width": widthExpr(roadMinorDetailLowWidthStops),
          "line-opacity": includeRoadMinorLow
            ? opacityExpr([
                [6, 0.34],
                [10, 0.46],
                [18, 0.58],
              ])
            : 0,
        },
        layout: {
          visibility:
            includeRoads && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },
      {
        id: "road-minor-mid",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoads },
        minzoom: ROAD_MINOR_DETAIL_MIN_ZOOM,
        filter: lineClassFilter(MAP_ROAD_MINOR_MID_CLASSES),
        paint: {
          "line-color": roadMinorMidColor,
          "line-width": widthExpr(roadMinorDetailMidWidthStops),
          "line-opacity": opacityExpr([
            [6, 0.62],
            [10, 0.74],
            [18, 0.86],
          ]),
        },
        layout: {
          visibility:
            includeRoads && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },
      {
        id: "road-minor-high",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoads },
        minzoom: ROAD_MINOR_DETAIL_MIN_ZOOM,
        filter: lineClassFilter(MAP_ROAD_MINOR_HIGH_CLASSES),
        paint: {
          "line-color": roadMinorHighColor,
          "line-width": widthExpr(roadMinorDetailHighWidthStops),
          "line-opacity": opacityExpr([
            [6, 0.84],
            [10, 0.92],
            [18, 1],
          ]),
        },
        layout: {
          visibility:
            includeRoads && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },
      {
        id: "road-major",
        source: SOURCE_ID,
        "source-layer": "transportation",
        type: "line",
        metadata: { artisticOriginalVisible: includeRoads },
        filter: lineClassFilter(MAP_ROAD_MAJOR_CLASSES),
        paint: {
          "line-color": theme.map.roads.major,
          "line-width": widthExpr(roadMajorWidthStops),
        },
        layout: {
          visibility:
            includeRoads && !isArtisticLines
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },

      ...(isArtisticLines && (includeRoads || includeRoadPath || includeRail)
        ? [
            {
              id: ARTISTIC_TRANSPORT_LAYER_ID,
              source: ARTISTIC_TRANSPORT_SOURCE_ID,
              type: "raster" as const,
              layout: { visibility: "visible" as const },
              paint: {
                "raster-opacity": 1,
                "raster-opacity-transition": { duration: 0 },
                "raster-fade-duration": 0,
                "raster-resampling": "linear" as const,
              },
            },
          ]
        : []),

      // Optional Political Boundaries (land borders only, theme-matched hierarchy):
      // drawn above roads/water/terrain and below placename labels.
      {
        id: "boundary-city",
        source: SOURCE_ID,
        "source-layer": "boundary",
        type: "line" as const,
        filter: [
          "all",
          ["!=", ["get", "maritime"], 1],
          ["match", ["get", "admin_level"], [7, 8], true, false],
        ] as any,
        paint: {
          "line-color": politicalBoundaryColor,
          "line-width": widthExpr(
            scaledStops(
              [
                [7, 0.45],
                [11, 0.8],
                [15, 1.25],
              ],
              MAP_OVERZOOM_SCALE,
            ),
          ),
          "line-opacity": 0.42,
          "line-dasharray": [1.2, 2.2],
        },
        layout: {
          visibility:
            includePoliticalBoundaries && politicalBoundaryDetail >= 3
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },
      {
        id: "boundary-county",
        source: SOURCE_ID,
        "source-layer": "boundary",
        type: "line" as const,
        filter: [
          "all",
          ["!=", ["get", "maritime"], 1],
          ["match", ["get", "admin_level"], [5, 6], true, false],
        ] as any,
        paint: {
          "line-color": politicalBoundaryColor,
          "line-width": widthExpr(
            scaledStops(
              [
                [5, 0.5],
                [9, 0.95],
                [14, 1.45],
              ],
              MAP_OVERZOOM_SCALE,
            ),
          ),
          "line-opacity": 0.56,
          "line-dasharray": [2.8, 2.4],
        },
        layout: {
          visibility:
            includePoliticalBoundaries && politicalBoundariesCounty
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "butt" as const,
          "line-join": "round" as const,
        },
      },
      {
        id: "boundary-state",
        source: SOURCE_ID,
        "source-layer": "boundary",
        type: "line" as const,
        filter: [
          "all",
          ["!=", ["get", "maritime"], 1],
          ["match", ["get", "admin_level"], [3, 4], true, false],
        ] as any,
        paint: {
          "line-color": politicalBoundaryColor,
          "line-width": widthExpr(
            scaledStops(
              [
                [2, 0.7],
                [6, 1.25],
                [11, 1.85],
                [15, 2.35],
              ],
              MAP_OVERZOOM_SCALE,
            ),
          ),
          "line-opacity": 0.74,
          "line-dasharray": [6, 3.2],
        },
        layout: {
          visibility:
            includePoliticalBoundaries && politicalBoundaryDetail >= 2
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "butt" as const,
          "line-join": "round" as const,
        },
      },
      {
        id: "boundary-country",
        source: SOURCE_ID,
        "source-layer": "boundary",
        type: "line" as const,
        filter: [
          "all",
          ["!=", ["get", "maritime"], 1],
          ["==", ["get", "admin_level"], 2],
        ] as any,
        paint: {
          "line-color": politicalBoundaryColor,
          "line-width": widthExpr(
            scaledStops(
              [
                [1, 1.0],
                [5, 1.8],
                [10, 2.55],
                [15, 3.2],
              ],
              MAP_OVERZOOM_SCALE,
            ),
          ),
          "line-opacity": 0.9,
        },
        layout: {
          visibility:
            includePoliticalBoundaries && politicalBoundaryDetail >= 1
              ? ("visible" as const)
              : ("none" as const),
          "line-cap": "round" as const,
          "line-join": "round" as const,
        },
      },

      // Optional Placenames (natural features + political hierarchy) rendered
      // above roads/water/terrain using the theme's text color and a contrasting halo.
      {
        id: "natural-label-water",
        source: SOURCE_ID,
        "source-layer": "water_name",
        type: "symbol" as const,
        filter: waterNameFilter,
        layout: {
          visibility:
            includePlaceNames && placeNamesWater
              ? ("visible" as const)
              : ("none" as const),
          "text-field": labelNameExpr,
          "text-font": ["Noto Sans Italic"],
          "text-size": scaledLabelSizeExpr([
            [4, 9.5],
            [10, 11.5],
            [15, 13],
          ]),
          "text-letter-spacing": 0.06,
          "text-max-width": 8,
          "text-padding": 6,
        },
        paint: {
          "text-color": placeLabelTextColor,
          "text-opacity": 0.88,
          "text-halo-color": placeLabelHaloColor,
          "text-halo-width": 1.3 * labelSizeScale,
          "text-halo-blur": 0.6,
        },
      },
      {
        id: "natural-label-park",
        source: SOURCE_ID,
        "source-layer": "park",
        type: "symbol" as const,
        filter: naturalRankFilter,
        layout: {
          visibility:
            includePlaceNames && placeNamesParks
              ? ("visible" as const)
              : ("none" as const),
          "text-field": labelNameExpr,
          "text-font": ["Noto Sans Italic"],
          "text-size": scaledLabelSizeExpr([
            [6, 9.5],
            [11, 11],
            [15, 12.5],
          ]),
          "text-letter-spacing": 0.04,
          "text-max-width": 9,
          "text-padding": 6,
        },
        paint: {
          "text-color": placeLabelTextColor,
          "text-opacity": 0.88,
          "text-halo-color": placeLabelHaloColor,
          "text-halo-width": 1.3 * labelSizeScale,
          "text-halo-blur": 0.6,
        },
      },
      {
        id: "natural-label-peak",
        source: SOURCE_ID,
        "source-layer": "mountain_peak",
        type: "symbol" as const,
        filter: naturalRankFilter,
        layout: {
          visibility:
            includePlaceNames && placeNamesPeaks
              ? ("visible" as const)
              : ("none" as const),
          "text-field": labelNameExpr,
          "text-font": ["Noto Sans Regular"],
          "text-size": scaledLabelSizeExpr([
            [8, 9.5],
            [12, 11],
            [16, 12.5],
          ]),
          "text-letter-spacing": 0.03,
          "text-max-width": 8,
          "text-padding": 6,
        },
        paint: {
          "text-color": placeLabelTextColor,
          "text-opacity": 0.94,
          "text-halo-color": placeLabelHaloColor,
          "text-halo-width": 1.4 * labelSizeScale,
          "text-halo-blur": 0.5,
        },
      },
      {
        id: "place-label-village",
        source: SOURCE_ID,
        "source-layer": "place",
        type: "symbol" as const,
        filter: [
          "match",
          ["get", "class"],
          [
            "village",
            "hamlet",
            "suburb",
            "neighbourhood",
            "quarter",
            "isolated_dwelling",
          ],
          true,
          false,
        ] as any,
        layout: {
          visibility:
            includePlaceNames && placeNamesPolitical && placeNameDetail >= 5
              ? ("visible" as const)
              : ("none" as const),
          "text-field": labelNameExpr,
          "text-font": ["Noto Sans Regular"],
          "text-size": scaledLabelSizeExpr([
            [9, 9],
            [13, 10.5],
            [16, 12],
          ]),
          "text-max-width": 8,
          "text-padding": 5,
        },
        paint: {
          "text-color": placeLabelTextColor,
          "text-opacity": 0.9,
          "text-halo-color": placeLabelHaloColor,
          "text-halo-width": 1.3 * labelSizeScale,
          "text-halo-blur": 0.5,
        },
      },
      {
        id: "place-label-town",
        source: SOURCE_ID,
        "source-layer": "place",
        type: "symbol" as const,
        filter: [
          "match",
          ["get", "class"],
          ["town", "island"],
          true,
          false,
        ] as any,
        layout: {
          visibility:
            includePlaceNames && placeNamesPolitical && placeNameDetail >= 4
              ? ("visible" as const)
              : ("none" as const),
          "text-field": labelNameExpr,
          "text-font": ["Noto Sans Regular"],
          "text-size": scaledLabelSizeExpr([
            [7, 9.5],
            [11, 11.5],
            [15, 13.5],
          ]),
          "text-max-width": 8,
          "text-padding": 6,
        },
        paint: {
          "text-color": placeLabelTextColor,
          "text-opacity": 0.94,
          "text-halo-color": placeLabelHaloColor,
          "text-halo-width": 1.4 * labelSizeScale,
          "text-halo-blur": 0.5,
        },
      },
      {
        id: "place-label-city",
        source: SOURCE_ID,
        "source-layer": "place",
        type: "symbol" as const,
        filter: ["==", ["get", "class"], "city"] as any,
        layout: {
          visibility:
            includePlaceNames && placeNamesPolitical && placeNameDetail >= 3
              ? ("visible" as const)
              : ("none" as const),
          "text-field": labelNameExpr,
          "text-font": ["Noto Sans Bold"],
          "text-size": scaledLabelSizeExpr([
            [4, 10],
            [8, 13],
            [13, 16],
          ]),
          "text-letter-spacing": 0.03,
          "text-max-width": 8,
          "text-padding": 6,
        },
        paint: {
          "text-color": placeLabelTextColor,
          "text-opacity": 0.96,
          "text-halo-color": placeLabelHaloColor,
          "text-halo-width": 1.5 * labelSizeScale,
          "text-halo-blur": 0.5,
        },
      },
      {
        id: "place-label-state",
        source: SOURCE_ID,
        "source-layer": "place",
        type: "symbol" as const,
        filter: [
          "match",
          ["get", "class"],
          ["state", "province"],
          true,
          false,
        ] as any,
        layout: {
          visibility:
            includePlaceNames && placeNamesPolitical && placeNameDetail >= 2
              ? ("visible" as const)
              : ("none" as const),
          "text-field": labelNameExpr,
          "text-font": ["Noto Sans Bold"],
          "text-transform": "uppercase" as const,
          "text-size": scaledLabelSizeExpr([
            [3, 9.5],
            [7, 12],
            [11, 14],
          ]),
          "text-letter-spacing": 0.12,
          "text-max-width": 9,
          "text-padding": 8,
        },
        paint: {
          "text-color": placeLabelTextColor,
          "text-opacity": 0.92,
          "text-halo-color": placeLabelHaloColor,
          "text-halo-width": 1.5 * labelSizeScale,
          "text-halo-blur": 0.6,
        },
      },
      {
        id: "place-label-country",
        source: SOURCE_ID,
        "source-layer": "place",
        type: "symbol" as const,
        filter: ["==", ["get", "class"], "country"] as any,
        layout: {
          visibility:
            includePlaceNames && placeNamesPolitical && placeNameDetail >= 1
              ? ("visible" as const)
              : ("none" as const),
          "text-field": labelNameExpr,
          "text-font": ["Noto Sans Bold"],
          "text-transform": "uppercase" as const,
          "text-size": scaledLabelSizeExpr([
            [2, 11],
            [6, 14.5],
            [10, 17.5],
          ]),
          "text-letter-spacing": 0.16,
          "text-max-width": 10,
          "text-padding": 10,
        },
        paint: {
          "text-color": placeLabelTextColor,
          "text-opacity": 0.96,
          "text-halo-color": placeLabelHaloColor,
          "text-halo-width": 1.6 * labelSizeScale,
          "text-halo-blur": 0.6,
        },
      },
    ],
  };
}
