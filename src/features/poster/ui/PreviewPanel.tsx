import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { usePosterContext } from "./PosterContext";
import AdUnit from "@/shared/ui/AdUnit";
import { AD_SLOT_SIDEBAR, ADS_SIDEBAR_ENABLED } from "@/core/config";
import { useMapSync } from "@/features/map/application/useMapSync";
import { usePosterViewZoom } from "../application/usePosterViewZoom";
import MapPreview from "@/features/map/ui/MapPreview";
import MarkerOverlay from "@/features/markers/ui/MarkerOverlay";
import RouteOverlay from "@/features/routes/ui/RouteOverlay";
import RouteEndpointsOverlay from "@/features/routes/ui/RouteEndpointsOverlay";
import GradientFades from "./GradientFades";
import PosterTextOverlay from "./PosterTextOverlay";
import GuidesOverlay from "@/features/layout/ui/GuidesOverlay";
import BleedOverlay from "@/features/layout/ui/BleedOverlay";
import MapPrimaryControls, {
  type GuideDisplayMode,
} from "./MapPrimaryControls";
import {
  PlusIcon,
  MinusIcon,
  RotateIcon,
  RotateLeftIcon,
  RotateRightIcon,
} from "@/shared/ui/Icons";
import {
  MAP_BUTTON_ZOOM_DURATION_MS,
  MAP_BUTTON_ZOOM_STEP,
} from "@/features/map/infrastructure";
import {
  DEFAULT_POSTER_WIDTH_CM,
  DEFAULT_POSTER_HEIGHT_CM,
  DEFAULT_DISTANCE_METERS,
  DEFAULT_LAT,
  DEFAULT_LON,
  DEFAULT_CITY,
  DEFAULT_COUNTRY,
} from "@/core/config";
import {
  ensureFont,
  geocodeLocation,
  reverseGeocodeCoordinates,
} from "@/core/services";
import { resolveDisplaySubtitle } from "@/features/location/domain/displaySubtitle";
import {
  createCustomLayoutOption,
  formatLayoutDimensions,
  getLayoutOption,
} from "@/features/layout/infrastructure/layoutRepository";
import {
  computeBleedLayoutMetrics,
  resolveBleedInches,
} from "@/features/layout/domain/bleed";
import { DEFAULT_PRESET_ID } from "@/features/presets/domain/types";

const LOCKED_HINT = "Map is locked to prevent unintended movement.";
const UNLOCK_HINT = `${LOCKED_HINT}\nClick to unlock map editing.`;
const RECENTER_HINT = "Recenter map to the current location";
const COUNTRY_VIEW_ZOOM_LEVEL = 10;
const CONTINENT_VIEW_ZOOM_LEVEL = 6;
const DEFAULT_LOCATION_LABEL =
  "Hanover, Region Hannover, Lower Saxony, Germany";

const DESKTOP_LEFT_PANEL_OCCUPIED_PX = 374; // 18px gap + 356px panel width
const DESKTOP_SHIFT_RIGHT_EDGE_GAP_PX = 16;

interface PreviewPanelProps {
  desktopPanelOpen?: boolean;
}

