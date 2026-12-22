import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_OVERLAY_GRADIENTS,
  cloneOverlayGradients,
} from "../domain/overlayGradient";
import {
  DEFAULT_ELEVATION_PROFILE,
  cloneElevationProfile,
} from "../domain/elevationProfile";
import {
  posterReducer,
  type PosterState,
  type PosterAction,
  type PosterForm,
} from "../application/posterReducer";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import { getTheme } from "@/features/theme/infrastructure/themeRepository";
import {
  captureThemeDesignBaseline,
  isThemeDesignModified,
} from "@/features/theme/domain/designDirty";
import { applyThemeColorOverrides } from "@/features/theme/domain/colorPaths";
import {
  adjustThemeColors,
  getColorAdjustmentsFromForm,
} from "@/features/theme/domain/colorAdjust";
import { COLOR_ADJUST_DEFAULTS } from "../application/colorAdjustFields";
import {
  DEFAULT_PLACE_NAME_DETAIL,
  DEFAULT_POLITICAL_BOUNDARY_DETAIL,
  DEFAULT_ROAD_PATH_STYLE,
  DEFAULT_ROAD_PATH_THICKNESS,
  generateMapStyle,
} from "@/features/map/infrastructure/maplibreStyle";
import {
  DEFAULT_ARTISTIC_RENDERING,
  cloneArtisticRenderingConfig,
} from "@/features/map/domain/artisticRendering";
import {
  DEFAULT_CONTOUR_DENSITY,
  DEFAULT_CONTOUR_OPACITY,
  DEFAULT_HILLSHADE_DIRECTION,
  DEFAULT_HILLSHADE_EXAGGERATION,
  DEFAULT_HILLSHADE_METHOD,
  DEFAULT_TERRAIN_EXAGGERATION,
} from "@/features/map/infrastructure/terrainDem";
import {
  DEFAULT_GOOGLE_TERRAIN_3D_MODE,
  DEFAULT_SATELLITE_COLOR_BANDS,
  DEFAULT_SATELLITE_COLOR_MODE,
  DEFAULT_SATELLITE_IMAGERY_SOURCE,
  DEFAULT_SATELLITE_OPACITY,
  DEFAULT_SATELLITE_SATURATION,
  DEFAULT_SATELLITE_SEAMLESS_COLOR,
  DEFAULT_SATELLITE_SIMPLIFICATION,
} from "@/features/map/infrastructure/satelliteImagery";
import {
  DEFAULT_PAPERCUT_BATHY_AUTO_FIT,
  DEFAULT_PAPERCUT_BATHY_DEEP_COLOR,
  DEFAULT_PAPERCUT_BATHY_MIN_DEPTH,
  DEFAULT_PAPERCUT_BATHY_PALETTE,
  DEFAULT_PAPERCUT_BATHY_PAPER_GRAIN,
  DEFAULT_PAPERCUT_BATHY_SHADOW_DEPTH,
  DEFAULT_PAPERCUT_BATHY_SHALLOW_COLOR,
  DEFAULT_PAPERCUT_BATHY_SMOOTHING,
  DEFAULT_PAPERCUT_BATHY_STEPS,
  DEFAULT_PAPERCUT_HIGH_COLOR,
  DEFAULT_PAPERCUT_LOW_COLOR,
  DEFAULT_PAPERCUT_PALETTE,
  DEFAULT_PAPERCUT_PAPER_GRAIN,
  DEFAULT_PAPERCUT_SHADOW_DEPTH,
  DEFAULT_PAPERCUT_SMOOTHING,
  DEFAULT_PAPERCUT_STEPS,
  sampleViewportBathymetryMaxDepth,
} from "@/features/map/infrastructure/papercutTerrain";
import {
  DEFAULT_TERRAIN_STYLE,
  DEFAULT_WATERCOLOR_BRUSH_STYLE,
  DEFAULT_WATERCOLOR_EDGE_BLEED,
  DEFAULT_WATERCOLOR_PAPER_GRAIN,
  DEFAULT_WATERCOLOR_PIGMENT_POOLING,
} from "@/features/map/infrastructure/watercolorTerrain";
import { MAP_MAX_PITCH } from "@/features/map/infrastructure/constants";
import type { StyleSpecification } from "maplibre-gl";
import type { MapInstanceRef } from "@/features/map/domain/types";
import type { MarkerItem } from "@/features/markers/domain/types";
import type { Route } from "@/features/routes/domain/types";
import { createDefaultMarkerSettings } from "@/features/markers/infrastructure/helpers";
import {
  loadCustomMarkerIcons,
  saveCustomMarkerIcons,
} from "@/features/markers/infrastructure/customIconStorage";
import { createDefaultRouteSettings } from "@/features/routes/infrastructure/helpers";
import {
  loadSavedThemes,
  saveSavedThemes,
} from "@/features/theme/infrastructure/savedThemesStorage";
import {
  loadDeletedBuiltinThemeIds,
  saveDeletedBuiltinThemeIds,
} from "@/features/theme/infrastructure/deletedBuiltinThemesStorage";
import {
  clearThemeDesignerSessionStorage,
  loadThemeDesignerSession,
  saveThemeDesignerSession,
} from "@/features/theme-designer/infrastructure/sessionStorage";
import { themeColorsToOverrides } from "@/features/theme-designer/domain/types";
import {
  loadUserDefaults,
  saveUserDefaults,
} from "@/features/settings/infrastructure/userDefaultsStorage";
import type { PresetSnapshot } from "@/features/presets/domain/types";
import {
  cloneSnapshot,
  hydratePresetsFromDbRecords,
  loadPresets,
  savePresets,
} from "@/features/presets/infrastructure/presetsStorage";
import { recordProductLoaded } from "@/features/presets/infrastructure/recentProductsStorage";
import { useCatalog } from "@/features/db/ui/CatalogContext";

