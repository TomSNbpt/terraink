import type { PosterForm } from "@/features/poster/application/posterReducer";
import seededPresetsManifest from "@/data/config.json";
import {
  DEFAULT_PRESET_ID,
  DEFAULT_PRESET_NAME,
  type PresetSnapshot,
  type UserPreset,
} from "../domain/types";
import type { LayoutGuide } from "@/features/layout/domain/types";
import type { Coordinate } from "@/shared/geo/types";
import type { Route } from "@/features/routes/domain/types";
import {
  doesRouteMatchBundledGpx,
  getBundledGpxSegments,
  normalizeGpxFilename,
  registerRuntimeGpxFile,
  serializeRouteToGpxXml,
} from "@/features/routes/infrastructure/gpxLibrary";
import {
  loadPresetsFromDb,
  loadRouteTracksFromDb,
  savePresetsToDb,
} from "./presetDb";
import {
  normalizeContourDensity,
  normalizeHillshadeMethod,
  normalizeTerrainExaggeration,
} from "@/features/map/infrastructure/terrainDem";
import { normalizeOverlayGradients } from "@/features/poster/domain/overlayGradient";
import { normalizeElevationProfile } from "@/features/poster/domain/elevationProfile";
import {
  clampPosterTextPositionY,
  clampPosterTextScale,
  clampPosterTextStrokeWidth,
} from "@/features/poster/domain/textLayout";
import {
  normalizePosterTextMode,
  sanitizePosterTextBoxes,
} from "@/features/poster/domain/textBoxes";
import {
  normalizeGoogleTerrain3dMode,
  normalizeSatelliteColorBands,
  normalizeSatelliteColorMode,
  normalizeSatelliteImagerySource,
  normalizeSatelliteOpacity,
  normalizeSatelliteSaturation,
  normalizeSatelliteSimplification,
} from "@/features/map/infrastructure/satelliteImagery";
import {
  normalizePapercutBathyMinDepth,
  normalizePapercutBathyPalette,
  normalizePapercutPalette,
  normalizePapercutPaperGrain,
  normalizePapercutShadowDepth,
  normalizePapercutSmoothing,
  normalizePapercutSteps,
} from "@/features/map/infrastructure/papercutTerrain";
import {
  inferTerrainStyleFromFlags,
  normalizeWatercolorBrushStyle,
  normalizeWatercolorEdgeBleed,
  normalizeWatercolorPaperGrain,
  normalizeWatercolorPigmentPooling,
} from "@/features/map/infrastructure/watercolorTerrain";
import {
  normalizePlaceNameDetail,
  normalizePoliticalBoundaryDetail,
  normalizeRoadPathStyle,
  normalizeRoadPathThickness,
} from "@/features/map/infrastructure/maplibreStyle";
import { normalizeArtisticRenderingConfig } from "@/features/map/domain/artisticRendering";
import { MAP_MAX_PITCH } from "@/features/map/infrastructure/constants";

const STORAGE_KEY = "tommap:presets";
const DISMISSED_SEEDED_STORAGE_KEY = "tommap:dismissed-seeded-presets";