export default function PreviewPanel({
  desktopPanelOpen = false,
}: PreviewPanelProps) {
  const {
    state,
    dispatch,
    displayTheme,
    displayMapStyle,
    displayRoutes,
    displayMarkers,
    mapRef,
  } = usePosterContext();
  const {
    form,
    selectedLocation,
    userLocation,
    isMarkerEditorActive,
    activeMarkerId,
  } = state;
  const hasVisibleMarkers = form.showCustomMarkers && state.markers.length > 0;
  const {
    mapCenter,
    mapZoom,
    mapMinZoom,
    mapMaxZoom,
    handleMove,
    handleMoveEnd,
    setContainerWidth,
    overzoomScale,
  } = useMapSync(state, dispatch, mapRef);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const ghostCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recenterSeqRef = useRef(0);
  const [isEditing, setIsEditing] = useState(false);
  const [mapBearing, setMapBearing] = useState(state.targetBearing);
  const [isRotationEnabled, setIsRotationEnabled] = useState(false);
  const [isControlPressed, setIsControlPressed] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [desktopPanelShiftX, setDesktopPanelShiftX] = useState(0);

  useEffect(() => {
    setMapBearing(state.targetBearing);
  }, [state.presetLoadSeq, state.targetBearing]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const mediaQuery = window.matchMedia(
      "(max-width: 768px), (hover: none) and (pointer: coarse)",
    );
    const syncViewport = () => setIsMobileViewport(mediaQuery.matches);
    syncViewport();
    mediaQuery.addEventListener("change", syncViewport);

    return () => {
      mediaQuery.removeEventListener("change", syncViewport);
    };
  }, []);

  useEffect(() => {
    const element = frameRef.current;
    if (!element) return;

    const observer = new ResizeObserver(([entry]) => {
      setContainerWidth(entry.contentRect.width);
    });

    observer.observe(element);
    return () => observer.disconnect();
  }, [setContainerWidth]);

  useEffect(() => {
    const family = form.fontFamily.trim();
    if (!family) return;

    void ensureFont(family).catch(() => {
      // Ignore font loading failures; fallback stack remains in place.
    });
  }, [form.fontFamily]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const syncBearing = () => {
      setMapBearing(map.getBearing());
    };

    map.on("rotate", syncBearing);
    return () => {
      map.off("rotate", syncBearing);
    };
  }, [mapRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const syncGhostCanvas = () => {
      const ghost = ghostCanvasRef.current;
      if (!ghost) return;
      const src = map.getCanvas();
      if (!src) return;

      if (ghost.width !== src.width || ghost.height !== src.height) {
        ghost.width = src.width;
        ghost.height = src.height;
      }

      const ctx = ghost.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(src, 0, 0);
    };

    map.on("render", syncGhostCanvas);
    return () => {
      map.off("render", syncGhostCanvas);
    };
  }, [mapRef]);

  useEffect(() => {
    if (!isMarkerEditorActive) {
      return;
    }
    setIsEditing(false);
    setIsRotationEnabled(false);
  }, [isMarkerEditorActive]);

  useEffect(() => {
    if (!isEditing || !isRotationEnabled) {
      setIsControlPressed(false);
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Control" || event.ctrlKey) {
        setIsControlPressed(true);
      }
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Control" || !event.ctrlKey) {
        setIsControlPressed(false);
      }
    };
    const handleWindowBlur = () => {
      setIsControlPressed(false);
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", handleWindowBlur);
    };
  }, [isEditing, isRotationEnabled]);

  const widthCm = Number(form.width) || DEFAULT_POSTER_WIDTH_CM;
  const heightCm = Number(form.height) || DEFAULT_POSTER_HEIGHT_CM;
  const aspect = widthCm / heightCm;
  const bleedInches = resolveBleedInches(state.userDefaults);
  const bleedMetrics = computeBleedLayoutMetrics(widthCm, heightCm, bleedInches);
  const isBleedPreviewActive =
    state.showBleedPreview && bleedMetrics.bleedInches > 0;
  const formLat = Number(form.latitude) || 0;
  const formLon = Number(form.longitude) || 0;
  const layoutOption =
    getLayoutOption(form.layout) ??
    createCustomLayoutOption(widthCm, heightCm, form.customSizeUnit);
  const layoutLabel = `${layoutOption.name} (${formatLayoutDimensions(layoutOption)})`;
  const isCityCountryView = mapZoom >= COUNTRY_VIEW_ZOOM_LEVEL;
  const isCountryContinentView =
    mapZoom >= CONTINENT_VIEW_ZOOM_LEVEL && mapZoom < COUNTRY_VIEW_ZOOM_LEVEL;
  const cityLabel = isCityCountryView
    ? form.displayCity || form.location || "Hanover"
    : isCountryContinentView
      ? form.displayCountry || "Germany"
      : form.displayContinent || "Earth";
  const countryLabel = isCityCountryView
    ? form.displayCountry || "Germany"
    : isCountryContinentView
      ? form.displayContinent || "Europe"
      : "Earth";

  const {
    viewZoom,
    viewPanX,
    viewPanY,
    isViewZoomed,
    isViewPanning,
    isViewTransitioning,
    resetViewZoom,
  } = usePosterViewZoom({
    viewportRef,
    frameRef,
    enabled: !isEditing,
    resetKey: state.presetLoadSeq,
    aspectKey: aspect,
  });

  useEffect(() => {
    const computeShift = () => {
      if (!desktopPanelOpen || isMobileViewport) {
        setDesktopPanelShiftX(0);
        return;
      }
      const viewportEl = viewportRef.current;
      const frameEl = frameRef.current;
      if (!viewportEl || !frameEl) {
        setDesktopPanelShiftX(0);
        return;
      }
      const viewportWidth = viewportEl.clientWidth;
      const frameWidth = frameEl.offsetWidth;
      if (viewportWidth <= 0 || frameWidth <= 0) {
        setDesktopPanelShiftX(0);
        return;
      }
      const effectiveHalfWidth =
        (frameWidth / 2) *
        (isBleedPreviewActive ? 1 + 2 * bleedMetrics.bleedRatioX : 1);
      const naturalMargin = viewportWidth / 2 - effectiveHalfWidth;
      const maxRightShift = Math.max(
        0,
        naturalMargin - DESKTOP_SHIFT_RIGHT_EDGE_GAP_PX,
      );
      const idealCenterShift = DESKTOP_LEFT_PANEL_OCCUPIED_PX / 2;
      setDesktopPanelShiftX(Math.round(Math.min(idealCenterShift, maxRightShift)));
    };

    computeShift();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", computeShift);
      return () => window.removeEventListener("resize", computeShift);
    }

    const observer = new ResizeObserver(computeShift);
    if (viewportRef.current) observer.observe(viewportRef.current);
    if (frameRef.current) observer.observe(frameRef.current);
    return () => observer.disconnect();
  }, [
    desktopPanelOpen,
    isMobileViewport,
    isBleedPreviewActive,
    bleedMetrics.bleedRatioX,
    aspect,
  ]);

  const handleStartEditing = useCallback(() => {
    resetViewZoom(false);
    setIsEditing(true);
    const map = mapRef.current;
    if (map) {
      setMapBearing(map.getBearing());
    }
  }, [mapRef, resetViewZoom]);

  const handleResetViewZoom = useCallback(() => {
    resetViewZoom(true);
  }, [resetViewZoom]);

  const handleFinishEditing = useCallback(() => {
    setIsEditing(false);
    setIsRotationEnabled(false);
  }, []);

  const handleToggleRotation = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      if (isRotationEnabled && (event.ctrlKey || isControlPressed)) {
        const map = mapRef.current;
        if (map) {
          map.easeTo({
            bearing: 0,
            pitch: 0,
            duration: MAP_BUTTON_ZOOM_DURATION_MS,
          });
        }
        setMapBearing(0);
        return;
      }
      setIsRotationEnabled((prev) => !prev);
    },
    [isControlPressed, isRotationEnabled, mapRef],
  );

  const handleRotationContextMenu = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      if (isRotationEnabled && (event.ctrlKey || isControlPressed)) {
        event.preventDefault();
        const map = mapRef.current;
        if (map) {
          map.easeTo({
            bearing: 0,
            pitch: 0,
            duration: MAP_BUTTON_ZOOM_DURATION_MS,
          });
        }
        setMapBearing(0);
      }
    },
    [isControlPressed, isRotationEnabled, mapRef],
  );

  const handleZoomIn = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const nextZoom = Math.min(map.getZoom() + MAP_BUTTON_ZOOM_STEP, mapMaxZoom);
    if (Math.abs(nextZoom - map.getZoom()) < 0.0001) return;

    map.zoomTo(nextZoom, { duration: MAP_BUTTON_ZOOM_DURATION_MS });
  }, [mapRef, mapMaxZoom]);

  const handleZoomOut = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const nextZoom = Math.max(map.getZoom() - MAP_BUTTON_ZOOM_STEP, mapMinZoom);
    if (Math.abs(nextZoom - map.getZoom()) < 0.0001) return;

    map.zoomTo(nextZoom, { duration: MAP_BUTTON_ZOOM_DURATION_MS });
  }, [mapRef, mapMinZoom]);

  const handleZoomSliderChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const map = mapRef.current;
      if (!map) return;
      const nextZoom = Number(event.target.value);
      if (!Number.isFinite(nextZoom)) return;
      map.zoomTo(nextZoom, { duration: MAP_BUTTON_ZOOM_DURATION_MS });
    },
    [mapRef],
  );

  const handleRotationSliderChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const map = mapRef.current;
      if (!map) return;
      const nextBearing = Number(event.target.value);
      if (!Number.isFinite(nextBearing)) return;
      setMapBearing(nextBearing);
      map.rotateTo(nextBearing, { duration: MAP_BUTTON_ZOOM_DURATION_MS });
    },
    [mapRef],
  );

  const handleRotateBy = useCallback(
    (deltaDeg: number) => {
      const map = mapRef.current;
      if (!map) return;
      const current = map.getBearing();
      const nextBearing = Math.max(-180, Math.min(180, current + deltaDeg));
      setMapBearing(nextBearing);
      map.rotateTo(nextBearing, { duration: MAP_BUTTON_ZOOM_DURATION_MS });
    },
    [mapRef],
  );

  const handleRotate90Clockwise = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    const current = map.getBearing();
    // In MapLibre, decreasing camera bearing by 90° rotates the map 90° clockwise on screen.
    const rawTarget = current - 90;
    const normalized = ((((rawTarget + 180) % 360) + 360) % 360) - 180;
    const nextBearing = Math.abs(normalized) < 0.001 ? 0 : normalized;
    setMapBearing(nextBearing);
    map.rotateTo(rawTarget, { duration: MAP_BUTTON_ZOOM_DURATION_MS });
  }, [mapRef]);

  const handleRecenter = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const seq = ++recenterSeqRef.current;
    map.stop();
    map.jumpTo({
      bearing: 0,
      pitch: 0,
    });
    setMapBearing(0);

    const activePresetForm = state.activePresetId
      ? state.presets.find((p) => p.id === state.activePresetId)?.snapshot.form
      : undefined;
    const defaultPresetForm = state.presets.find(
      (p) => p.id === DEFAULT_PRESET_ID,
    )?.snapshot.form;

    const locationQuery = form.location.trim();

    const applyFallbackTarget = () => {
      const activeLat = Number(activePresetForm?.latitude);
      const activeLon = Number(activePresetForm?.longitude);
      const hasActivePresetTarget =
        activePresetForm &&
        Number.isFinite(activeLat) &&
        Number.isFinite(activeLon);

      const defaultPresetLat = Number(defaultPresetForm?.latitude);
      const defaultPresetLon = Number(defaultPresetForm?.longitude);
      const hasDefaultPresetTarget =
        defaultPresetForm &&
        Number.isFinite(defaultPresetLat) &&
        Number.isFinite(defaultPresetLon);

      const target =
        selectedLocation ||
        (hasActivePresetTarget
          ? {
              id: "active-preset",
              label: activePresetForm.location || DEFAULT_LOCATION_LABEL,
              city: activePresetForm.displayCity,
              country: activePresetForm.displayCountry,
              continent: activePresetForm.displayContinent || "Europe",
              lat: activeLat,
              lon: activeLon,
            }
          : null) ||
        userLocation ||
        (hasDefaultPresetTarget
          ? {
              id: "default-preset",
              label: defaultPresetForm.location || DEFAULT_LOCATION_LABEL,
              city: defaultPresetForm.displayCity,
              country: defaultPresetForm.displayCountry,
              continent: defaultPresetForm.displayContinent || "Europe",
              lat: defaultPresetLat,
              lon: defaultPresetLon,
            }
          : {
              id: "fallback:hanover",
              label: DEFAULT_LOCATION_LABEL,
              city: DEFAULT_CITY,
              country: DEFAULT_COUNTRY,
              continent: "Europe",
              lat: DEFAULT_LAT,
              lon: DEFAULT_LON,
            });

      const city = String(target.city ?? "").trim();
      const country = String(target.country ?? "").trim();
      const continent = String(target.continent ?? "").trim();
      const label = String(target.label ?? "").trim() || DEFAULT_LOCATION_LABEL;

      const applyTarget = (
        nextCity: string,
        nextCountry: string,
        nextContinent: string,
        nextLabel: string,
      ) => {
        dispatch({
          type: "SET_FORM_FIELDS",
          resetDisplayNameOverrides: true,
          selectedLocation: {
            id: target.id,
            label: nextLabel,
            city: nextCity,
            country: nextCountry,
            continent: nextContinent,
            lat: target.lat,
            lon: target.lon,
          },
          fields: {
            location: nextLabel,
            latitude: target.lat.toFixed(6),
            longitude: target.lon.toFixed(6),
            distance: String(DEFAULT_DISTANCE_METERS),
            displayCity: nextCity,
            displayCountry: nextCountry,
            displayContinent: nextContinent,
          },
        });
      };

      if (city && country) {
        applyTarget(city, country, continent || "Europe", label);
        return;
      }

      applyTarget(DEFAULT_CITY, DEFAULT_COUNTRY, "Europe", label);

      void reverseGeocodeCoordinates(target.lat, target.lon)
        .then((resolved) => {
          if (seq !== recenterSeqRef.current) return;
          dispatch({ type: "SET_USER_LOCATION", location: resolved });
          dispatch({
            type: "SET_FORM_FIELDS",
            resetDisplayNameOverrides: true,
            fields: {
              displayCity: String(resolved.city ?? "").trim() || DEFAULT_CITY,
              displayCountry:
                String(resolved.country ?? "").trim() || DEFAULT_COUNTRY,
              displayContinent:
                String(resolved.continent ?? "").trim() || "Europe",
            },
          });
        })
        .catch(() => {
          // fallback names already applied above — nothing more to do.
        });
    };

    if (!locationQuery) {
      applyFallbackTarget();
      return;
    }

    const applyResolvedForLocationField = (resolved: {
      id: string;
      label: string;
      city: string;
      country: string;
      state?: string;
      continent?: string;
      lat: number;
      lon: number;
    }) => {
      const resolvedSubtitle = resolveDisplaySubtitle(resolved);
      const keepExistingDisplayNames = Boolean(
        form.displayCity.trim() && form.displayCountry.trim(),
      );
      dispatch({
        type: "SET_FORM_FIELDS",
        selectedLocation: {
          ...resolved,
          label: locationQuery,
        },
        fields: {
          latitude: resolved.lat.toFixed(6),
          longitude: resolved.lon.toFixed(6),
          distance: String(DEFAULT_DISTANCE_METERS),
          ...(keepExistingDisplayNames
            ? {}
            : {
                displayCity:
                  form.displayCity.trim() ||
                  String(resolved.city ?? "").trim() ||
                  DEFAULT_CITY,
                displayCountry:
                  form.displayCountry.trim() ||
                  resolvedSubtitle ||
                  DEFAULT_COUNTRY,
                displayContinent:
                  form.displayContinent.trim() ||
                  String(resolved.continent ?? "").trim() ||
                  "Europe",
              }),
        },
      });
    };

    if (
      selectedLocation &&
      selectedLocation.label.trim().toLowerCase() ===
        locationQuery.toLowerCase()
    ) {
      applyResolvedForLocationField(selectedLocation);
      return;
    }

    void geocodeLocation(locationQuery)
      .then((resolved) => {
        if (seq !== recenterSeqRef.current) return;
        applyResolvedForLocationField(resolved);
      })
      .catch(() => {
        if (seq !== recenterSeqRef.current) return;
        applyFallbackTarget();
      });
  }, [
    mapRef,
    form.location,
    form.displayCity,
    form.displayCountry,
    form.displayContinent,
    selectedLocation,
    userLocation,
    state.activePresetId,
    state.presets,
    dispatch,
  ]);

  const guideMode: GuideDisplayMode =
    !state.showGuides && !state.showCenterGuides
      ? "off"
      : state.showGuides && !state.showCenterGuides
        ? "layout"
        : "layout_and_center";

  const handleCycleGuideMode = useCallback(() => {
    dispatch({ type: "CYCLE_GUIDE_MODE" });
  }, [dispatch]);

  const handleToggleBleedPreview = useCallback(() => {
    dispatch({ type: "TOGGLE_BLEED_PREVIEW" });
  }, [dispatch]);

  const handleMarkerPositionChange = useCallback(
    (markerId: string, lat: number, lon: number) => {
      dispatch({
        type: "UPDATE_MARKER",
        markerId,
        changes: { lat, lon },
      });
    },
    [dispatch],
  );

  const handleMarkerActiveChange = useCallback(
    (markerId: string | null) => {
      dispatch({ type: "SET_ACTIVE_MARKER", markerId });
    },
    [dispatch],
  );

  const handleMarkerDoubleClick = useCallback(
    (markerId: string) => {
      dispatch({ type: "SET_ACTIVE_MARKER", markerId });
      dispatch({ type: "SET_MARKER_EDITOR_ACTIVE", active: true });
    },
    [dispatch],
  );

  const handleMarkerSizeChange = useCallback(
    (markerId: string, size: number) => {
      dispatch({
        type: "UPDATE_MARKER",
        markerId,
        changes: { size },
      });
    },
    [dispatch],
  );

  return (
    <section className="preview-panel">
      <div
        ref={viewportRef}
        className={`poster-viewport${
          !isEditing && isViewZoomed ? " is-view-zoomed" : ""
        }${isViewPanning ? " is-view-panning" : ""}`}
        style={
          {
            "--desktop-panel-shift-x": `${desktopPanelShiftX}px`,
          } as CSSProperties
        }
      >
        {/* Desktop ghost layer: canvas clone of the main map at reduced opacity */}
        <div className="poster-ghost-layer" aria-hidden="true">
          <canvas
            ref={ghostCanvasRef}
            className="poster-ghost-canvas"
          />
        </div>
        <div className="desktop-layout-label" aria-hidden="true">
          {layoutLabel}
        </div>
        <div
          ref={frameRef}
          className={`poster-frame${
            isBleedPreviewActive ? " is-bleed-preview" : ""
          }${!isEditing && isViewZoomed ? " is-view-zoomed" : ""}`}
          style={
            {
              "--poster-aspect": `${aspect}`,
              "--poster-bg": displayTheme.ui.bg,
              "--bleed-bottom-pct": isBleedPreviewActive
                ? `${bleedMetrics.bleedPercentY}%`
                : "0%",
              "--bleed-scale-x": isBleedPreviewActive
                ? `${1 + 2 * bleedMetrics.bleedRatioX}`
                : "1",
              "--bleed-scale-y": isBleedPreviewActive
                ? `${1 + 2 * bleedMetrics.bleedRatioY}`
                : "1",
              "--bleed-ratio-x": isBleedPreviewActive
                ? `${bleedMetrics.bleedRatioX}`
                : "0",
              "--bleed-ratio-y": isBleedPreviewActive
                ? `${bleedMetrics.bleedRatioY}`
                : "0",
            } as CSSProperties
          }
        >
          <div
            className={`poster-zoom-surface${
              isBleedPreviewActive ? " is-bleed-preview" : ""
            }${isViewTransitioning ? " is-transitioning" : ""}`}
            style={
              isViewZoomed || isViewTransitioning
                ? {
                    transform: `translate3d(${viewPanX}px, ${viewPanY}px, 0) scale(${viewZoom})`,
                  }
                : undefined
            }
          >
            <div
              className={`poster-map-stage${isBleedPreviewActive ? " is-bleed-active" : ""}`}
              style={
                isBleedPreviewActive
                  ? {
                      left: `${-bleedMetrics.bleedPercentX}%`,
                      top: `${-bleedMetrics.bleedPercentY}%`,
                      width: `${100 + 2 * bleedMetrics.bleedPercentX}%`,
                      height: `${100 + 2 * bleedMetrics.bleedPercentY}%`,
                    }
                  : { inset: 0 }
              }
            >
              <MapPreview
                style={displayMapStyle}
                center={mapCenter}
                zoom={mapZoom}
                bearing={state.targetBearing}
                pitch={state.targetPitch}
                presetLoadSeq={state.presetLoadSeq}
                mapRef={mapRef}
                interactive={isEditing && !isMarkerEditorActive}
                allowRotation={isEditing && isRotationEnabled}
                minZoom={mapMinZoom}
                maxZoom={mapMaxZoom}
                overzoomScale={overzoomScale}
                onMove={handleMove}
                onMoveEnd={handleMoveEnd}
              />
              {form.showMarkers ? (
                <GradientFades
                  color={displayTheme.ui.bg}
                  gradients={form.overlayGradients}
                  bleedRatioY={
                    isBleedPreviewActive ? bleedMetrics.bleedRatioY : 0
                  }
                />
              ) : null}
              <RouteOverlay
                routes={displayRoutes}
                mapRef={mapRef}
                visible={form.showRoutes}
                overzoomScale={overzoomScale}
                viewZoom={viewZoom}
              />
              <RouteEndpointsOverlay
                routes={displayRoutes}
                customIcons={state.customMarkerIcons}
                mapRef={mapRef}
                visible={form.showRoutes}
                overzoomScale={overzoomScale}
              />
              {hasVisibleMarkers ? (
                <MarkerOverlay
                  markers={displayMarkers}
                  customIcons={state.customMarkerIcons}
                  mapRef={mapRef}
                  isMarkerEditMode={isMarkerEditorActive}
                  activeMarkerId={activeMarkerId}
                  onActiveMarkerChange={handleMarkerActiveChange}
                  onMarkerDoubleClick={!isEditing ? handleMarkerDoubleClick : undefined}
                  onMarkerPositionChange={handleMarkerPositionChange}
                  onMarkerSizeChange={handleMarkerSizeChange}
                  overzoomScale={overzoomScale}
                />
              ) : null}
            </div>
            {isBleedPreviewActive ? (
              <BleedOverlay metrics={bleedMetrics} />
            ) : null}
            <PosterTextOverlay
              city={cityLabel}
              country={countryLabel}
              lat={formLat}
              lon={formLon}
              fontFamily={form.fontFamily}
              textColor={displayTheme.ui.text}
              landColor={displayTheme.map.land}
              showPosterText={form.showPosterText}
              includeCredits={form.includeCredits}
              showOverlay={form.showMarkers}
            />
            <GuidesOverlay
              guides={state.guides}
              visible={state.showGuides}
              showCenter={state.showCenterGuides}
              widthCm={widthCm}
              heightCm={heightCm}
              unit={form.customSizeUnit ?? "in"}
            />
          </div>

          <div className="map-controls" aria-label="Map controls">
            {!isEditing ? (
              <>
                <div className="map-control-group">
                  <MapPrimaryControls
                    isMapEditing={false}
                    isMarkerEditorActive={isMarkerEditorActive}
                    guideMode={guideMode}
                    showBleedPreview={state.showBleedPreview}
                    bleedInches={bleedInches}
                    recenterHint={RECENTER_HINT}
                    unlockHint={UNLOCK_HINT}
                    onCycleGuideMode={handleCycleGuideMode}
                    onToggleBleedPreview={handleToggleBleedPreview}
                    onRecenter={handleRecenter}
                    onStartEditing={handleStartEditing}
                    onFinishEditing={handleFinishEditing}
                    viewZoom={viewZoom}
                    onResetViewZoom={handleResetViewZoom}
                  />
                </div>
              </>
            ) : (
              <>
                <div className="map-control-group">
                  <MapPrimaryControls
                    isMapEditing
                    isMarkerEditorActive={isMarkerEditorActive}
                    guideMode={guideMode}
                    showBleedPreview={state.showBleedPreview}
                    bleedInches={bleedInches}
                    recenterHint={RECENTER_HINT}
                    unlockHint={UNLOCK_HINT}
                    onCycleGuideMode={handleCycleGuideMode}
                    onToggleBleedPreview={handleToggleBleedPreview}
                    onRecenter={handleRecenter}
                    onStartEditing={handleStartEditing}
                    onFinishEditing={handleFinishEditing}
                  />
                  {isMobileViewport ? (
                    <>
                      <button
                        type="button"
                        className="map-control-btn"
                        onClick={handleRotate90Clockwise}
                        title="Rotate map 90 degrees clockwise"
                      >
                        <RotateRightIcon />
                        <span>Rotate 90&deg;</span>
                      </button>
                      <button
                        type="button"
                        className={`map-control-btn${isRotationEnabled ? " is-active" : ""}`}
                        onClick={handleToggleRotation}
                        onContextMenu={handleRotationContextMenu}
                        title={
                          isRotationEnabled && isControlPressed
                            ? "Reset rotation and tilt to 0°"
                            : isRotationEnabled
                              ? "Disable rotation (hold Ctrl to reset rotation and tilt)"
                              : "Enable rotation"
                        }
                      >
                        <RotateIcon />
                        <span>
                          {isRotationEnabled && isControlPressed
                            ? "Reset Rotation"
                            : isRotationEnabled
                              ? "Disable Rotation"
                              : "Enable Rotation"}
                        </span>
                      </button>
                    </>
                  ) : null}
                </div>
                {!isMobileViewport ? (
                  <div className="map-control-group">
                    <button
                      type="button"
                      className="map-control-btn"
                      onClick={handleRotate90Clockwise}
                      title="Rotate map 90 degrees clockwise"
                    >
                      <RotateRightIcon />
                      <span>Rotate 90&deg;</span>
                    </button>
                    <button
                      type="button"
                      className={`map-control-btn${isRotationEnabled ? " is-active" : ""}`}
                      onClick={handleToggleRotation}
                      onContextMenu={handleRotationContextMenu}
                      title={
                        isRotationEnabled && isControlPressed
                          ? "Reset rotation and tilt to 0°"
                          : isRotationEnabled
                            ? "Disable rotation (hold Ctrl to reset rotation and tilt)"
                            : "Enable rotation"
                      }
                    >
                      <RotateIcon />
                      <span>
                        {isRotationEnabled && isControlPressed
                          ? "Reset Rotation"
                          : isRotationEnabled
                            ? "Disable Rotation"
                            : "Enable Rotation"}
                      </span>
                    </button>
                  </div>
                ) : null}
                {!isMobileViewport ? (
                  <div className="map-control-group map-control-slider-row">
                    <button
                      type="button"
                      className="map-control-btn"
                      onClick={handleZoomOut}
                      title="Zoom out"
                    >
                      <MinusIcon />
                    </button>
                    <input
                      className="map-control-slider"
                      type="range"
                      min={mapMinZoom}
                      max={mapMaxZoom}
                      step={0.1}
                      value={mapZoom}
                      onChange={handleZoomSliderChange}
                      aria-label="Zoom level"
                    />
                    <button
                      type="button"
                      className="map-control-btn"
                      onClick={handleZoomIn}
                      title="Zoom in"
                    >
                      <PlusIcon />
                    </button>
                  </div>
                ) : null}
                {!isMobileViewport && isRotationEnabled ? (
                  <div className="map-control-group map-control-slider-row">
                    <button
                      type="button"
                      className="map-control-btn"
                      onClick={() => handleRotateBy(-15)}
                      title="Rotate left 15 degrees"
                    >
                      <RotateLeftIcon />
                    </button>
                    <input
                      className="map-control-slider"
                      type="range"
                      min={-180}
                      max={180}
                      step={15}
                      value={Math.round(mapBearing / 15) * 15}
                      onChange={handleRotationSliderChange}
                      aria-label="Rotation angle"
                    />
                    <button
                      type="button"
                      className="map-control-btn"
                      onClick={() => handleRotateBy(15)}
                      title="Rotate right 15 degrees"
                    >
                      <RotateRightIcon />
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>

      {ADS_SIDEBAR_ENABLED ? (
        <div className="desktop-right-panel">
          <AdUnit
            slot={AD_SLOT_SIDEBAR}
            enabled={ADS_SIDEBAR_ENABLED}
            className="sidebar-ad-slot"
          />
        </div>
      ) : null}
    </section>
  );
}
