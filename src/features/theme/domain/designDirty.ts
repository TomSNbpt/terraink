import type { PosterForm } from "@/features/poster/application/posterReducer";
import type {
  ContourDensity,
  HillshadeMethod,
} from "@/features/map/infrastructure/terrainDem";
import type {
  GoogleTerrain3dMode,
  SatelliteColorMode,
  SatelliteImagerySource,
} from "@/features/map/infrastructure/satelliteImagery";
import type {
  PapercutBathyPalette,
  PapercutPalette,
} from "@/features/map/infrastructure/papercutTerrain";
import type {
  TerrainStyle,
  WatercolorBrushStyle,
} from "@/features/map/infrastructure/watercolorTerrain";
import type { RoadPathStyle } from "@/features/map/infrastructure/maplibreStyle";
import {
  areArtisticRenderingConfigsEqual,
  cloneArtisticRenderingConfig,
  type ArtisticRenderingConfig,
} from "@/features/map/domain/artisticRendering";
import { DEFAULT_ROUTE_MILE_MARKER_INTERVAL } from "@/features/routes/domain/constants";
import type {
  Route,
  RouteDefaults,
  RouteEndpointMarker,
  RouteLineStyle,
  RouteMileMarkerInterval,
} from "@/features/routes/domain/types";
import {
  DISPLAY_PALETTE_KEYS,
  type ResolvedTheme,
} from "@/features/theme/domain/types";
import { getThemeColorByPath } from "@/features/theme/domain/colorPaths";
import {
  getColorAdjustmentsFromForm,
  hasColorAdjustments,
} from "@/features/theme/domain/colorAdjust";
import { normalizeHexColor } from "@/shared/utils/color";
import {
  areOverlayGradientsEqual,
  cloneOverlayGradients,
  type OverlayGradientsConfig,
} from "@/features/poster/domain/overlayGradient";
import {
  areElevationProfilesEqual,
  cloneElevationProfile,
  type ElevationProfileConfig,
} from "@/features/poster/domain/elevationProfile";
import type { PosterTextMode } from "@/features/poster/domain/textBoxes";

export interface LayerToggleSnapshot {
  includeLandcover: boolean;
  includeBuildings: boolean;
  includeWater: boolean;
  includeWaterways: boolean;
  includeParks: boolean;
  includeAeroway: boolean;
  includePlaceNames: boolean;
  placeNameDetail: string;
  placeNamesPolitical: boolean;
  placeNamesPeaks: boolean;
  placeNamesParks: boolean;
  placeNamesWater: boolean;
  includePoliticalBoundaries: boolean;
  politicalBoundaryDetail: string;
  politicalBoundariesCounty: boolean;
  includeRail: boolean;
  includeRoads: boolean;
  includeRoadPath: boolean;
  roadPathStyle: RoadPathStyle;
  roadPathThickness: string;
  includeRoadMinorLow: boolean;
  includeRoadOutline: boolean;
  artisticRendering: ArtisticRenderingConfig;
  includeTerrain3d: boolean;
  googleTerrain3dMode: GoogleTerrain3dMode;
  includeHillshade: boolean;
  terrainExaggeration: string;
  hillshadeExaggeration: string;
  hillshadeDirection: string;
  hillshadeMethod: HillshadeMethod;
  hillshadeShadowColor: string;
  hillshadeHighlightColor: string;
  includeContours: boolean;
  contourDensity: ContourDensity;
  contourOpacity: string;
  contourColor: string;
  terrainStyle: TerrainStyle;
  includeSatelliteLand: boolean;
  satelliteImagerySource: SatelliteImagerySource;
  satelliteSeamlessColor: boolean;
  satelliteColorMode: SatelliteColorMode;
  satelliteOpacity: string;
  satelliteSimplification: string;
  satelliteColorBands: string;
  satelliteSaturation: string;
  includePapercut: boolean;
  papercutPalette: PapercutPalette;
  papercutSteps: string;
  papercutSmoothing: string;
  papercutShadowDepth: string;
  papercutPaperGrain: string;
  papercutLowColor: string;
  papercutHighColor: string;
  includePapercutBathy: boolean;
  papercutBathyAutoFit: boolean;
  papercutBathyPalette: PapercutBathyPalette;
  papercutBathySteps: string;
  papercutBathySmoothing: string;
  papercutBathyShadowDepth: string;
  papercutBathyPaperGrain: string;
  papercutBathyMinDepth: string;
  papercutBathyShallowColor: string;
  papercutBathyDeepColor: string;
  includeWatercolor: boolean;
  includeWatercolorBathy: boolean;
  watercolorBrushStyle: WatercolorBrushStyle;
  watercolorEdgeBleed: string;
  watercolorPigmentPooling: string;
  watercolorPaperGrain: string;
}

