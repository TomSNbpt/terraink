import { useCallback, useMemo } from "react";
import { usePosterContext } from "@/features/poster/ui/PosterContext";
import { localStorageCache } from "@/core/cache/localStorageCache";
import type { ExportFormat } from "@/features/export/domain/types";
import { captureMapAsCanvas } from "@/features/export/infrastructure/mapExporter";
import { compositeExport } from "@/features/poster/infrastructure/renderer";
import { resolveCanvasSize } from "@/features/poster/infrastructure/renderer/canvas";
import { getAllMarkerIcons } from "@/features/markers/infrastructure/iconRegistry";
import { ensureFont } from "@/core/services";
import {
  createPngBlob,
  createPdfBlobFromCanvas,
  createLayeredSvgBlobFromMap,
  createVectorSvgBlobFromMap,
  createPosterFilename,
  triggerDownloadBlob,
} from "@/core/services";
import {
  DEFAULT_POSTER_WIDTH_CM,
  DEFAULT_POSTER_HEIGHT_CM,
} from "@/core/config";
import {
  computeBleedLayoutMetrics,
  computeExportTrimRect,
  resolveBleedInches,
} from "@/features/layout/domain/bleed";
import { trackEvent, setUserProperty } from "@/core/services";
import {
  computeElevationProfileData,
  selectPrimaryElevationRoute,
  type ElevationProfileData,
} from "@/features/poster/domain/elevationProfile";
import { resolveSegmentsWithElevation } from "@/features/routes/infrastructure/demElevation";

const EXPORT_COUNT_STORAGE_KEY = "terraink.poster.count";

export type SupportPromptVariant = "follow";

export interface SupportPromptState {
  posterNumber: number;
  variant: SupportPromptVariant;
}

export const SUPPORT_PROMPT_EVENT = "terraink:support-prompt";

// Use a 1-year TTL so the export count persists across sessions.
const EXPORT_COUNT_TTL_MS = 365 * 24 * 60 * 60 * 1000;

// Report time-to-first-export once per session (not per export).
let firstExportTimed = false;

// Timestamp of the last export this session, for measuring the gap between
// exports. Stays null until the first export, so the param is omitted then.
let lastExportAt: number | null = null;

/**
 * Fires the analytics for a successful export: the poster_exported event,
 * the once-per-session time-to-first-export, and the lifetime_export_count
 * user property (the current total, not a per-event log entry).
 */
function reportExportSuccess(
  nextCount: number,
  exportParams: Record<string, string | number | boolean>,
): void {
  trackEvent("poster_exported", exportParams);

  if (!firstExportTimed) {
    firstExportTimed = true;
    trackEvent("time_to_first_export", {
      seconds_to_first_export: Math.round(
        (Date.now() - performance.timeOrigin) / 1000,
      ),
    });
  }

  lastExportAt = Date.now();
  setUserProperty("lifetime_export_count", nextCount);
}

function readPosterExportCount(): number {
  const stored = localStorageCache.read<number>(
    EXPORT_COUNT_STORAGE_KEY,
    EXPORT_COUNT_TTL_MS,
  );
  if (typeof stored === "number" && Number.isFinite(stored) && stored >= 0) {
    return Math.floor(stored);
  }
  return 0;
}

function writePosterExportCount(nextCount: number): void {
  localStorageCache.write(EXPORT_COUNT_STORAGE_KEY, nextCount);
}

/**
 * Provides handlers for exporting the live poster preview as PNG or PDF.
 *
 * Flow:
 * 1. Resize MapLibre container to full export resolution.
 * 2. Wait for tiles at new resolution.
 * 3. Snapshot the WebGL canvas.
 * 4. Composite fades + text onto the snapshot.
 * 5. Download.
 */