/* ────── Default form (moved from appConfig) ────── */

import {
  defaultLayoutId,
  getLayoutOption,
  instantiateLayoutGuides,
} from "@/features/layout/infrastructure/layoutRepository";
import {
  loadCustomTemplates,
  saveCustomTemplates,
} from "@/features/layout/infrastructure/customTemplatesStorage";
import { formatLayoutCm } from "@/features/layout/domain/layoutMatcher";
import { defaultThemeName } from "@/features/theme/infrastructure/themeRepository";
import {
  DEFAULT_POSTER_WIDTH_CM,
  DEFAULT_POSTER_HEIGHT_CM,
  DEFAULT_DISTANCE_METERS,
  DEFAULT_LAT,
  DEFAULT_LON,
} from "@/core/config";

const defaultLayoutOption = getLayoutOption(defaultLayoutId);
const defaultLayoutWidthCm = Number(
  defaultLayoutOption?.widthCm ?? DEFAULT_POSTER_WIDTH_CM,
);
const defaultLayoutHeightCm = Number(
  defaultLayoutOption?.heightCm ?? DEFAULT_POSTER_HEIGHT_CM,
);
const DEFAULT_LOCATION_LABEL =
  "Hanover, Region Hannover, Lower Saxony, Germany";

export const DEFAULT_FORM: PosterForm = {
  location: DEFAULT_LOCATION_LABEL,
  latitude: DEFAULT_LAT.toFixed(6),
  longitude: DEFAULT_LON.toFixed(6),
  distance: String(DEFAULT_DISTANCE_METERS),
  width: String(defaultLayoutWidthCm),
  height: String(defaultLayoutHeightCm),
  customSizeUnit: "in",
  theme: defaultThemeName,
  layout: defaultLayoutId,
  displayCity: "Hanover",
  displayCountry: "Germany",
  displayContinent: "Europe",
  fontFamily: "",
  posterTextMode: "classic",
  showPosterText: true,
  showPosterCity: true,
  showPosterCountry: true,
  showPosterCoords: true,
  posterTextPositionEnabled: false,
  posterTextPositionY: 0,
  posterTextScale: 100,
  posterTextStrokeEnabled: false,
  posterTextStrokeWidth: 3,
  posterTextStrokeColor: "",
  includeCredits: true,
  includeLandcover: true,
  includeBuildings: false,
  includeWater: true,
  includeWaterways: false,
  includeParks: true,
  includeAeroway: true,
  includePlaceNames: false,
  placeNameDetail: DEFAULT_PLACE_NAME_DETAIL,
  placeNamesPolitical: true,
  placeNamesPeaks: true,
  placeNamesParks: true,
  placeNamesWater: true,
  includePoliticalBoundaries: false,
  politicalBoundaryDetail: DEFAULT_POLITICAL_BOUNDARY_DETAIL,
  politicalBoundariesCounty: false,
  includeRail: true,
  includeRoads: true,
  includeRoadPath: true,
  roadPathStyle: DEFAULT_ROAD_PATH_STYLE,
  roadPathThickness: DEFAULT_ROAD_PATH_THICKNESS,
  includeRoadMinorLow: true,
  includeRoadOutline: true,
  artisticRendering: cloneArtisticRenderingConfig(DEFAULT_ARTISTIC_RENDERING),
  includeTerrain3d: false,
  googleTerrain3dMode: DEFAULT_GOOGLE_TERRAIN_3D_MODE,
  includeHillshade: false,
  terrainExaggeration: DEFAULT_TERRAIN_EXAGGERATION,
  hillshadeExaggeration: DEFAULT_HILLSHADE_EXAGGERATION,
  hillshadeDirection: DEFAULT_HILLSHADE_DIRECTION,
  hillshadeMethod: DEFAULT_HILLSHADE_METHOD,
  hillshadeShadowColor: "",
  hillshadeHighlightColor: "",
  includeContours: false,
  contourDensity: DEFAULT_CONTOUR_DENSITY,
  contourOpacity: DEFAULT_CONTOUR_OPACITY,
  contourColor: "",
  terrainStyle: DEFAULT_TERRAIN_STYLE,
  includeSatelliteLand: false,
  satelliteImagerySource: DEFAULT_SATELLITE_IMAGERY_SOURCE,
  satelliteSeamlessColor: DEFAULT_SATELLITE_SEAMLESS_COLOR,
  satelliteColorMode: DEFAULT_SATELLITE_COLOR_MODE,
  satelliteOpacity: DEFAULT_SATELLITE_OPACITY,
  satelliteSimplification: DEFAULT_SATELLITE_SIMPLIFICATION,
  satelliteColorBands: DEFAULT_SATELLITE_COLOR_BANDS,
  satelliteSaturation: DEFAULT_SATELLITE_SATURATION,
  includePapercut: false,
  papercutPalette: DEFAULT_PAPERCUT_PALETTE,
  papercutSteps: DEFAULT_PAPERCUT_STEPS,
  papercutSmoothing: DEFAULT_PAPERCUT_SMOOTHING,
  papercutShadowDepth: DEFAULT_PAPERCUT_SHADOW_DEPTH,
  papercutPaperGrain: DEFAULT_PAPERCUT_PAPER_GRAIN,
  papercutLowColor: DEFAULT_PAPERCUT_LOW_COLOR,
  papercutHighColor: DEFAULT_PAPERCUT_HIGH_COLOR,
  includePapercutBathy: false,
  papercutBathyAutoFit: DEFAULT_PAPERCUT_BATHY_AUTO_FIT,
  papercutBathyPalette: DEFAULT_PAPERCUT_BATHY_PALETTE,
  papercutBathySteps: DEFAULT_PAPERCUT_BATHY_STEPS,
  papercutBathySmoothing: DEFAULT_PAPERCUT_BATHY_SMOOTHING,
  papercutBathyShadowDepth: DEFAULT_PAPERCUT_BATHY_SHADOW_DEPTH,
  papercutBathyPaperGrain: DEFAULT_PAPERCUT_BATHY_PAPER_GRAIN,
  papercutBathyMinDepth: DEFAULT_PAPERCUT_BATHY_MIN_DEPTH,
  papercutBathyShallowColor: DEFAULT_PAPERCUT_BATHY_SHALLOW_COLOR,
  papercutBathyDeepColor: DEFAULT_PAPERCUT_BATHY_DEEP_COLOR,
  includeWatercolor: false,
  includeWatercolorBathy: false,
  watercolorBrushStyle: DEFAULT_WATERCOLOR_BRUSH_STYLE,
  watercolorEdgeBleed: DEFAULT_WATERCOLOR_EDGE_BLEED,
  watercolorPigmentPooling: DEFAULT_WATERCOLOR_PIGMENT_POOLING,
  watercolorPaperGrain: DEFAULT_WATERCOLOR_PAPER_GRAIN,
  showMarkers: true,
  overlayGradients: cloneOverlayGradients(DEFAULT_OVERLAY_GRADIENTS),
  elevationProfile: cloneElevationProfile(DEFAULT_ELEVATION_PROFILE),
  showCustomMarkers: true,
  showRoutes: true,
  ...COLOR_ADJUST_DEFAULTS,
  colorKeepAcrossThemes: false,
};