export interface TypographyDesignSnapshot {
  posterTextMode: PosterTextMode;
  showPosterText: boolean;
  showPosterCity: boolean;
  showPosterCountry: boolean;
  showPosterCoords: boolean;
  posterTextPositionEnabled: boolean;
  posterTextPositionY: number;
  posterTextScale: number;
  posterTextStrokeEnabled: boolean;
  posterTextStrokeWidth: number;
  posterTextStrokeColor: string;
  showMarkers: boolean;
  overlayGradients: OverlayGradientsConfig;
  elevationProfile: ElevationProfileConfig;
  displayCity: string;
  displayCountry: string;
  fontFamily: string;
}

export interface RouteStyleSnapshot {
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
  showEndpoints?: boolean;
  showMileMarkers?: boolean;
  mileMarkerInterval?: RouteMileMarkerInterval;
  mileMarkerSize?: number;
  showMileMarkerNumbers?: boolean;
  separateOverlaps?: boolean;
  overlapSpacing?: number;
  startMarker?: RouteEndpointMarker;
  finishMarker?: RouteEndpointMarker;
}

export interface ThemeDesignBaseline {
  layers: LayerToggleSnapshot;
  typography: TypographyDesignSnapshot;
  routeStyles: Record<string, RouteStyleSnapshot>;
  routeDefaults: RouteDefaults;
}

function cloneEndpointMarker(
  marker: RouteEndpointMarker | undefined,
): RouteEndpointMarker | undefined {
  return marker ? { ...marker } : undefined;
}

export function captureRouteStyleSnapshot(route: Route): RouteStyleSnapshot {
  return {
    color: route.color,
    strokeWidth: route.strokeWidth,
    outlineEnabled: route.outlineEnabled,
    outlineColor: route.outlineColor,
    outlineWidth: route.outlineWidth,
    outline2Enabled: route.outline2Enabled,
    outline2Color: route.outline2Color,
    outline2Width: route.outline2Width,
    opacity: route.opacity,
    lineStyle: route.lineStyle,
    showEndpoints: route.showEndpoints,
    showMileMarkers: Boolean(route.showMileMarkers),
    mileMarkerInterval: route.mileMarkerInterval,
    mileMarkerSize: route.mileMarkerSize,
    showMileMarkerNumbers: route.showMileMarkerNumbers ?? true,
    separateOverlaps: Boolean(route.separateOverlaps),
    overlapSpacing: route.overlapSpacing ?? 0,
    startMarker: cloneEndpointMarker(route.startMarker),
    finishMarker: cloneEndpointMarker(route.finishMarker),
  };
}