function isBrowserStorageAvailable(): boolean {
  return (
    typeof window !== "undefined" && typeof window.localStorage !== "undefined"
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function cloneSnapshot(snapshot: PresetSnapshot): PresetSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as PresetSnapshot;
}

function resolveTrackFromDb(
  dbTracks: Map<string, Coordinate[][]> | undefined,
  routeId: string | undefined,
  rawGpxFile: string | undefined,
  label: string | undefined,
): Coordinate[][] | null {
  if (!dbTracks || dbTracks.size === 0) return null;
  if (routeId) {
    const byId = dbTracks.get(`id:${routeId}`);
    if (byId && byId.length > 0) return byId;
  }
  if (rawGpxFile) {
    const byRaw = dbTracks.get(`file:${rawGpxFile.trim().toLowerCase()}`);
    if (byRaw && byRaw.length > 0) return byRaw;
    const normalized = normalizeGpxFilename(rawGpxFile, label).toLowerCase();
    const byNorm = dbTracks.get(`file:${normalized}`);
    if (byNorm && byNorm.length > 0) return byNorm;
  }
  return null;
}

function normalizeSnapshot(
  raw: unknown,
  fallbackForm: PosterForm,
  fallbackSnapshot: PresetSnapshot,
  dbTracks?: Map<string, Coordinate[][]>,
): PresetSnapshot | null {
  if (!isObject(raw) || !isObject(raw.form)) {
    return null;
  }

  const rawForm = raw.form;
  const mergedForm: PosterForm = {
    ...fallbackForm,
    ...(typeof rawForm.location === "string" ? { location: rawForm.location } : {}),
    ...(typeof rawForm.latitude === "string" ? { latitude: rawForm.latitude } : {}),
    ...(typeof rawForm.longitude === "string" ? { longitude: rawForm.longitude } : {}),
    ...(typeof rawForm.distance === "string" ? { distance: rawForm.distance } : {}),
    ...(typeof rawForm.width === "string" ? { width: rawForm.width } : {}),
    ...(typeof rawForm.height === "string" ? { height: rawForm.height } : {}),
    ...(rawForm.customSizeUnit === "in" || rawForm.customSizeUnit === "px"
      ? { customSizeUnit: rawForm.customSizeUnit }
      : {}),
    ...(typeof rawForm.theme === "string" ? { theme: rawForm.theme } : {}),
    ...(typeof rawForm.layout === "string" ? { layout: rawForm.layout } : {}),
    ...(typeof rawForm.displayCity === "string"
      ? { displayCity: rawForm.displayCity }
      : {}),
    ...(typeof rawForm.displayCountry === "string"
      ? { displayCountry: rawForm.displayCountry }
      : {}),
    ...(typeof rawForm.displayContinent === "string"
      ? { displayContinent: rawForm.displayContinent }
      : {}),
    ...(typeof rawForm.fontFamily === "string"
      ? { fontFamily: rawForm.fontFamily }
      : {}),
    ...(rawForm.posterTextMode === "classic" || rawForm.posterTextMode === "custom"
      ? { posterTextMode: normalizePosterTextMode(rawForm.posterTextMode) }
      : {}),
    ...(() => {
      const hasLegacy = typeof rawForm.showPosterText === "boolean";
      const hasCity = typeof rawForm.showPosterCity === "boolean";
      const hasCountry = typeof rawForm.showPosterCountry === "boolean";
      const hasCoords = typeof rawForm.showPosterCoords === "boolean";
      if (!hasLegacy && !hasCity && !hasCountry && !hasCoords) {
        return {};
      }
      const fallback = hasLegacy ? Boolean(rawForm.showPosterText) : true;
      const showPosterCity = hasCity ? Boolean(rawForm.showPosterCity) : fallback;
      const showPosterCountry = hasCountry
        ? Boolean(rawForm.showPosterCountry)
        : fallback;
      const showPosterCoords = hasCoords
        ? Boolean(rawForm.showPosterCoords)
        : fallback;
      return {
        showPosterCity,
        showPosterCountry,
        showPosterCoords,
        showPosterText: Boolean(
          showPosterCity || showPosterCountry || showPosterCoords,
        ),
      };
    })(),
    ...(typeof rawForm.posterTextPositionEnabled === "boolean"
      ? { posterTextPositionEnabled: rawForm.posterTextPositionEnabled }
      : {}),
    ...(typeof rawForm.posterTextPositionY === "number" &&
    Number.isFinite(rawForm.posterTextPositionY)
      ? {
          posterTextPositionY: clampPosterTextPositionY(
            rawForm.posterTextPositionY,
          ),
        }
      : {}),
    ...(typeof rawForm.posterTextScale === "number" &&
    Number.isFinite(rawForm.posterTextScale)
      ? {
          posterTextScale: clampPosterTextScale(rawForm.posterTextScale),
        }
      : {}),
    ...(typeof rawForm.posterTextStrokeEnabled === "boolean"
      ? { posterTextStrokeEnabled: rawForm.posterTextStrokeEnabled }
      : {}),
    ...(typeof rawForm.posterTextStrokeWidth === "number" &&
    Number.isFinite(rawForm.posterTextStrokeWidth)
      ? {
          posterTextStrokeWidth: clampPosterTextStrokeWidth(
            rawForm.posterTextStrokeWidth,
          ),
        }
      : {}),
    ...(typeof rawForm.posterTextStrokeColor === "string"
      ? { posterTextStrokeColor: rawForm.posterTextStrokeColor }
      : {}),
    ...(typeof rawForm.includeCredits === "boolean"
      ? { includeCredits: rawForm.includeCredits }
      : {}),
    ...(typeof rawForm.includeLandcover === "boolean"
      ? { includeLandcover: rawForm.includeLandcover }
      : {}),
    ...(typeof rawForm.includeBuildings === "boolean"
      ? { includeBuildings: rawForm.includeBuildings }
      : {}),
    ...(typeof rawForm.includeWater === "boolean"
      ? { includeWater: rawForm.includeWater }
      : {}),
    ...(typeof rawForm.includeWaterways === "boolean"
      ? { includeWaterways: rawForm.includeWaterways }
      : {}),
    ...(typeof rawForm.includeParks === "boolean"
      ? { includeParks: rawForm.includeParks }
      : {}),
    ...(typeof rawForm.includeAeroway === "boolean"
      ? { includeAeroway: rawForm.includeAeroway }
      : {}),
    ...(typeof rawForm.includePlaceNames === "boolean"
      ? { includePlaceNames: rawForm.includePlaceNames }
      : {}),
    ...(typeof rawForm.placeNameDetail === "string" ||
    typeof rawForm.placeNameDetail === "number"
      ? {
          placeNameDetail: String(
            normalizePlaceNameDetail(rawForm.placeNameDetail),
          ),
        }
      : {}),
    ...(typeof rawForm.placeNamesPolitical === "boolean"
      ? { placeNamesPolitical: rawForm.placeNamesPolitical }
      : {}),
    ...(typeof rawForm.placeNamesPeaks === "boolean"
      ? { placeNamesPeaks: rawForm.placeNamesPeaks }
      : {}),
    ...(typeof rawForm.placeNamesParks === "boolean"
      ? { placeNamesParks: rawForm.placeNamesParks }
      : {}),
    ...(typeof rawForm.placeNamesWater === "boolean"
      ? { placeNamesWater: rawForm.placeNamesWater }
      : {}),
    ...(typeof rawForm.includePoliticalBoundaries === "boolean"
      ? { includePoliticalBoundaries: rawForm.includePoliticalBoundaries }
      : {}),
    ...(typeof rawForm.politicalBoundaryDetail === "string" ||
    typeof rawForm.politicalBoundaryDetail === "number"
      ? {
          politicalBoundaryDetail: String(
            normalizePoliticalBoundaryDetail(rawForm.politicalBoundaryDetail),
          ),
        }
      : {}),
    ...(typeof rawForm.politicalBoundariesCounty === "boolean"
      ? { politicalBoundariesCounty: rawForm.politicalBoundariesCounty }
      : {}),
    ...(typeof rawForm.includeRail === "boolean"
      ? { includeRail: rawForm.includeRail }
      : {}),
    ...(typeof rawForm.includeRoads === "boolean"
      ? { includeRoads: rawForm.includeRoads }
      : {}),
    ...(typeof rawForm.includeRoadPath === "boolean"
      ? { includeRoadPath: rawForm.includeRoadPath }
      : {}),
    ...(typeof rawForm.roadPathStyle === "string"
      ? { roadPathStyle: normalizeRoadPathStyle(rawForm.roadPathStyle) }
      : {}),
    ...(typeof rawForm.roadPathThickness === "string" ||
    typeof rawForm.roadPathThickness === "number"
      ? {
          roadPathThickness: String(
            normalizeRoadPathThickness(rawForm.roadPathThickness),
          ),
        }
      : {}),
    ...(typeof rawForm.includeRoadMinorLow === "boolean"
      ? { includeRoadMinorLow: rawForm.includeRoadMinorLow }
      : {}),
    ...(typeof rawForm.includeRoadOutline === "boolean"
      ? { includeRoadOutline: rawForm.includeRoadOutline }
      : {}),
    ...(rawForm.artisticRendering && typeof rawForm.artisticRendering === "object"
      ? {
          artisticRendering: normalizeArtisticRenderingConfig(
            rawForm.artisticRendering,
          ),
        }
      : {}),
    ...(typeof rawForm.includeTerrain3d === "boolean"
      ? { includeTerrain3d: rawForm.includeTerrain3d }
      : {}),
    ...(typeof rawForm.googleTerrain3dMode === "string"
      ? {
          googleTerrain3dMode: normalizeGoogleTerrain3dMode(
            rawForm.googleTerrain3dMode,
          ),
        }
      : {}),
    ...(typeof rawForm.includeHillshade === "boolean"
      ? { includeHillshade: rawForm.includeHillshade }
      : {}),
    ...(typeof rawForm.terrainExaggeration === "string" ||
    typeof rawForm.terrainExaggeration === "number"
      ? {
          terrainExaggeration: String(
            normalizeTerrainExaggeration(rawForm.terrainExaggeration),
          ),
        }
      : {}),
    ...(typeof rawForm.hillshadeExaggeration === "string" ||
    typeof rawForm.hillshadeExaggeration === "number"
      ? { hillshadeExaggeration: String(rawForm.hillshadeExaggeration) }
      : {}),
    ...(typeof rawForm.hillshadeDirection === "string" ||
    typeof rawForm.hillshadeDirection === "number"
      ? { hillshadeDirection: String(rawForm.hillshadeDirection) }
      : {}),
    ...(typeof rawForm.hillshadeMethod === "string"
      ? { hillshadeMethod: normalizeHillshadeMethod(rawForm.hillshadeMethod) }
      : {}),
    ...(typeof rawForm.hillshadeShadowColor === "string"
      ? { hillshadeShadowColor: rawForm.hillshadeShadowColor }
      : {}),
    ...(typeof rawForm.hillshadeHighlightColor === "string"
      ? { hillshadeHighlightColor: rawForm.hillshadeHighlightColor }
      : {}),
    ...(typeof rawForm.includeContours === "boolean"
      ? { includeContours: rawForm.includeContours }
      : {}),
    ...(typeof rawForm.contourDensity === "string"
      ? { contourDensity: normalizeContourDensity(rawForm.contourDensity) }
      : {}),
    ...(typeof rawForm.contourOpacity === "string" ||
    typeof rawForm.contourOpacity === "number"
      ? { contourOpacity: String(rawForm.contourOpacity) }
      : {}),
    ...(typeof rawForm.contourColor === "string"
      ? { contourColor: rawForm.contourColor }
      : {}),
    ...(typeof rawForm.includeSatelliteLand === "boolean"
      ? { includeSatelliteLand: rawForm.includeSatelliteLand }
      : {}),
    ...(typeof rawForm.satelliteImagerySource === "string"
      ? {
          satelliteImagerySource: normalizeSatelliteImagerySource(
            rawForm.satelliteImagerySource,
          ),
        }
      : {}),
    ...(typeof rawForm.satelliteSeamlessColor === "boolean"
      ? { satelliteSeamlessColor: rawForm.satelliteSeamlessColor }
      : {}),
    ...(typeof rawForm.satelliteColorMode === "string"
      ? {
          satelliteColorMode: normalizeSatelliteColorMode(
            rawForm.satelliteColorMode,
          ),
        }
      : {}),
    ...(typeof rawForm.satelliteOpacity === "string" ||
    typeof rawForm.satelliteOpacity === "number"
      ? {
          satelliteOpacity: String(
            normalizeSatelliteOpacity(rawForm.satelliteOpacity),
          ),
        }
      : {}),
    ...(typeof rawForm.satelliteSimplification === "string" ||
    typeof rawForm.satelliteSimplification === "number"
      ? {
          satelliteSimplification: String(
            normalizeSatelliteSimplification(rawForm.satelliteSimplification),
          ),
        }
      : {}),
    ...(typeof rawForm.satelliteColorBands === "string" ||
    typeof rawForm.satelliteColorBands === "number"
      ? {
          satelliteColorBands: String(
            normalizeSatelliteColorBands(rawForm.satelliteColorBands),
          ),
        }
      : {}),
    ...(typeof rawForm.satelliteSaturation === "string" ||
    typeof rawForm.satelliteSaturation === "number"
      ? {
          satelliteSaturation: String(
            normalizeSatelliteSaturation(rawForm.satelliteSaturation),
          ),
        }
      : {}),
    ...(typeof rawForm.includePapercut === "boolean"
      ? { includePapercut: rawForm.includePapercut }
      : {}),
    ...(typeof rawForm.papercutPalette === "string"
      ? {
          papercutPalette: normalizePapercutPalette(rawForm.papercutPalette),
        }
      : {}),
    ...(typeof rawForm.papercutSteps === "string" ||
    typeof rawForm.papercutSteps === "number"
      ? {
          papercutSteps: String(normalizePapercutSteps(rawForm.papercutSteps)),
        }
      : {}),
    ...(typeof rawForm.papercutSmoothing === "string" ||
    typeof rawForm.papercutSmoothing === "number"
      ? {
          papercutSmoothing: String(
            normalizePapercutSmoothing(rawForm.papercutSmoothing),
          ),
        }
      : {}),
    ...(typeof rawForm.papercutShadowDepth === "string" ||
    typeof rawForm.papercutShadowDepth === "number"
      ? {
          papercutShadowDepth: String(
            normalizePapercutShadowDepth(rawForm.papercutShadowDepth),
          ),
        }
      : {}),
    ...(typeof rawForm.papercutPaperGrain === "string" ||
    typeof rawForm.papercutPaperGrain === "number"
      ? {
          papercutPaperGrain: String(
            normalizePapercutPaperGrain(rawForm.papercutPaperGrain),
          ),
        }
      : {}),
    ...(typeof rawForm.papercutLowColor === "string"
      ? { papercutLowColor: rawForm.papercutLowColor }
      : {}),
    ...(typeof rawForm.papercutHighColor === "string"
      ? { papercutHighColor: rawForm.papercutHighColor }
      : {}),
    ...(typeof rawForm.includePapercutBathy === "boolean"
      ? { includePapercutBathy: rawForm.includePapercutBathy }
      : {}),
    ...(typeof rawForm.papercutBathyAutoFit === "boolean"
      ? { papercutBathyAutoFit: rawForm.papercutBathyAutoFit }
      : {}),
    ...(typeof rawForm.papercutBathyPalette === "string"
      ? {
          papercutBathyPalette: normalizePapercutBathyPalette(
            rawForm.papercutBathyPalette,
          ),
        }
      : {}),
    ...(typeof rawForm.papercutBathySteps === "string" ||
    typeof rawForm.papercutBathySteps === "number"
      ? {
          papercutBathySteps: String(
            normalizePapercutSteps(rawForm.papercutBathySteps),
          ),
        }
      : {}),
    ...(typeof rawForm.papercutBathySmoothing === "string" ||
    typeof rawForm.papercutBathySmoothing === "number"
      ? {
          papercutBathySmoothing: String(
            normalizePapercutSmoothing(rawForm.papercutBathySmoothing),
          ),
        }
      : {}),
    ...(typeof rawForm.papercutBathyShadowDepth === "string" ||
    typeof rawForm.papercutBathyShadowDepth === "number"
      ? {
          papercutBathyShadowDepth: String(
            normalizePapercutShadowDepth(rawForm.papercutBathyShadowDepth),
          ),
        }
      : {}),
    ...(typeof rawForm.papercutBathyPaperGrain === "string" ||
    typeof rawForm.papercutBathyPaperGrain === "number"
      ? {
          papercutBathyPaperGrain: String(
            normalizePapercutPaperGrain(rawForm.papercutBathyPaperGrain),
          ),
        }
      : {}),
    ...(typeof rawForm.papercutBathyMinDepth === "string" ||
    typeof rawForm.papercutBathyMinDepth === "number"
      ? {
          papercutBathyMinDepth: String(
            normalizePapercutBathyMinDepth(rawForm.papercutBathyMinDepth),
          ),
        }
      : {}),
    ...(typeof rawForm.papercutBathyShallowColor === "string"
      ? { papercutBathyShallowColor: rawForm.papercutBathyShallowColor }
      : {}),
    ...(typeof rawForm.papercutBathyDeepColor === "string"
      ? { papercutBathyDeepColor: rawForm.papercutBathyDeepColor }
      : {}),
    ...(typeof rawForm.includeWatercolor === "boolean"
      ? { includeWatercolor: rawForm.includeWatercolor }
      : {}),
    ...(typeof rawForm.includeWatercolorBathy === "boolean"
      ? { includeWatercolorBathy: rawForm.includeWatercolorBathy }
      : {}),
    ...(typeof rawForm.watercolorBrushStyle === "string"
      ? {
          watercolorBrushStyle: normalizeWatercolorBrushStyle(
            rawForm.watercolorBrushStyle,
          ),
        }
      : {}),
    ...(typeof rawForm.watercolorEdgeBleed === "string" ||
    typeof rawForm.watercolorEdgeBleed === "number"
      ? {
          watercolorEdgeBleed: String(
            normalizeWatercolorEdgeBleed(rawForm.watercolorEdgeBleed),
          ),
        }
      : {}),
    ...(typeof rawForm.watercolorPigmentPooling === "string" ||
    typeof rawForm.watercolorPigmentPooling === "number"
      ? {
          watercolorPigmentPooling: String(
            normalizeWatercolorPigmentPooling(rawForm.watercolorPigmentPooling),
          ),
        }
      : {}),
    ...(typeof rawForm.watercolorPaperGrain === "string" ||
    typeof rawForm.watercolorPaperGrain === "number"
      ? {
          watercolorPaperGrain: String(
            normalizeWatercolorPaperGrain(rawForm.watercolorPaperGrain),
          ),
        }
      : {}),
    terrainStyle: inferTerrainStyleFromFlags({
      terrainStyle: rawForm.terrainStyle,
      includeSatelliteLand:
        typeof rawForm.includeSatelliteLand === "boolean"
          ? rawForm.includeSatelliteLand
          : undefined,
      includePapercut:
        typeof rawForm.includePapercut === "boolean"
          ? rawForm.includePapercut
          : undefined,
      includePapercutBathy:
        typeof rawForm.includePapercutBathy === "boolean"
          ? rawForm.includePapercutBathy
          : undefined,
      includeWatercolor:
        typeof rawForm.includeWatercolor === "boolean"
          ? rawForm.includeWatercolor
          : undefined,
      includeWatercolorBathy:
        typeof rawForm.includeWatercolorBathy === "boolean"
          ? rawForm.includeWatercolorBathy
          : undefined,
    }),
    ...(typeof rawForm.showMarkers === "boolean"
      ? { showMarkers: rawForm.showMarkers }
      : {}),
    ...(rawForm.overlayGradients && typeof rawForm.overlayGradients === "object"
      ? { overlayGradients: normalizeOverlayGradients(rawForm.overlayGradients) }
      : {}),
    ...(rawForm.elevationProfile && typeof rawForm.elevationProfile === "object"
      ? { elevationProfile: normalizeElevationProfile(rawForm.elevationProfile) }
      : {}),
    ...(typeof rawForm.showCustomMarkers === "boolean"
      ? { showCustomMarkers: rawForm.showCustomMarkers }
      : {}),
    ...(typeof rawForm.showRoutes === "boolean"
      ? { showRoutes: rawForm.showRoutes }
      : {}),
    ...(typeof rawForm.colorBrightness === "string" ||
    typeof rawForm.colorBrightness === "number"
      ? { colorBrightness: String(rawForm.colorBrightness) }
      : {}),
    ...(typeof rawForm.colorContrast === "string" ||
    typeof rawForm.colorContrast === "number"
      ? { colorContrast: String(rawForm.colorContrast) }
      : {}),
    ...(typeof rawForm.colorSaturation === "string" ||
    typeof rawForm.colorSaturation === "number"
      ? { colorSaturation: String(rawForm.colorSaturation) }
      : {}),
    ...(typeof rawForm.colorHue === "string" ||
    typeof rawForm.colorHue === "number"
      ? { colorHue: String(rawForm.colorHue) }
      : {}),
    ...(typeof rawForm.colorWarmth === "string" ||
    typeof rawForm.colorWarmth === "number"
      ? { colorWarmth: String(rawForm.colorWarmth) }
      : {}),
    ...(typeof rawForm.colorInvert === "boolean"
      ? { colorInvert: rawForm.colorInvert }
      : {}),
    ...(typeof rawForm.colorGrayscale === "boolean"
      ? { colorGrayscale: rawForm.colorGrayscale }
      : {}),
    ...(typeof rawForm.colorKeepAcrossThemes === "boolean"
      ? { colorKeepAcrossThemes: rawForm.colorKeepAcrossThemes }
      : {}),
  };

  const customColors: Record<string, string> = {};
  if (isObject(raw.customColors)) {
    for (const [k, v] of Object.entries(raw.customColors)) {
      if (typeof v === "string") {
        customColors[k] = v;
      }
    }
  }

  const rawOverrides = isObject(raw.displayNameOverrides)
    ? raw.displayNameOverrides
    : {};
  const displayNameOverrides = {
    city:
      typeof rawOverrides.city === "boolean"
        ? rawOverrides.city
        : fallbackSnapshot.displayNameOverrides.city,
    country:
      typeof rawOverrides.country === "boolean"
        ? rawOverrides.country
        : fallbackSnapshot.displayNameOverrides.country,
  };

  const markers = Array.isArray(raw.markers)
    ? cloneSnapshot({ ...fallbackSnapshot, markers: raw.markers }).markers
    : [];

  const markerDefaults = isObject(raw.markerDefaults)
    ? {
        ...fallbackSnapshot.markerDefaults,
        ...(typeof raw.markerDefaults.size === "number"
          ? { size: raw.markerDefaults.size }
          : {}),
        ...(typeof raw.markerDefaults.color === "string"
          ? { color: raw.markerDefaults.color }
          : {}),
      }
    : { ...fallbackSnapshot.markerDefaults };

  const routes: Route[] = Array.isArray(raw.routes)
    ? raw.routes
        .map((item): Route | null => {
          if (!isObject(item)) return null;
          const cloned = JSON.parse(JSON.stringify(item)) as Partial<Route> & {
            gpxFile?: unknown;
          };
          const rawGpxFile =
            typeof cloned.gpxFile === "string" && cloned.gpxFile.trim().length > 0
              ? cloned.gpxFile.trim()
              : typeof cloned.sourceFilename === "string" &&
                  cloned.sourceFilename.trim().length > 0
                ? cloned.sourceFilename.trim()
                : undefined;

          const hasInlineSegments =
            Array.isArray(cloned.segments) &&
            cloned.segments.some((seg) => Array.isArray(seg) && seg.length >= 2);

          const resolvedSegments = hasInlineSegments
            ? cloned.segments!
            : (rawGpxFile ? getBundledGpxSegments(rawGpxFile) : null) ??
              resolveTrackFromDb(
                dbTracks,
                typeof cloned.id === "string" ? cloned.id : undefined,
                rawGpxFile,
                typeof cloned.label === "string" ? cloned.label : undefined,
              );

          if (!resolvedSegments || resolvedSegments.length === 0) {
            return null;
          }

          return {
            ...(cloned as Route),
            ...(rawGpxFile
              ? {
                  sourceFilename: cloned.sourceFilename ?? rawGpxFile,
                  gpxFile: rawGpxFile,
                }
              : {}),
            segments: resolvedSegments,
          };
        })
        .filter((route): route is Route => route !== null)
    : [];

  const routeDefaults = isObject(raw.routeDefaults)
    ? {
        ...fallbackSnapshot.routeDefaults,
        ...(typeof raw.routeDefaults.color === "string"
          ? { color: raw.routeDefaults.color }
          : {}),
        ...(typeof raw.routeDefaults.strokeWidth === "number"
          ? { strokeWidth: raw.routeDefaults.strokeWidth }
          : {}),
        ...(typeof raw.routeDefaults.outlineEnabled === "boolean"
          ? { outlineEnabled: raw.routeDefaults.outlineEnabled }
          : {}),
        ...(typeof raw.routeDefaults.outlineColor === "string"
          ? { outlineColor: raw.routeDefaults.outlineColor }
          : {}),
        ...(typeof raw.routeDefaults.outlineWidth === "number"
          ? { outlineWidth: raw.routeDefaults.outlineWidth }
          : {}),
        ...(typeof raw.routeDefaults.outline2Enabled === "boolean"
          ? { outline2Enabled: raw.routeDefaults.outline2Enabled }
          : {}),
        ...(typeof raw.routeDefaults.outline2Color === "string"
          ? { outline2Color: raw.routeDefaults.outline2Color }
          : {}),
        ...(typeof raw.routeDefaults.outline2Width === "number"
          ? { outline2Width: raw.routeDefaults.outline2Width }
          : {}),
        ...(typeof raw.routeDefaults.opacity === "number"
          ? { opacity: raw.routeDefaults.opacity }
          : {}),
        ...(typeof raw.routeDefaults.lineStyle === "string"
          ? { lineStyle: raw.routeDefaults.lineStyle as PresetSnapshot["routeDefaults"]["lineStyle"] }
          : {}),
        ...(typeof raw.routeDefaults.startIconId === "string"
          ? { startIconId: raw.routeDefaults.startIconId }
          : {}),
        ...(typeof raw.routeDefaults.finishIconId === "string"
          ? { finishIconId: raw.routeDefaults.finishIconId }
          : {}),
      }
    : { ...fallbackSnapshot.routeDefaults };

  const guides: LayoutGuide[] = Array.isArray(raw.guides)
    ? raw.guides
        .filter(
          (item): item is LayoutGuide =>
            isObject(item) &&
            typeof item.id === "string" &&
            item.id.trim().length > 0 &&
            (item.axis === "x" || item.axis === "y") &&
            typeof item.offsetCm === "number" &&
            Number.isFinite(item.offsetCm) &&
            item.offsetCm >= 0,
        )
        .map((item) => ({
          id: item.id,
          axis: item.axis,
          offsetCm: item.offsetCm,
        }))
    : [];

  const showGuides =
    typeof raw.showGuides === "boolean" ? raw.showGuides : true;

  const bearing =
    typeof raw.bearing === "number" && Number.isFinite(raw.bearing)
      ? raw.bearing
      : 0;

  const pitch =
    typeof raw.pitch === "number" && Number.isFinite(raw.pitch)
      ? Math.max(0, Math.min(MAP_MAX_PITCH, raw.pitch))
      : 0;

  const savedThemeFallback =
    isObject(raw.savedThemeFallback) &&
    typeof raw.savedThemeFallback.id === "string" &&
    typeof raw.savedThemeFallback.name === "string" &&
    isObject(raw.savedThemeFallback.colors)
      ? (JSON.parse(JSON.stringify(raw.savedThemeFallback)) as PresetSnapshot["savedThemeFallback"])
      : undefined;

  const textBoxes = sanitizePosterTextBoxes(raw.textBoxes);

  return {
    form: mergedForm,
    customColors,
    displayNameOverrides,
    markers,
    markerDefaults,
    routes,
    routeDefaults,
    textBoxes,
    guides,
    showGuides,
    bearing,
    pitch,
    ...(savedThemeFallback ? { savedThemeFallback } : {}),
  };
}

function normalizePreset(
  raw: unknown,
  fallbackSnapshot: PresetSnapshot,
  dbTracks?: Map<string, Coordinate[][]>,
): UserPreset | null {
  if (!isObject(raw)) return null;
  if (typeof raw.id !== "string" || typeof raw.name !== "string") return null;
  const trimmedName = raw.name.trim();
  if (!trimmedName) return null;

  const snapshot = normalizeSnapshot(
    raw.snapshot,
    fallbackSnapshot.form,
    fallbackSnapshot,
    dbTracks,
  );
  if (!snapshot) return null;

  const now = new Date().toISOString();
  const isDefault =
    raw.id === DEFAULT_PRESET_ID ||
    trimmedName.toUpperCase() === DEFAULT_PRESET_NAME;

  return {
    id: isDefault ? DEFAULT_PRESET_ID : raw.id,
    name: isDefault ? DEFAULT_PRESET_NAME : trimmedName,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : now,
    snapshot,
  };
}

export function buildDefaultPreset(snapshot: PresetSnapshot): UserPreset {
  const now = new Date().toISOString();
  return {
    id: DEFAULT_PRESET_ID,
    name: DEFAULT_PRESET_NAME,
    createdAt: now,
    updatedAt: now,
    snapshot: cloneSnapshot(snapshot),
  };
}

export function ensureDefaultPresetFirst(
  presets: UserPreset[],
  fallbackSnapshot: PresetSnapshot,
): UserPreset[] {
  let defaultEntry: UserPreset | null = null;
  const others: UserPreset[] = [];
  const seenIds = new Set<string>();

  for (const preset of presets) {
    const isDefault =
      preset.id === DEFAULT_PRESET_ID ||
      preset.name.trim().toUpperCase() === DEFAULT_PRESET_NAME;
    if (isDefault) {
      if (!defaultEntry) {
        defaultEntry = {
          ...preset,
          id: DEFAULT_PRESET_ID,
          name: DEFAULT_PRESET_NAME,
        };
      }
      continue;
    }
    if (!seenIds.has(preset.id)) {
      seenIds.add(preset.id);
      others.push(preset);
    }
  }

  return [defaultEntry ?? buildDefaultPreset(fallbackSnapshot), ...others];
}

export function buildSeededPresets(
  fallbackSnapshot: PresetSnapshot,
  dbTracks?: Map<string, Coordinate[][]>,
): UserPreset[] {
  const rawList = Array.isArray((seededPresetsManifest as { presets?: unknown }).presets)
    ? (seededPresetsManifest as { presets: unknown[] }).presets
    : Array.isArray(seededPresetsManifest)
      ? (seededPresetsManifest as unknown[])
      : [];

  const normalized = rawList
    .map((item) => normalizePreset(item, fallbackSnapshot, dbTracks))
    .filter((item): item is UserPreset => item !== null);

  if (normalized.length === 0) {
    return [buildDefaultPreset(fallbackSnapshot)];
  }

  return ensureDefaultPresetFirst(normalized, fallbackSnapshot);
}

function loadDismissedSeededIds(): Set<string> {
  if (!isBrowserStorageAvailable()) return new Set();
  try {
    const raw = window.localStorage.getItem(DISMISSED_SEEDED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(
      parsed.filter((item): item is string => typeof item === "string" && item.length > 0),
    );
  } catch {
    return new Set();
  }
}

function saveDismissedSeededIds(ids: Set<string>): void {
  if (!isBrowserStorageAvailable()) return;
  try {
    if (ids.size === 0) {
      window.localStorage.removeItem(DISMISSED_SEEDED_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        DISMISSED_SEEDED_STORAGE_KEY,
        JSON.stringify(Array.from(ids)),
      );
    }
  } catch {
    // Ignore quota / serialization errors.
  }
}

function getSeededNonDefaultIds(): Set<string> {
  const rawList = Array.isArray((seededPresetsManifest as { presets?: unknown }).presets)
    ? (seededPresetsManifest as { presets: unknown[] }).presets
    : Array.isArray(seededPresetsManifest)
      ? (seededPresetsManifest as unknown[])
      : [];

  const ids = new Set<string>();
  for (const item of rawList) {
    if (!isObject(item) || typeof item.id !== "string") continue;
    const trimmedName = typeof item.name === "string" ? item.name.trim() : "";
    const isDefault =
      item.id === DEFAULT_PRESET_ID ||
      trimmedName.toUpperCase() === DEFAULT_PRESET_NAME;
    if (!isDefault) {
      ids.add(item.id);
    }
  }
  return ids;
}

function syncDismissedSeededIds(presets: UserPreset[]): void {
  const seededIds = getSeededNonDefaultIds();
  if (seededIds.size === 0) return;

  const presentIds = new Set(presets.map((preset) => preset.id));
  const dismissed = loadDismissedSeededIds();

  for (const seededId of seededIds) {
    if (presentIds.has(seededId)) {
      dismissed.delete(seededId);
    } else {
      dismissed.add(seededId);
    }
  }

  saveDismissedSeededIds(dismissed);
}

function isNewerTimestamp(candidateIso: string, existingIso: string): boolean {
  const candidateMs = Date.parse(candidateIso);
  const existingMs = Date.parse(existingIso);
  return (
    Number.isFinite(candidateMs) &&
    Number.isFinite(existingMs) &&
    candidateMs > existingMs
  );
}

function mergeSeededPresets(
  cachedPresets: UserPreset[],
  seededPresets: UserPreset[],
  dismissedSeededIds: Set<string>,
): { presets: UserPreset[]; changed: boolean } {
  const next = cachedPresets.slice();
  const indexById = new Map<string, number>();
  next.forEach((preset, index) => {
    indexById.set(preset.id, index);
  });

  let changed = false;

  for (const seeded of seededPresets) {
    const existingIndex = indexById.get(seeded.id);
    if (existingIndex === undefined) {
      if (seeded.id !== DEFAULT_PRESET_ID && dismissedSeededIds.has(seeded.id)) {
        continue;
      }
      indexById.set(seeded.id, next.length);
      next.push(seeded);
      changed = true;
      continue;
    }

    const existing = next[existingIndex];
    if (isNewerTimestamp(seeded.updatedAt, existing.updatedAt)) {
      next[existingIndex] = seeded;
      changed = true;
    } else if (
      existing.updatedAt === seeded.updatedAt &&
      existing.snapshot.routes.length === 0 &&
      seeded.snapshot.routes.length > 0
    ) {
      // Recover routes that were previously dropped due to GPX filename mismatch.
      next[existingIndex] = {
        ...existing,
        snapshot: {
          ...existing.snapshot,
          routes: cloneSnapshot(seeded.snapshot).routes,
        },
      };
      changed = true;
    }
  }

  return { presets: next, changed };
}

export function loadPresets(fallbackSnapshot: PresetSnapshot): UserPreset[] {
  const fallbackList = buildSeededPresets(fallbackSnapshot);
  if (!isBrowserStorageAvailable()) {
    return fallbackList;
  }

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      savePresets(fallbackList);
      return fallbackList;
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      savePresets(fallbackList);
      return fallbackList;
    }

    const normalized = parsed
      .map((item) => normalizePreset(item, fallbackSnapshot))
      .filter((item): item is UserPreset => item !== null);

    if (normalized.length === 0) {
      savePresets(fallbackList);
      return fallbackList;
    }

    const dismissedSeededIds = loadDismissedSeededIds();
    const { presets: merged, changed } = mergeSeededPresets(
      normalized,
      fallbackList,
      dismissedSeededIds,
    );
    const ordered = ensureDefaultPresetFirst(merged, fallbackSnapshot);
    if (changed || ordered.length !== normalized.length) {
      savePresets(ordered);
    }
    return ordered;
  } catch {
    return fallbackList;
  }
}