export function createFallbackPresetSnapshot(): PresetSnapshot {
  const defaultThemeTextColor = getTheme(defaultThemeName).ui.text;
  return {
    form: { ...DEFAULT_FORM },
    customColors: {},
    displayNameOverrides: {
      city: false,
      country: false,
    },
    markers: [],
    markerDefaults: {
      ...createDefaultMarkerSettings(),
      color: defaultThemeTextColor,
    },
    routes: [],
    routeDefaults: createDefaultRouteSettings(),
    textBoxes: [],
    guides: instantiateLayoutGuides(defaultLayoutOption),
    showGuides: true,
    bearing: 0,
    pitch: 0,
  };
}

function buildInitialState(): PosterState {
  const userDefaults = loadUserDefaults();
  const savedThemes = loadSavedThemes();
  const deletedBuiltinThemeIds = loadDeletedBuiltinThemeIds();
  const customTemplates = loadCustomTemplates();
  const themeDesigner = loadThemeDesignerSession();
  const fallbackSnapshot = createFallbackPresetSnapshot();
  const presets = loadPresets(fallbackSnapshot);
  const defaultPreset = presets[0];
  const initialSnap = cloneSnapshot(defaultPreset.snapshot);

  const mergedSavedThemes =
    initialSnap.savedThemeFallback &&
    !savedThemes.some((t) => t.id === initialSnap.savedThemeFallback!.id)
      ? [...savedThemes, initialSnap.savedThemeFallback]
      : savedThemes;

  const activeGenerated = themeDesigner.activeGeneratedThemeId
    ? themeDesigner.generatedThemes.find(
        (t) => t.id === themeDesigner.activeGeneratedThemeId,
      )
    : undefined;

  const shouldPauseInitialPlaceNames =
    Boolean(initialSnap.form.includeTerrain3d) &&
    Boolean(initialSnap.form.includePlaceNames);
  const initialForm: PosterForm = shouldPauseInitialPlaceNames
    ? { ...initialSnap.form, includePlaceNames: false }
    : initialSnap.form;

  return {
    form: initialForm,
    customColors: activeGenerated
      ? themeColorsToOverrides(activeGenerated.colors)
      : initialSnap.customColors,
    savedThemes: mergedSavedThemes,
    deletedBuiltinThemeIds,
    customTemplates,
    themeDesigner,
    userDefaults,
    presets,
    activePresetId: defaultPreset.id,
    presetLoadSeq: 0,
    themeDesignBaseline: captureThemeDesignBaseline(
      initialForm,
      initialSnap.routes,
      initialSnap.routeDefaults,
    ),
    targetBearing:
      typeof initialSnap.bearing === "number" &&
      Number.isFinite(initialSnap.bearing)
        ? initialSnap.bearing
        : 0,
    targetPitch:
      typeof initialSnap.pitch === "number" &&
      Number.isFinite(initialSnap.pitch)
        ? Math.max(0, Math.min(MAP_MAX_PITCH, initialSnap.pitch))
        : 0,
    markers: initialSnap.markers,
    customMarkerIcons: [],
    markerDefaults: initialSnap.markerDefaults,
    isMarkerEditorActive: false,
    activeMarkerId: null,
    routes: initialSnap.routes,
    routeDefaults: initialSnap.routeDefaults,
    textBoxes: initialSnap.textBoxes ?? [],
    activeTextBoxId: null,
    guides: initialSnap.guides,
    showGuides: initialSnap.showGuides,
    showCenterGuides: false,
    showBleedPreview: false,
    error: "",
    isExporting: false,
    isLocationFocused: false,
    selectedLocation: null,
    userLocation: null,
    displayNameOverrides: initialSnap.displayNameOverrides,
    restorePlaceNamesAfterTerrain3d: shouldPauseInitialPlaceNames,
  };
}

/* ────── Context shapes ────── */

interface PosterDispatchContextValue {
  dispatch: React.Dispatch<PosterAction>;
}

const PosterDispatchContext = createContext<PosterDispatchContextValue | null>(null);