export function captureThemeDesignBaseline(
  form: PosterForm,
  routes: Route[],
  routeDefaults: RouteDefaults,
): ThemeDesignBaseline {
  const routeStyles: Record<string, RouteStyleSnapshot> = {};
  for (const route of routes) {
    routeStyles[route.id] = captureRouteStyleSnapshot(route);
  }
  return {
    layers: {
      includeLandcover: form.includeLandcover,
      includeBuildings: form.includeBuildings,
      includeWater: form.includeWater,
      includeWaterways: form.includeWaterways,
      includeParks: form.includeParks,
      includeAeroway: form.includeAeroway,
      includePlaceNames: form.includePlaceNames,
      placeNameDetail: form.placeNameDetail,
      placeNamesPolitical: form.placeNamesPolitical,
      placeNamesPeaks: form.placeNamesPeaks,
      placeNamesParks: form.placeNamesParks,
      placeNamesWater: form.placeNamesWater,
      includePoliticalBoundaries: form.includePoliticalBoundaries,
      politicalBoundaryDetail: form.politicalBoundaryDetail,
      politicalBoundariesCounty: form.politicalBoundariesCounty,
      includeRail: form.includeRail,
      includeRoads: form.includeRoads,
      includeRoadPath: form.includeRoadPath,
      roadPathStyle: form.roadPathStyle,
      roadPathThickness: form.roadPathThickness,
      includeRoadMinorLow: form.includeRoadMinorLow,
      includeRoadOutline: form.includeRoadOutline,
      artisticRendering: cloneArtisticRenderingConfig(form.artisticRendering),
      includeTerrain3d: form.includeTerrain3d,
      googleTerrain3dMode: form.googleTerrain3dMode,
      includeHillshade: form.includeHillshade,
      terrainExaggeration: form.terrainExaggeration,
      hillshadeExaggeration: form.hillshadeExaggeration,
      hillshadeDirection: form.hillshadeDirection,
      hillshadeMethod: form.hillshadeMethod,
      hillshadeShadowColor: form.hillshadeShadowColor,
      hillshadeHighlightColor: form.hillshadeHighlightColor,
      includeContours: form.includeContours,
      contourDensity: form.contourDensity,
      contourOpacity: form.contourOpacity,
      contourColor: form.contourColor,
      terrainStyle: form.terrainStyle,
      includeSatelliteLand: form.includeSatelliteLand,
      satelliteImagerySource: form.satelliteImagerySource,
      satelliteSeamlessColor: form.satelliteSeamlessColor,
      satelliteColorMode: form.satelliteColorMode,
      satelliteOpacity: form.satelliteOpacity,
      satelliteSimplification: form.satelliteSimplification,
      satelliteColorBands: form.satelliteColorBands,
      satelliteSaturation: form.satelliteSaturation,
      includePapercut: form.includePapercut,
      papercutPalette: form.papercutPalette,
      papercutSteps: form.papercutSteps,
      papercutSmoothing: form.papercutSmoothing,
      papercutShadowDepth: form.papercutShadowDepth,
      papercutPaperGrain: form.papercutPaperGrain,
      papercutLowColor: form.papercutLowColor,
      papercutHighColor: form.papercutHighColor,
      includePapercutBathy: form.includePapercutBathy,
      papercutBathyAutoFit: form.papercutBathyAutoFit,
      papercutBathyPalette: form.papercutBathyPalette,
      papercutBathySteps: form.papercutBathySteps,
      papercutBathySmoothing: form.papercutBathySmoothing,
      papercutBathyShadowDepth: form.papercutBathyShadowDepth,
      papercutBathyPaperGrain: form.papercutBathyPaperGrain,
      papercutBathyMinDepth: form.papercutBathyMinDepth,
      papercutBathyShallowColor: form.papercutBathyShallowColor,
      papercutBathyDeepColor: form.papercutBathyDeepColor,
      includeWatercolor: form.includeWatercolor,
      includeWatercolorBathy: form.includeWatercolorBathy,
      watercolorBrushStyle: form.watercolorBrushStyle,
      watercolorEdgeBleed: form.watercolorEdgeBleed,
      watercolorPigmentPooling: form.watercolorPigmentPooling,
      watercolorPaperGrain: form.watercolorPaperGrain,
    },
    typography: {
      posterTextMode: form.posterTextMode,
      showPosterText: form.showPosterText,
      showPosterCity: form.showPosterCity,
      showPosterCountry: form.showPosterCountry,
      showPosterCoords: form.showPosterCoords,
      posterTextPositionEnabled: form.posterTextPositionEnabled,
      posterTextPositionY: form.posterTextPositionY,
      posterTextScale: form.posterTextScale,
      posterTextStrokeEnabled: form.posterTextStrokeEnabled,
      posterTextStrokeWidth: form.posterTextStrokeWidth,
      posterTextStrokeColor: form.posterTextStrokeColor,
      showMarkers: form.showMarkers,
      overlayGradients: cloneOverlayGradients(form.overlayGradients),
      elevationProfile: cloneElevationProfile(form.elevationProfile),
      displayCity: form.displayCity,
      displayCountry: form.displayCountry,
      fontFamily: form.fontFamily,
    },
    routeStyles,
    routeDefaults: { ...routeDefaults },
  };
}

function sameEndpointMarker(
  a: RouteEndpointMarker | undefined,
  b: RouteEndpointMarker | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.iconId === b.iconId &&
    a.size === b.size &&
    a.color.toLowerCase() === b.color.toLowerCase() &&
    Boolean(a.outlineEnabled) === Boolean(b.outlineEnabled)
  );
}