function collectMissingGpxFilenames(rawPresets: unknown[]): string[] {
  const missing = new Set<string>();
  for (const preset of rawPresets) {
    if (!isObject(preset) || !isObject(preset.snapshot)) continue;
    const routes = preset.snapshot.routes;
    if (!Array.isArray(routes)) continue;
    for (const item of routes) {
      if (!isObject(item)) continue;
      const hasInline =
        Array.isArray(item.segments) &&
        item.segments.some((seg) => Array.isArray(seg) && seg.length >= 2);
      if (hasInline) continue;
      const candidate =
        typeof item.gpxFile === "string" && item.gpxFile.trim()
          ? item.gpxFile.trim()
          : typeof item.sourceFilename === "string" && item.sourceFilename.trim()
            ? item.sourceFilename.trim()
            : "";
      if (candidate && !getBundledGpxSegments(candidate)) {
        missing.add(candidate);
      }
    }
  }
  return Array.from(missing);
}

async function hydrateMissingGpxFromServer(filenames: string[]): Promise<boolean> {
  if (typeof fetch === "undefined" || filenames.length === 0) return false;
  let loadedAny = false;
  await Promise.all(
    filenames.map(async (filename) => {
      try {
        const res = await fetch(
          `/api/db/gpx/${encodeURIComponent(filename)}`,
        );
        if (!res.ok) return;
        const xml = await res.text();
        if (xml.trim().length > 0) {
          registerRuntimeGpxFile(filename, xml);
          loadedAny = true;
        }
      } catch {
        // Ignore offline/unavailable workspace server.
      }
    }),
  );
  return loadedAny;
}

