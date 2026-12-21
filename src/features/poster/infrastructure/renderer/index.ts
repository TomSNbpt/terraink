import { applyFades } from "./layers";
import { drawPosterText, drawPosterTextBoxes } from "./typography";
import { drawElevationProfileOnCanvas } from "./elevationProfileRenderer";
import { drawMarkersOnCanvas } from "@/features/markers/infrastructure/rendering";
import { projectMarkerToCanvas } from "@/features/markers/infrastructure/projection";
import { drawRoutesOnCanvas } from "@/features/routes/infrastructure/rendering";
import { routeEndpointMarkerItems } from "@/features/routes/infrastructure/helpers";
import type { ExportOptions, CanvasSize } from "../../domain/types";

/**
 * Composites a final poster from a MapLibre snapshot canvas.
 *
 * 1. Draws the captured map image.
 * 2. Applies gradient fades (top + bottom).
 * 3. Draws poster text (city, country, coords, attribution).
 *
 * Returns the composited canvas + its size metadata.
 */
export async function compositeExport(
  mapCanvas: HTMLCanvasElement,
  options: ExportOptions,
): Promise<{ canvas: HTMLCanvasElement; size: CanvasSize }> {
  const {
    theme,
    center,
    widthInches: _wi,
    heightInches: _hi,
    displayCity,
    displayCountry,
    fontFamily,
    posterTextMode = "classic",
    textBoxes = [],
    showPosterText = true,
    showPosterCity,
    showPosterCountry,
    showPosterCoords,
    posterTextPositionEnabled,
    posterTextPositionY,
    posterTextScale,
    posterTextStrokeEnabled,
    posterTextStrokeWidth,
    posterTextStrokeColor,
    showOverlay = true,
    overlayGradients,
    elevationProfile,
    elevationProfileData,
    elevationPrimaryRoute,
    includeCredits = true,
    markers = [],
    markerIcons = [],
    markerProjection,
    markerScaleX = 1,
    markerScaleY = 1,
    markerSizeScale = 1,
    projectPoint,
    routes = [],
    routesRenderedInMap = false,
    routesOverlayCanvas,
    trimRect,
  } = options;

  const width = mapCanvas.width;
  const height = mapCanvas.height;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas rendering is not available.");

  // 1. Draw map snapshot
  ctx.drawImage(mapCanvas, 0, 0);

  // 2. Gradient fades
  if (showOverlay) {
    applyFades(ctx, width, height, theme.ui.bg, trimRect, overlayGradients);
  }

  const projectUnoccluded = projectPoint
    ? (lat: number, lon: number) =>
        projectPoint(lat, lon, { checkOcclusion: false })
    : undefined;
  const projectWithOcclusion = projectPoint
    ? (lat: number, lon: number) =>
        projectPoint(lat, lon, { checkOcclusion: true })
    : undefined;

  // 3. Routes (above overlay gradients, below route distance markers & user markers)
  if (routesOverlayCanvas) {
    ctx.drawImage(routesOverlayCanvas, 0, 0);
  } else if (!routesRenderedInMap && routes.length > 0 && markerProjection) {
    drawRoutesOnCanvas(
      ctx,
      routes,
      markerProjection,
      markerScaleX,
      markerScaleY,
      markerSizeScale,
      projectUnoccluded,
    );
  }

  // 4. Route mile/km markers & endpoint markers (between route lines and user markers)
  if (routes.length > 0 && markerIcons.length > 0 && markerProjection) {
    const endpointItems = routeEndpointMarkerItems(
      routes,
      {
        project:
          projectUnoccluded ??
          ((lat, lon) => {
            const p = projectMarkerToCanvas(lat, lon, markerProjection);
            return { x: p.x * markerScaleX, y: p.y * markerScaleY };
          }),
        sizeScale: Math.max(markerScaleX, markerScaleY) * markerSizeScale,
        strokeScale: ((markerScaleX + markerScaleY) / 2) * markerSizeScale,
      },
      elevationProfile?.unit ?? "ft",
    );
    if (endpointItems.length > 0) {
      await drawMarkersOnCanvas(
        ctx,
        endpointItems,
        markerIcons,
        markerProjection,
        markerScaleX,
        markerScaleY,
        markerSizeScale,
        projectWithOcclusion,
      );
    }
  }

  // 5. User markers
  if (markers.length > 0 && markerIcons.length > 0 && markerProjection) {
    await drawMarkersOnCanvas(
      ctx,
      markers,
      markerIcons,
      markerProjection,
      markerScaleX,
      markerScaleY,
      markerSizeScale,
      projectWithOcclusion,
    );
  }

  // 6. Poster text
  if (posterTextMode === "custom") {
    drawPosterTextBoxes(ctx, width, height, theme, textBoxes, trimRect);
  } else {
    drawPosterText(
      ctx,
      width,
      height,
      theme,
      center,
      displayCity,
      displayCountry,
      fontFamily,
      showPosterText,
      showOverlay,
      includeCredits,
      trimRect,
      {
        showCity: showPosterCity,
        showCountry: showPosterCountry,
        showCoords: showPosterCoords,
      },
      {
        enabled: Boolean(posterTextPositionEnabled),
        positionY: posterTextPositionY ?? 0,
      },
      posterTextScale,
      {
        enabled: Boolean(posterTextStrokeEnabled),
        width: posterTextStrokeWidth,
        color: posterTextStrokeColor,
      },
    );
  }

  // 7. Elevation profile (can be displayed independently or alongside poster text)
  if (elevationProfile?.enabled && elevationProfileData) {
    drawElevationProfileOnCanvas(
      ctx,
      width,
      height,
      elevationProfile,
      elevationProfileData,
      theme,
      fontFamily,
      elevationPrimaryRoute ?? routes[0] ?? null,
      trimRect,
    );
  }

  const size: CanvasSize = {
    width,
    height,
    requestedWidth: width,
    requestedHeight: height,
    downscaleFactor: 1,
  };

  return { canvas, size };
}

export { resolveCanvasSize } from "./canvas";
export { applyFades } from "./layers";
export { drawPosterText, drawPosterTextBoxes } from "./typography";