function sameRouteStyle(route: Route, baseline: RouteStyleSnapshot): boolean {
  return (
    route.color.toLowerCase() === baseline.color.toLowerCase() &&
    route.strokeWidth === baseline.strokeWidth &&
    Boolean(route.outlineEnabled) === Boolean(baseline.outlineEnabled) &&
    (route.outlineColor ?? "").toLowerCase() ===
      (baseline.outlineColor ?? "").toLowerCase() &&
    (route.outlineWidth ?? 0) === (baseline.outlineWidth ?? 0) &&
    Boolean(route.outline2Enabled) === Boolean(baseline.outline2Enabled) &&
    (route.outline2Color ?? "").toLowerCase() ===
      (baseline.outline2Color ?? "").toLowerCase() &&
    (route.outline2Width ?? 0) === (baseline.outline2Width ?? 0) &&
    route.opacity === baseline.opacity &&
    route.lineStyle === baseline.lineStyle &&
    Boolean(route.showEndpoints) === Boolean(baseline.showEndpoints) &&
    Boolean(route.showMileMarkers) === Boolean(baseline.showMileMarkers) &&
    (route.mileMarkerInterval ?? DEFAULT_ROUTE_MILE_MARKER_INTERVAL) ===
      (baseline.mileMarkerInterval ?? DEFAULT_ROUTE_MILE_MARKER_INTERVAL) &&
    route.mileMarkerSize === baseline.mileMarkerSize &&
    (route.showMileMarkerNumbers ?? true) ===
      (baseline.showMileMarkerNumbers ?? true) &&
    Boolean(route.separateOverlaps) === Boolean(baseline.separateOverlaps) &&
    (route.overlapSpacing ?? 0) === (baseline.overlapSpacing ?? 0) &&
    sameEndpointMarker(route.startMarker, baseline.startMarker) &&
    sameEndpointMarker(route.finishMarker, baseline.finishMarker)
  );
}