export async function loadPresetsAsync(
  fallbackSnapshot: PresetSnapshot,
): Promise<UserPreset[] | null> {
  if (typeof window === "undefined") return null;

  try {
    const [dbPresetsRaw, dbTracks] = await Promise.all([
      loadPresetsFromDb().catch(() => null),
      loadRouteTracksFromDb().catch(() => new Map<string, Coordinate[][]>()),
    ]);

    const rawSeeded = Array.isArray(
      (seededPresetsManifest as { presets?: unknown }).presets,
    )
      ? (seededPresetsManifest as { presets: unknown[] }).presets
      : [];

    const missingFilenames = collectMissingGpxFilenames([
      ...rawSeeded,
      ...(dbPresetsRaw ?? []),
    ]);
    if (missingFilenames.length > 0) {
      await hydrateMissingGpxFromServer(missingFilenames);
    }

    const seededPresets = buildSeededPresets(fallbackSnapshot, dbTracks);
    const dismissedSeededIds = loadDismissedSeededIds();

    let sourceRaw: unknown[] | null = dbPresetsRaw;
    if (!sourceRaw && isBrowserStorageAvailable()) {
      const lsRaw = window.localStorage.getItem(STORAGE_KEY);
      if (lsRaw) {
        const parsed = JSON.parse(lsRaw);
        if (Array.isArray(parsed)) sourceRaw = parsed;
      }
    }

    if (!sourceRaw || sourceRaw.length === 0) {
      return seededPresets;
    }

    const normalized = sourceRaw
      .map((item) => normalizePreset(item, fallbackSnapshot, dbTracks))
      .filter((item): item is UserPreset => item !== null);

    if (normalized.length === 0) {
      return seededPresets;
    }

    const { presets: merged } = mergeSeededPresets(
      normalized,
      seededPresets,
      dismissedSeededIds,
    );
    return ensureDefaultPresetFirst(merged, fallbackSnapshot);
  } catch {
    return null;
  }
}