export function useExport() {
  const { state, dispatch, effectiveTheme, mapRef } = usePosterContext();
  const { form } = state;
  const hasVisibleMarkers = form.showCustomMarkers && state.markers.length > 0;
  const visibleRoutes = useMemo(
    () =>
      form.showRoutes
        ? state.routes.filter((route) => route.visible)
        : [],
    [form.showRoutes, state.routes],
  );
  const hasVisibleOverlays = hasVisibleMarkers || visibleRoutes.length > 0;

  const registerSuccessfulExport = useCallback((nextCount: number) => {
    writePosterExportCount(nextCount);

    // Prompt cadence: follow on the first download and every 5th after → 1, 6, 11, …
    // Donate lives in the header; ad interstitials are handled by Google's
    // vignette/Offerwall, not a custom modal.
    let variant: SupportPromptVariant | null = null;
    if ((nextCount - 1) % 5 === 0) variant = "follow";

    if (variant) {
      window.dispatchEvent(
        new CustomEvent(SUPPORT_PROMPT_EVENT, {
          detail: { posterNumber: nextCount, variant },
        }),
      );
    }
  }, []);

  const exportPoster = useCallback(
    async (format: ExportFormat) => {
      const map = mapRef.current;
      if (!map) {
        dispatch({ type: "SET_ERROR", error: "Map is not ready." });
        return;
      }

      dispatch({ type: "SET_EXPORT_STATUS", exporting: true });

      try {
        // Ensure fonts are loaded before compositing text or elevation labels
        const fontsToLoad = new Set<string>();
        if (form.posterTextMode === "custom") {
          for (const box of state.textBoxes) {
            if (box.visible) {
              fontsToLoad.add(box.fontFamily.trim() || "Open Sans");
            }
          }
        } else if (form.showPosterText) {
          fontsToLoad.add(form.fontFamily.trim() || "Open Sans");
        }
        if (form.elevationProfile.enabled) {
          fontsToLoad.add(form.fontFamily.trim() || "Open Sans");
        }
        if (fontsToLoad.size > 0) {
          await Promise.all(
            Array.from(fontsToLoad).map((family) => ensureFont(family)),
          );
        }

        // Resolve GPX/DEM elevation data before exporting when profile is active
        const elevationPrimaryRoute = form.elevationProfile.enabled
          ? selectPrimaryElevationRoute(state.routes)
          : null;
        let elevationProfileData: ElevationProfileData | null = null;
        if (elevationPrimaryRoute) {
          try {
            const resolvedEle = await Promise.race([
              resolveSegmentsWithElevation(elevationPrimaryRoute.segments),
              new Promise<null>((resolve) =>
                window.setTimeout(() => resolve(null), 12_000),
              ),
            ]);
            if (resolvedEle) {
              elevationProfileData = computeElevationProfileData(
                resolvedEle.segments,
                form.elevationProfile.unit,
                resolvedEle.source,
                form.elevationProfile.gainOverride,
              );
            }
          } catch {
            // Proceed with export even if DEM elevation lookup fails transiently.
          }
        }

        const widthCm = Number(form.width) || DEFAULT_POSTER_WIDTH_CM;
        const heightCm = Number(form.height) || DEFAULT_POSTER_HEIGHT_CM;
        const dpi = 300;
        const bleedInches = resolveBleedInches(state.userDefaults);
        const bleedMetrics = computeBleedLayoutMetrics(
          widthCm,
          heightCm,
          bleedInches,
        );
        const isBleedPreviewActive =
          state.showBleedPreview && bleedMetrics.bleedInches > 0;

        // Aggregate, non-personal export data. Use only the structured city /
        // country — never raw input (form.location) or coordinates.
        const nextCount = readPosterExportCount() + 1;
        const secondsBetweenExports =
          lastExportAt !== null
            ? Math.round((Date.now() - lastExportAt) / 1000)
            : null;
        const exportParams = {
          format,
          poster_city: form.displayCity.trim() || "unknown",
          poster_country: form.displayCountry.trim() || "unknown",
          theme: form.theme,
          poster_size: `${widthCm}x${heightCm}`,
          font: form.fontFamily.trim() || "default",
          has_markers: hasVisibleMarkers,
          has_routes: visibleRoutes.length > 0,
          export_number: nextCount,
          ...(secondsBetweenExports !== null
            ? { seconds_between_exports: secondsBetweenExports }
            : {}),
        };

        const size = resolveCanvasSize(
          bleedMetrics.totalWidthInches,
          bleedMetrics.totalHeightInches,
        );
        const trimRect = computeExportTrimRect(
          size.width,
          size.height,
          bleedMetrics,
        );
        const bleedOptions = {
          bleedRatioX: bleedMetrics.bleedRatioX,
          bleedRatioY: bleedMetrics.bleedRatioY,
          isBleedPreviewActive,
        };

        const lat = Number(form.latitude) || 0;
        const lon = Number(form.longitude) || 0;

        if (format === "rsvg" || format === "svg") {
          const buildSvg =
            format === "svg"
              ? createVectorSvgBlobFromMap
              : createLayeredSvgBlobFromMap;
          const svgBlob = await buildSvg({
            map,
            exportWidth: size.width,
            exportHeight: size.height,
            theme: effectiveTheme,
            center: { lat, lon },
            displayCity: form.displayCity || form.location || "",
            displayCountry: form.displayCountry || "",
            fontFamily: form.fontFamily.trim(),
            posterTextMode: form.posterTextMode,
            textBoxes: state.textBoxes,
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
            showOverlay: form.showMarkers,
            overlayGradients: form.overlayGradients,
            elevationProfile: form.elevationProfile,
            elevationProfileData,
            elevationPrimaryRoute,
            includeCredits: form.includeCredits,
            markers: hasVisibleMarkers ? state.markers : [],
            markerIcons: hasVisibleOverlays
              ? getAllMarkerIcons(state.customMarkerIcons)
              : [],
            routes: visibleRoutes,
            trimRect,
            bleedOptions,
          });
          const svgFilename = createPosterFilename(
            form.displayCity || form.location,
            form.theme,
            "svg",
          );
          await triggerDownloadBlob(svgBlob, svgFilename);
          reportExportSuccess(nextCount, exportParams);
          registerSuccessfulExport(nextCount);
          dispatch({ type: "SET_EXPORT_STATUS", exporting: false });
          return;
        }

        // 1. Capture map at full export resolution
        const exportMarkers = hasVisibleMarkers ? state.markers : [];
        const hasActiveOverlayGradients =
          Boolean(form.showMarkers) &&
          ((form.overlayGradients.top.enabled &&
            form.overlayGradients.top.end > form.overlayGradients.top.start) ||
            (form.overlayGradients.bottom.enabled &&
              form.overlayGradients.bottom.end >
                form.overlayGradients.bottom.start));
        const {
          canvas: mapCanvas,
          markerProjection,
          markerScaleX,
          markerScaleY,
          markerSizeScale,
          projectPoint,
          routesRenderedInMap,
          routesOverlayCanvas,
        } = await captureMapAsCanvas(
          map,
          size.width,
          size.height,
          bleedOptions,
          {
            routes: visibleRoutes,
            markers: exportMarkers,
            distanceUnit: form.elevationProfile.unit,
            excludeRoutesFromMap: hasActiveOverlayGradients,
          },
        );

        // 2. Composite fades + routes + markers + text + elevation profile
        const { canvas } = await compositeExport(mapCanvas, {
          theme: effectiveTheme,
          center: { lat, lon },
          widthInches: bleedMetrics.totalWidthInches,
          heightInches: bleedMetrics.totalHeightInches,
          displayCity: form.displayCity || form.location || "",
          displayCountry: form.displayCountry || "",
          fontFamily: form.fontFamily.trim(),
          posterTextMode: form.posterTextMode,
          textBoxes: state.textBoxes,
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
          showOverlay: form.showMarkers,
          overlayGradients: form.overlayGradients,
          elevationProfile: form.elevationProfile,
          elevationProfileData,
          elevationPrimaryRoute,
          includeCredits: form.includeCredits,
          markers: exportMarkers,
          markerIcons: hasVisibleOverlays
            ? getAllMarkerIcons(state.customMarkerIcons)
            : [],
          markerProjection: hasVisibleOverlays ? markerProjection : undefined,
          markerScaleX: hasVisibleOverlays ? markerScaleX : undefined,
          markerScaleY: hasVisibleOverlays ? markerScaleY : undefined,
          markerSizeScale: hasVisibleOverlays ? markerSizeScale : undefined,
          projectPoint: hasVisibleOverlays ? projectPoint : undefined,
          routes: visibleRoutes,
          routesRenderedInMap,
          routesOverlayCanvas,
          trimRect,
        });

        // 3. Download
        const filename = createPosterFilename(
          form.displayCity || form.location,
          form.theme,
          format,
        );

        if (format === "pdf") {
          const pdfBlob = createPdfBlobFromCanvas(canvas, {
            widthCm: bleedMetrics.totalWidthCm,
            heightCm: bleedMetrics.totalHeightCm,
          });
          await triggerDownloadBlob(pdfBlob, filename);
        } else {
          const pngBlob = await createPngBlob(canvas, dpi);
          await triggerDownloadBlob(pngBlob, filename);
        }

        reportExportSuccess(nextCount, exportParams);
        registerSuccessfulExport(nextCount);
        dispatch({ type: "SET_EXPORT_STATUS", exporting: false });
      } catch (err) {
        const message = err instanceof Error ? err.message : "Export failed.";
        trackEvent("export_failed", { format, reason: message });
        dispatch({ type: "SET_EXPORT_STATUS", exporting: false, error: message });
      }
    },
    [
      mapRef,
      form,
      effectiveTheme,
      dispatch,
      hasVisibleMarkers,
      hasVisibleOverlays,
      visibleRoutes,
      registerSuccessfulExport,
      state.markers,
      state.routes,
      state.textBoxes,
      state.customMarkerIcons,
      state.userDefaults,
      state.showBleedPreview,
    ],
  );

  const handleDownloadPng = useCallback(
    () => exportPoster("png"),
    [exportPoster],
  );

  const handleDownloadPdf = useCallback(
    () => exportPoster("pdf"),
    [exportPoster],
  );

  const handleDownloadRsvg = useCallback(
    () => exportPoster("rsvg"),
    [exportPoster],
  );

  const handleDownloadSvg = useCallback(
    () => exportPoster("svg"),
    [exportPoster],
  );

  const clearExportError = useCallback(() => {
    if (state.error) {
      dispatch({ type: "SET_ERROR", error: "" });
    }
  }, [dispatch, state.error]);

  return {
    isExporting: state.isExporting,
    exportError: state.error,
    clearExportError,
    exportPoster,
    handleDownloadPng,
    handleDownloadPdf,
    handleDownloadRsvg,
    handleDownloadSvg,
  };
}