interface PosterContextValue {
  state: PosterState;
  dispatch: React.Dispatch<PosterAction>;
  selectedTheme: ResolvedTheme;
  effectiveTheme: ResolvedTheme;
  displayTheme: ResolvedTheme;
  mapStyle: StyleSpecification;
  displayMapStyle: StyleSpecification;
  displayRoutes: Route[];
  displayMarkers: MarkerItem[];
  previewThemeId: string | null;
  setPreviewThemeId: (themeId: string | null) => void;
  isThemeDesignDirty: boolean;
  mapRef: MapInstanceRef;
}

const PosterContext = createContext<PosterContextValue | null>(null);

/* ────── Provider ────── */

export function PosterProvider({ children }: { children: ReactNode }) {
  const {
    catalogLoaded,
    catalogRevision,
    dbProducts,
    dbMarkers,
    dbDataSources,
    dbSettings,
  } = useCatalog();
  const [state, dispatch] = useReducer(
    posterReducer,
    undefined,
    buildInitialState,
  );
  const [previewThemeId, setPreviewThemeId] = useState<string | null>(null);
  const [bathyViewportMaxDepth, setBathyViewportMaxDepth] = useState<
    number | null
  >(null);
  const bathyViewportMaxDepthRef = useRef<number | null>(null);
  const mapRef = useRef(null) as MapInstanceRef;
  const lastSyncedMarkerThemeColorRef = useRef<string | null>(null);
  const lastMarkerPresetSeqRef = useRef<number>(state.presetLoadSeq);
  const lastRecordedLoadSeqRef = useRef<number>(state.presetLoadSeq);
  const hasLoadedCustomIconsRef = useRef(false);
  const initialUserDefaultsRef = useRef(state.userDefaults);
  const initialPresetsRef = useRef(state.presets);
  const lastSyncedBleedRef = useRef<number | null>(null);

  // The map opens on the DEFAULT preset coordinates. Reading the visitor's
  // position here would raise a permission prompt nobody asked for, so
  // locating stays behind the "use my location" control.

  const selectedTheme = useMemo(() => {
    const saved = state.savedThemes.find((t) => t.id === state.form.theme);
    if (saved) {
      return {
        name: saved.name,
        description: "Saved theme",
        ui: { ...saved.colors.ui },
        map: {
          ...saved.colors.map,
          roads: { ...saved.colors.map.roads },
        },
        ...(saved.colors.route ? { route: { ...saved.colors.route } } : {}),
        ...(saved.colors.hillshade
          ? { hillshade: { ...saved.colors.hillshade } }
          : {}),
      };
    }
    return getTheme(state.form.theme);
  }, [state.form.theme, state.savedThemes, catalogRevision]);

  const baseTheme = useMemo(() => {
    if (Object.keys(state.customColors).length === 0) {
      return selectedTheme;
    }
    return applyThemeColorOverrides(selectedTheme, state.customColors);
  }, [selectedTheme, state.customColors]);

  const colorAdjustments = useMemo(
    () => getColorAdjustmentsFromForm(state.form),
    [
      state.form.colorBrightness,
      state.form.colorContrast,
      state.form.colorSaturation,
      state.form.colorHue,
      state.form.colorWarmth,
      state.form.colorInvert,
      state.form.colorGrayscale,
    ],
  );

  const effectiveTheme = useMemo(
    () => adjustThemeColors(baseTheme, colorAdjustments),
    [baseTheme, colorAdjustments],
  );

  const previewTheme = useMemo<ResolvedTheme | null>(() => {
    if (!previewThemeId) return null;
    const saved = state.savedThemes.find((t) => t.id === previewThemeId);
    const resolvedPreview = saved
      ? {
          name: saved.name,
          description: saved.description || "Unsaved theme",
          ui: { ...saved.colors.ui },
          map: {
            ...saved.colors.map,
            roads: { ...saved.colors.map.roads },
          },
          ...(saved.colors.route ? { route: { ...saved.colors.route } } : {}),
          ...(saved.colors.hillshade
            ? { hillshade: { ...saved.colors.hillshade } }
            : {}),
        }
      : getTheme(previewThemeId);
    return state.form.colorKeepAcrossThemes
      ? adjustThemeColors(resolvedPreview, colorAdjustments)
      : resolvedPreview;
  }, [
    colorAdjustments,
    previewThemeId,
    state.form.colorKeepAcrossThemes,
    state.savedThemes,
  ]);

  const displayTheme = previewTheme ?? effectiveTheme;

  const isThemeDesignDirty = useMemo(
    () =>
      isThemeDesignModified({
        form: state.form,
        customColors: state.customColors,
        selectedTheme,
        activeGeneratedThemeId: state.themeDesigner.activeGeneratedThemeId,
        routes: state.routes,
        baseline: state.themeDesignBaseline,
      }),
    [
      selectedTheme,
      state.customColors,
      state.form,
      state.routes,
      state.themeDesignBaseline,
      state.themeDesigner.activeGeneratedThemeId,
    ],
  );

  useEffect(() => {
    const markerThemeColor = baseTheme.ui.text;
    const previouslySynced = lastSyncedMarkerThemeColorRef.current;

    if (
      previouslySynced === null ||
      lastMarkerPresetSeqRef.current !== state.presetLoadSeq
    ) {
      lastSyncedMarkerThemeColorRef.current = markerThemeColor;
      lastMarkerPresetSeqRef.current = state.presetLoadSeq;
      return;
    }

    if (previouslySynced === markerThemeColor) {
      return;
    }

    lastSyncedMarkerThemeColorRef.current = markerThemeColor;
    dispatch({
      type: "SET_MARKER_DEFAULTS",
      defaults: { color: markerThemeColor },
      applyToMarkers: true,
    });
  }, [baseTheme.ui.text, dispatch, state.presetLoadSeq]);

  useEffect(() => {
    let isCancelled = false;

    void loadCustomMarkerIcons()
      .then((icons) => {
        if (isCancelled) {
          return;
        }
        hasLoadedCustomIconsRef.current = true;
        dispatch({ type: "SET_CUSTOM_MARKER_ICONS", icons });
      })
      .catch(() => {
        hasLoadedCustomIconsRef.current = true;
        // Ignore storage read failures.
      });

    return () => {
      isCancelled = true;
    };
  }, [dispatch]);

  useEffect(() => {
    if (!hasLoadedCustomIconsRef.current) {
      return;
    }
    void saveCustomMarkerIcons(state.customMarkerIcons).catch(() => {
      // Ignore storage write failures.
    });
  }, [state.customMarkerIcons]);

  useEffect(() => {
    saveSavedThemes(state.savedThemes);
  }, [state.savedThemes]);

  useEffect(() => {
    saveDeletedBuiltinThemeIds(state.deletedBuiltinThemeIds);
  }, [state.deletedBuiltinThemeIds]);

  useEffect(() => {
    saveCustomTemplates(state.customTemplates);
  }, [state.customTemplates]);

  useEffect(() => {
    if (
      state.themeDesigner.messages.length === 0 &&
      state.themeDesigner.generatedThemes.length === 0 &&
      state.themeDesigner.activeGeneratedThemeId === null
    ) {
      clearThemeDesignerSessionStorage();
      return;
    }
    saveThemeDesignerSession(state.themeDesigner);
  }, [state.themeDesigner]);

  useEffect(() => {
    if (!catalogLoaded) return;
    let isCancelled = false;

    void hydratePresetsFromDbRecords(
      dbProducts,
      createFallbackPresetSnapshot(),
    )
      .then((hydratedPresets) => {
        if (isCancelled) return;
        dispatch({
          type: "SET_PRESETS",
          presets: hydratedPresets,
          syncActiveRoutesIfEmpty: true,
        });
      })
      .catch(() => {
        // Keep current presets if hydration fails.
      });

    return () => {
      isCancelled = true;
    };
  }, [catalogLoaded, catalogRevision, dbProducts, dispatch]);

  useEffect(() => {
    if (!catalogLoaded) return;
    const mappedIcons = dbMarkers.map((item) => ({
      id: item.id,
      label: item.label,
      source: "custom" as const,
      kind: "image" as const,
      dataUrl: item.svgDataUrl,
      tintWithMarkerColor: false,
    }));
    hasLoadedCustomIconsRef.current = true;
    dispatch({ type: "SET_CUSTOM_MARKER_ICONS", icons: mappedIcons });
  }, [catalogLoaded, dbMarkers, dispatch]);

  useEffect(() => {
    if (!catalogLoaded) return;
    if (lastSyncedBleedRef.current === dbSettings.bleedInches) return;
    lastSyncedBleedRef.current = dbSettings.bleedInches;
    dispatch({
      type: "SET_BLEED_INCHES",
      bleedInches: dbSettings.bleedInches,
    });
  }, [catalogLoaded, dbSettings.bleedInches, dispatch]);

  useEffect(() => {
    if (state.presetLoadSeq === lastRecordedLoadSeqRef.current) return;
    lastRecordedLoadSeqRef.current = state.presetLoadSeq;
    if (state.activePresetId) {
      recordProductLoaded(state.activePresetId);
    }
  }, [state.activePresetId, state.presetLoadSeq]);

  useEffect(() => {
    if (state.presets === initialPresetsRef.current) return;
    savePresets(state.presets);
  }, [state.presets]);

  useEffect(() => {
    if (state.userDefaults === initialUserDefaultsRef.current) return;
    saveUserDefaults(state.userDefaults);
  }, [state.userDefaults]);

  useEffect(() => {
    const isBathyActive =
      state.form.includePapercutBathy || state.form.includeWatercolorBathy;
    if (!isBathyActive || !state.form.papercutBathyAutoFit) {
      bathyViewportMaxDepthRef.current = null;
      setBathyViewportMaxDepth(null);
      return;
    }

    const lat = Number(state.form.latitude);
    const lon = Number(state.form.longitude);
    const distance = Number(state.form.distance);
    const widthCm = Number(state.form.width);
    const heightCm = Number(state.form.height);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      !Number.isFinite(distance) ||
      distance <= 0
    ) {
      return;
    }

    const aspect =
      Number.isFinite(widthCm) &&
      widthCm > 0 &&
      Number.isFinite(heightCm) &&
      heightCm > 0
        ? heightCm / widthCm
        : 1;
    const halfWidthM = distance;
    const halfHeightM = distance * aspect;
    const metersPerDegLat = 111_320;
    const cosLat = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
    const dLon = halfWidthM / (metersPerDegLat * cosLat);
    const dLat = halfHeightM / metersPerDegLat;
    const bounds = {
      west: Math.max(-180, lon - dLon),
      east: Math.min(180, lon + dLon),
      south: Math.max(-85, Math.min(85, lat - dLat)),
      north: Math.max(-85, Math.min(85, lat + dLat)),
    };

    const abortController = new AbortController();
    const delayMs = bathyViewportMaxDepthRef.current === null ? 0 : 160;
    const timer = window.setTimeout(() => {
      void sampleViewportBathymetryMaxDepth(bounds, abortController)
        .then((sampled) => {
          if (abortController.signal.aborted) return;
          setBathyViewportMaxDepth((prev) => {
            if (sampled === null) {
              bathyViewportMaxDepthRef.current = null;
              return null;
            }
            if (
              prev !== null &&
              (Math.abs(sampled - prev) < 0.5 ||
                Math.abs(sampled - prev) / Math.max(1, prev) < 0.03)
            ) {
              return prev;
            }
            bathyViewportMaxDepthRef.current = sampled;
            return sampled;
          });
        })
        .catch(() => {
          // Ignore transient sampling/abort failures.
        });
    }, delayMs);

    return () => {
      window.clearTimeout(timer);
      abortController.abort();
    };
  }, [
    state.form.includePapercutBathy,
    state.form.includeWatercolorBathy,
    state.form.papercutBathyAutoFit,
    state.form.latitude,
    state.form.longitude,
    state.form.distance,
    state.form.width,
    state.form.height,
    dbDataSources,
  ]);

  const mapStyle = useMemo(
    () =>
      generateMapStyle(effectiveTheme, {
        includeLandcover: state.form.includeLandcover,
        includeBuildings: state.form.includeBuildings,
        includeWater: state.form.includeWater,
        includeWaterways: state.form.includeWaterways,
        includeParks: state.form.includeParks,
        includeAeroway: state.form.includeAeroway,
        includePlaceNames: state.form.includePlaceNames,
        placeNameDetail: Number(state.form.placeNameDetail),
        placeNamesPolitical: state.form.placeNamesPolitical,
        placeNamesPeaks: state.form.placeNamesPeaks,
        placeNamesParks: state.form.placeNamesParks,
        placeNamesWater: state.form.placeNamesWater,
        includePoliticalBoundaries: state.form.includePoliticalBoundaries,
        politicalBoundaryDetail: Number(state.form.politicalBoundaryDetail),
        politicalBoundariesCounty: state.form.politicalBoundariesCounty,
        includeRail: state.form.includeRail,
        includeRoads: state.form.includeRoads,
        includeRoadPath: state.form.includeRoadPath,
        roadPathStyle: state.form.roadPathStyle,
        roadPathThickness: Number(state.form.roadPathThickness),
        includeRoadMinorLow: state.form.includeRoadMinorLow,
        includeRoadOutline: state.form.includeRoadOutline,
        artisticRendering: state.form.artisticRendering,
        includeTerrain3d: state.form.includeTerrain3d,
        includeHillshade: state.form.includeHillshade,
        terrainExaggeration: Number(state.form.terrainExaggeration),
        hillshadeExaggeration: Number(state.form.hillshadeExaggeration),
        hillshadeDirection: Number(state.form.hillshadeDirection),
        hillshadeMethod: state.form.hillshadeMethod,
        hillshadeShadowColor: state.form.hillshadeShadowColor,
        hillshadeHighlightColor: state.form.hillshadeHighlightColor,
        includeContours: state.form.includeContours,
        contourDensity: state.form.contourDensity,
        contourOpacity: Number(state.form.contourOpacity),
        contourColor: state.form.contourColor,
        includeSatelliteLand: state.form.includeSatelliteLand,
        satelliteImagerySource: state.form.satelliteImagerySource,
        satelliteSeamlessColor: state.form.satelliteSeamlessColor,
        satelliteColorMode: state.form.satelliteColorMode,
        satelliteOpacity: Number(state.form.satelliteOpacity),
        satelliteSimplification: Number(state.form.satelliteSimplification),
        satelliteColorBands: Number(state.form.satelliteColorBands),
        satelliteSaturation: Number(state.form.satelliteSaturation),
        includePapercut: state.form.includePapercut,
        papercutPalette: state.form.papercutPalette,
        papercutSteps: Number(state.form.papercutSteps),
        papercutSmoothing: Number(state.form.papercutSmoothing),
        papercutShadowDepth: Number(state.form.papercutShadowDepth),
        papercutPaperGrain: Number(state.form.papercutPaperGrain),
        papercutLowColor: state.form.papercutLowColor,
        papercutHighColor: state.form.papercutHighColor,
        includePapercutBathy: state.form.includePapercutBathy,
        papercutBathyPalette: state.form.papercutBathyPalette,
        papercutBathySteps: Number(state.form.papercutBathySteps),
        papercutBathySmoothing: Number(state.form.papercutBathySmoothing),
        papercutBathyShadowDepth: Number(state.form.papercutBathyShadowDepth),
        papercutBathyPaperGrain: Number(state.form.papercutBathyPaperGrain),
        papercutBathyMinDepth: Number(state.form.papercutBathyMinDepth),
        papercutBathyMaxDepth: state.form.papercutBathyAutoFit
          ? bathyViewportMaxDepth
          : null,
        papercutBathyShallowColor: state.form.papercutBathyShallowColor,
        papercutBathyDeepColor: state.form.papercutBathyDeepColor,
        includeWatercolor: state.form.includeWatercolor,
        includeWatercolorBathy: state.form.includeWatercolorBathy,
        watercolorBrushStyle: state.form.watercolorBrushStyle,
        watercolorEdgeBleed: Number(state.form.watercolorEdgeBleed),
        watercolorPigmentPooling: Number(state.form.watercolorPigmentPooling),
        watercolorPaperGrain: Number(state.form.watercolorPaperGrain),
        distanceMeters: Number(state.form.distance),
      }),
    [
      effectiveTheme,
      state.form.includeLandcover,
      state.form.includeBuildings,
      state.form.includeWater,
      state.form.includeWaterways,
      state.form.includeParks,
      state.form.includeAeroway,
      state.form.includePlaceNames,
      state.form.placeNameDetail,
      state.form.placeNamesPolitical,
      state.form.placeNamesPeaks,
      state.form.placeNamesParks,
      state.form.placeNamesWater,
      state.form.includePoliticalBoundaries,
      state.form.politicalBoundaryDetail,
      state.form.politicalBoundariesCounty,
      state.form.includeRail,
      state.form.includeRoads,
      state.form.includeRoadPath,
      state.form.roadPathStyle,
      state.form.roadPathThickness,
      state.form.includeRoadMinorLow,
      state.form.includeRoadOutline,
      state.form.artisticRendering,
      state.form.includeTerrain3d,
      state.form.includeHillshade,
      state.form.terrainExaggeration,
      state.form.hillshadeExaggeration,
      state.form.hillshadeDirection,
      state.form.hillshadeMethod,
      state.form.hillshadeShadowColor,
      state.form.hillshadeHighlightColor,
      state.form.includeContours,
      state.form.contourDensity,
      state.form.contourOpacity,
      state.form.contourColor,
      state.form.includeSatelliteLand,
      state.form.satelliteImagerySource,
      state.form.satelliteSeamlessColor,
      state.form.satelliteColorMode,
      state.form.satelliteOpacity,
      state.form.satelliteSimplification,
      state.form.satelliteColorBands,
      state.form.satelliteSaturation,
      state.form.includePapercut,
      state.form.papercutPalette,
      state.form.papercutSteps,
      state.form.papercutSmoothing,
      state.form.papercutShadowDepth,
      state.form.papercutPaperGrain,
      state.form.papercutLowColor,
      state.form.papercutHighColor,
      state.form.includePapercutBathy,
      state.form.papercutBathyAutoFit,
      bathyViewportMaxDepth,
      state.form.papercutBathyPalette,
      state.form.papercutBathySteps,
      state.form.papercutBathySmoothing,
      state.form.papercutBathyShadowDepth,
      state.form.papercutBathyPaperGrain,
      state.form.papercutBathyMinDepth,
      state.form.papercutBathyShallowColor,
      state.form.papercutBathyDeepColor,
      state.form.includeWatercolor,
      state.form.includeWatercolorBathy,
      state.form.watercolorBrushStyle,
      state.form.watercolorEdgeBleed,
      state.form.watercolorPigmentPooling,
      state.form.watercolorPaperGrain,
      state.form.distance,
      dbDataSources,
    ],
  );

  const displayMapStyle = useMemo(() => {
    if (!previewTheme) return mapStyle;
    return generateMapStyle(previewTheme, {
      includeLandcover: state.form.includeLandcover,
      includeBuildings: state.form.includeBuildings,
      includeWater: state.form.includeWater,
      includeWaterways: state.form.includeWaterways,
      includeParks: state.form.includeParks,
      includeAeroway: state.form.includeAeroway,
      includePlaceNames: state.form.includePlaceNames,
      placeNameDetail: Number(state.form.placeNameDetail),
      placeNamesPolitical: state.form.placeNamesPolitical,
      placeNamesPeaks: state.form.placeNamesPeaks,
      placeNamesParks: state.form.placeNamesParks,
      placeNamesWater: state.form.placeNamesWater,
      includePoliticalBoundaries: state.form.includePoliticalBoundaries,
      politicalBoundaryDetail: Number(state.form.politicalBoundaryDetail),
      politicalBoundariesCounty: state.form.politicalBoundariesCounty,
      includeRail: state.form.includeRail,
      includeRoads: state.form.includeRoads,
      includeRoadPath: state.form.includeRoadPath,
      roadPathStyle: state.form.roadPathStyle,
      roadPathThickness: Number(state.form.roadPathThickness),
      includeRoadMinorLow: state.form.includeRoadMinorLow,
      includeRoadOutline: state.form.includeRoadOutline,
      artisticRendering: state.form.artisticRendering,
      includeTerrain3d: state.form.includeTerrain3d,
      includeHillshade: state.form.includeHillshade,
      terrainExaggeration: Number(state.form.terrainExaggeration),
      hillshadeExaggeration: Number(state.form.hillshadeExaggeration),
      hillshadeDirection: Number(state.form.hillshadeDirection),
      hillshadeMethod: state.form.hillshadeMethod,
      hillshadeShadowColor: previewTheme.hillshade?.shadow ?? "",
      hillshadeHighlightColor: previewTheme.hillshade?.highlight ?? "",
      includeContours: state.form.includeContours,
      contourDensity: state.form.contourDensity,
      contourOpacity: Number(state.form.contourOpacity),
      contourColor: state.form.contourColor,
      includeSatelliteLand: state.form.includeSatelliteLand,
      satelliteImagerySource: state.form.satelliteImagerySource,
      satelliteSeamlessColor: state.form.satelliteSeamlessColor,
      satelliteColorMode: state.form.satelliteColorMode,
      satelliteOpacity: Number(state.form.satelliteOpacity),
      satelliteSimplification: Number(state.form.satelliteSimplification),
      satelliteColorBands: Number(state.form.satelliteColorBands),
      satelliteSaturation: Number(state.form.satelliteSaturation),
      includePapercut: state.form.includePapercut,
      papercutPalette: state.form.papercutPalette,
      papercutSteps: Number(state.form.papercutSteps),
      papercutSmoothing: Number(state.form.papercutSmoothing),
      papercutShadowDepth: Number(state.form.papercutShadowDepth),
      papercutPaperGrain: Number(state.form.papercutPaperGrain),
      papercutLowColor: state.form.papercutLowColor,
      papercutHighColor: state.form.papercutHighColor,
      includePapercutBathy: state.form.includePapercutBathy,
      papercutBathyPalette: state.form.papercutBathyPalette,
      papercutBathySteps: Number(state.form.papercutBathySteps),
      papercutBathySmoothing: Number(state.form.papercutBathySmoothing),
      papercutBathyShadowDepth: Number(state.form.papercutBathyShadowDepth),
      papercutBathyPaperGrain: Number(state.form.papercutBathyPaperGrain),
      papercutBathyMinDepth: Number(state.form.papercutBathyMinDepth),
      papercutBathyMaxDepth: state.form.papercutBathyAutoFit
        ? bathyViewportMaxDepth
        : null,
      papercutBathyShallowColor: state.form.papercutBathyShallowColor,
      papercutBathyDeepColor: state.form.papercutBathyDeepColor,
      includeWatercolor: state.form.includeWatercolor,
      includeWatercolorBathy: state.form.includeWatercolorBathy,
      watercolorBrushStyle: state.form.watercolorBrushStyle,
      watercolorEdgeBleed: Number(state.form.watercolorEdgeBleed),
      watercolorPigmentPooling: Number(state.form.watercolorPigmentPooling),
      watercolorPaperGrain: Number(state.form.watercolorPaperGrain),
      distanceMeters: Number(state.form.distance),
    });
  }, [
    mapStyle,
    previewTheme,
    state.form.includeLandcover,
    state.form.includeBuildings,
    state.form.includeWater,
    state.form.includeWaterways,
    state.form.includeParks,
    state.form.includeAeroway,
    state.form.includePlaceNames,
    state.form.placeNameDetail,
    state.form.placeNamesPolitical,
    state.form.placeNamesPeaks,
    state.form.placeNamesParks,
    state.form.placeNamesWater,
    state.form.includePoliticalBoundaries,
    state.form.politicalBoundaryDetail,
    state.form.politicalBoundariesCounty,
    state.form.includeRail,
    state.form.includeRoads,
    state.form.includeRoadPath,
    state.form.roadPathStyle,
    state.form.roadPathThickness,
    state.form.includeRoadMinorLow,
    state.form.includeRoadOutline,
    state.form.artisticRendering,
    state.form.includeTerrain3d,
    state.form.includeHillshade,
    state.form.terrainExaggeration,
    state.form.hillshadeExaggeration,
    state.form.hillshadeDirection,
    state.form.hillshadeMethod,
    state.form.hillshadeShadowColor,
    state.form.hillshadeHighlightColor,
    state.form.includeContours,
    state.form.contourDensity,
    state.form.contourOpacity,
    state.form.contourColor,
    state.form.includeSatelliteLand,
    state.form.satelliteImagerySource,
    state.form.satelliteSeamlessColor,
    state.form.satelliteColorMode,
    state.form.satelliteOpacity,
    state.form.satelliteSimplification,
    state.form.satelliteColorBands,
    state.form.satelliteSaturation,
    state.form.includePapercut,
    state.form.papercutPalette,
    state.form.papercutSteps,
    state.form.papercutSmoothing,
    state.form.papercutShadowDepth,
    state.form.papercutPaperGrain,
    state.form.papercutLowColor,
    state.form.papercutHighColor,
    state.form.includePapercutBathy,
    state.form.papercutBathyAutoFit,
    bathyViewportMaxDepth,
    state.form.papercutBathyPalette,
    state.form.papercutBathySteps,
    state.form.papercutBathySmoothing,
    state.form.papercutBathyShadowDepth,
    state.form.papercutBathyPaperGrain,
    state.form.papercutBathyMinDepth,
    state.form.papercutBathyShallowColor,
    state.form.papercutBathyDeepColor,
    state.form.includeWatercolor,
    state.form.includeWatercolorBathy,
    state.form.watercolorBrushStyle,
    state.form.watercolorEdgeBleed,
    state.form.watercolorPigmentPooling,
    state.form.watercolorPaperGrain,
    state.form.distance,
  ]);

  const displayRoutes = useMemo(() => {
    if (!previewTheme || state.routes.length === 0) {
      return state.routes;
    }
    const previewColor = previewTheme.route?.color?.trim() ?? "";
    const previewOutlineColor = previewTheme.route?.outlineColor?.trim() ?? "";
    if (!previewColor && !previewOutlineColor) {
      return state.routes;
    }
    return state.routes.map((route) => ({
      ...route,
      ...(previewColor ? { color: previewColor } : {}),
      ...(previewOutlineColor
        ? {
            outlineColor: previewOutlineColor,
            outlineEnabled: true,
          }
        : {}),
    }));
  }, [previewTheme, state.routes]);

  const displayMarkers = useMemo(() => {
    if (!previewTheme || state.markers.length === 0) {
      return state.markers;
    }
    return state.markers.map((marker) => ({
      ...marker,
      color: previewTheme.ui.text,
    }));
  }, [previewTheme, state.markers]);

  const dispatchValue = useMemo<PosterDispatchContextValue>(
    () => ({ dispatch }),
    [dispatch],
  );

  const value = useMemo<PosterContextValue>(
    () => ({
      state,
      dispatch,
      selectedTheme,
      effectiveTheme,
      displayTheme,
      mapStyle,
      displayMapStyle,
      displayRoutes,
      displayMarkers,
      previewThemeId,
      setPreviewThemeId,
      isThemeDesignDirty,
      mapRef,
    }),
    [
      state,
      selectedTheme,
      effectiveTheme,
      displayTheme,
      mapStyle,
      displayMapStyle,
      displayRoutes,
      displayMarkers,
      previewThemeId,
      isThemeDesignDirty,
    ],
  );

  return (
    <PosterDispatchContext.Provider value={dispatchValue}>
      <PosterContext.Provider value={value}>{children}</PosterContext.Provider>
    </PosterDispatchContext.Provider>
  );
}

/* ────── Hook ────── */

export function usePosterContext(): PosterContextValue {
  const ctx = useContext(PosterContext);
  if (!ctx) {
    throw new Error("usePosterContext must be used within a PosterProvider");
  }
  return ctx;
}

export function usePosterDispatch(): PosterDispatchContextValue {
  const ctx = useContext(PosterDispatchContext);
  if (!ctx) {
    throw new Error("usePosterDispatch must be used within a PosterProvider");
  }
  return ctx;
}