export function isThemeDesignModified({
  form,
  customColors,
  selectedTheme,
  activeGeneratedThemeId,
  routes,
  baseline,
}: {
  form: PosterForm;
  customColors: Record<string, string>;
  selectedTheme: ResolvedTheme;
  activeGeneratedThemeId: string | null;
  routes: Route[];
  baseline: ThemeDesignBaseline;
}): boolean {
  if (activeGeneratedThemeId !== null) {
    return true;
  }

  if (hasColorAdjustments(getColorAdjustmentsFromForm(form))) {
    return true;
  }

  for (const key of DISPLAY_PALETTE_KEYS) {
    const override = normalizeHexColor(customColors[key]);
    if (!override) continue;
    const baseColor = normalizeHexColor(getThemeColorByPath(selectedTheme, key));
    if (override !== baseColor) {
      return true;
    }
  }

  const l = baseline.layers;
  if (
    form.includeLandcover !== l.includeLandcover ||
    form.includeBuildings !== l.includeBuildings ||
    form.includeWater !== l.includeWater ||
    form.includeWaterways !== l.includeWaterways ||
    form.includeParks !== l.includeParks ||
    form.includeAeroway !== l.includeAeroway ||
    form.includePlaceNames !== l.includePlaceNames ||
    form.placeNameDetail !== l.placeNameDetail ||
    form.placeNamesPolitical !== l.placeNamesPolitical ||
    form.placeNamesPeaks !== l.placeNamesPeaks ||
    form.placeNamesParks !== l.placeNamesParks ||
    form.placeNamesWater !== l.placeNamesWater ||
    form.includePoliticalBoundaries !== l.includePoliticalBoundaries ||
    form.politicalBoundaryDetail !== l.politicalBoundaryDetail ||
    form.politicalBoundariesCounty !== l.politicalBoundariesCounty ||
    form.includeRail !== l.includeRail ||
    form.includeRoads !== l.includeRoads ||
    form.includeRoadPath !== l.includeRoadPath ||
    form.roadPathStyle !== l.roadPathStyle ||
    form.roadPathThickness !== l.roadPathThickness ||
    form.includeRoadMinorLow !== l.includeRoadMinorLow ||
    form.includeRoadOutline !== l.includeRoadOutline ||
    !areArtisticRenderingConfigsEqual(form.artisticRendering, l.artisticRendering) ||
    form.includeTerrain3d !== l.includeTerrain3d ||
    form.googleTerrain3dMode !== l.googleTerrain3dMode ||
    form.includeHillshade !== l.includeHillshade ||
    form.terrainExaggeration !== l.terrainExaggeration ||
    form.hillshadeExaggeration !== l.hillshadeExaggeration ||
    form.hillshadeDirection !== l.hillshadeDirection ||
    form.hillshadeMethod !== l.hillshadeMethod ||
    form.hillshadeShadowColor !== l.hillshadeShadowColor ||
    form.hillshadeHighlightColor !== l.hillshadeHighlightColor ||
    form.includeContours !== l.includeContours ||
    form.contourDensity !== l.contourDensity ||
    form.contourOpacity !== l.contourOpacity ||
    form.contourColor !== l.contourColor ||
    form.terrainStyle !== l.terrainStyle ||
    form.includeSatelliteLand !== l.includeSatelliteLand ||
    form.satelliteImagerySource !== l.satelliteImagerySource ||
    form.satelliteSeamlessColor !== l.satelliteSeamlessColor ||
    form.satelliteColorMode !== l.satelliteColorMode ||
    form.satelliteOpacity !== l.satelliteOpacity ||
    form.satelliteSimplification !== l.satelliteSimplification ||
    form.satelliteColorBands !== l.satelliteColorBands ||
    form.satelliteSaturation !== l.satelliteSaturation ||
    form.includePapercut !== l.includePapercut ||
    form.papercutPalette !== l.papercutPalette ||
    form.papercutSteps !== l.papercutSteps ||
    form.papercutSmoothing !== l.papercutSmoothing ||
    form.papercutShadowDepth !== l.papercutShadowDepth ||
    form.papercutPaperGrain !== l.papercutPaperGrain ||
    form.papercutLowColor !== l.papercutLowColor ||
    form.papercutHighColor !== l.papercutHighColor ||
    form.includePapercutBathy !== l.includePapercutBathy ||
    form.papercutBathyAutoFit !== l.papercutBathyAutoFit ||
    form.papercutBathyPalette !== l.papercutBathyPalette ||
    form.papercutBathySteps !== l.papercutBathySteps ||
    form.papercutBathySmoothing !== l.papercutBathySmoothing ||
    form.papercutBathyShadowDepth !== l.papercutBathyShadowDepth ||
    form.papercutBathyPaperGrain !== l.papercutBathyPaperGrain ||
    form.papercutBathyMinDepth !== l.papercutBathyMinDepth ||
    form.papercutBathyShallowColor !== l.papercutBathyShallowColor ||
    form.papercutBathyDeepColor !== l.papercutBathyDeepColor ||
    form.includeWatercolor !== l.includeWatercolor ||
    form.includeWatercolorBathy !== l.includeWatercolorBathy ||
    form.watercolorBrushStyle !== l.watercolorBrushStyle ||
    form.watercolorEdgeBleed !== l.watercolorEdgeBleed ||
    form.watercolorPigmentPooling !== l.watercolorPigmentPooling ||
    form.watercolorPaperGrain !== l.watercolorPaperGrain
  ) {
    return true;
  }

  const t = baseline.typography;
  if (
    form.posterTextMode !== t.posterTextMode ||
    form.showPosterText !== t.showPosterText ||
    form.showPosterCity !== t.showPosterCity ||
    form.showPosterCountry !== t.showPosterCountry ||
    form.showPosterCoords !== t.showPosterCoords ||
    form.posterTextPositionEnabled !== t.posterTextPositionEnabled ||
    form.posterTextPositionY !== t.posterTextPositionY ||
    form.posterTextScale !== t.posterTextScale ||
    form.posterTextStrokeEnabled !== t.posterTextStrokeEnabled ||
    form.posterTextStrokeWidth !== t.posterTextStrokeWidth ||
    form.posterTextStrokeColor !== t.posterTextStrokeColor ||
    form.showMarkers !== t.showMarkers ||
    !areOverlayGradientsEqual(form.overlayGradients, t.overlayGradients) ||
    !areElevationProfilesEqual(form.elevationProfile, t.elevationProfile) ||
    form.displayCity !== t.displayCity ||
    form.displayCountry !== t.displayCountry ||
    form.fontFamily !== t.fontFamily
  ) {
    return true;
  }

  for (const route of routes) {
    const routeBase = baseline.routeStyles[route.id];
    if (routeBase && !sameRouteStyle(route, routeBase)) {
      return true;
    }
  }

  return false;
}