function compactPresetsForStorage(
  presets: UserPreset[],
  stripAllGpxSegments = false,
): unknown[] {
  return presets.map((preset) => {
    const routes = preset.snapshot.routes.map((route) => {
      if (route.source !== "gpx") return route;
      const gpxFilename = route.gpxFile ?? route.sourceFilename;
      const canStrip =
        stripAllGpxSegments ||
        (Boolean(gpxFilename) &&
          doesRouteMatchBundledGpx(gpxFilename, route.segments));
      if (canStrip) {
        const canonicalFilename = normalizeGpxFilename(gpxFilename, route.label);
        const { segments: _omitted, ...rest } = route;
        return {
          ...rest,
          sourceFilename: route.sourceFilename ?? canonicalFilename,
          gpxFile: canonicalFilename,
        };
      }
      return route;
    });

    return {
      ...preset,
      snapshot: {
        ...preset.snapshot,
        routes,
      },
    };
  });
}

export function savePresets(presets: UserPreset[]): void {
  // Persist full presets + full route geometry into IndexedDB (no 5MB limit).
  void savePresetsToDb(presets).catch(() => {
    // Ignore IndexedDB errors in restricted environments.
  });

  if (!isBrowserStorageAvailable()) return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(compactPresetsForStorage(presets, false)),
    );
  } catch {
    // Fallback: if unbundled GPX tracks exceed localStorage's ~5MB cap,
    // store route references in localStorage while IndexedDB holds full tracks.
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(compactPresetsForStorage(presets, true)),
      );
    } catch {
      // Ignore secondary quota errors.
    }
  }
  syncDismissedSeededIds(presets);
}

export async function hydratePresetsFromDbRecords(
  rawRecords: unknown[],
  fallbackSnapshot: PresetSnapshot,
): Promise<UserPreset[]> {
  const missingFilenames = collectMissingGpxFilenames(rawRecords);
  if (missingFilenames.length > 0) {
    await hydrateMissingGpxFromServer(missingFilenames);
  }
  const dbTracks = await loadRouteTracksFromDb().catch(
    () => new Map<string, Coordinate[][]>(),
  );
  const normalized = rawRecords
    .map((item) => normalizePreset(item, fallbackSnapshot, dbTracks))
    .filter((item): item is UserPreset => item !== null);
  return ensureDefaultPresetFirst(normalized, fallbackSnapshot);
}

export function prepareSnapshotForDb(snapshot: PresetSnapshot): {
  snapshot: Record<string, unknown>;
  gpxAttachments: Array<{ filename: string; name: string; xml: string }>;
} {
  const cloned = cloneSnapshot(snapshot);
  const gpxAttachments: Array<{ filename: string; name: string; xml: string }> =
    [];
  const seenFilenames = new Set<string>();

  const serializedRoutes = cloned.routes.map((route) => {
    if (route.source !== "gpx") {
      return route;
    }
    const gpxFilename = normalizeGpxFilename(
      route.gpxFile ?? route.sourceFilename,
      route.label,
    );
    if (route.segments.length > 0 && !seenFilenames.has(gpxFilename)) {
      seenFilenames.add(gpxFilename);
      gpxAttachments.push({
        filename: gpxFilename,
        name: route.label || gpxFilename.replace(/\.gpx$/i, ""),
        xml: serializeRouteToGpxXml(
          route.label || gpxFilename.replace(/\.gpx$/i, ""),
          route.segments,
        ),
      });
    }
    const { segments: _omitted, ...rest } = route;
    return {
      ...rest,
      sourceFilename: gpxFilename,
      gpxFile: gpxFilename,
    };
  });

  return {
    snapshot: {
      ...cloned,
      routes: serializedRoutes,
    },
    gpxAttachments,
  };
}
