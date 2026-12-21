import { useCallback, useRef } from "react";
import { usePosterContext } from "@/features/poster/ui/PosterContext";
import { gpxParser, reverseGeocodeCoordinates } from "@/core/services";
import {
  formatLocationLabel,
  resolveDisplaySubtitle,
} from "@/features/location/domain/displaySubtitle";
import { MAX_GPX_FILE_SIZE_BYTES } from "@/features/routes/domain/constants";
import type {
  ParsedGpx,
  Route,
  RouteBounds,
} from "@/features/routes/domain/types";
import {
  getBundledGpxXml,
  registerRuntimeGpxFile,
} from "@/features/routes/infrastructure/gpxLibrary";
import { fetchGpxXmlFromDb } from "@/features/db/infrastructure/dbClient";
import {
  boundsCenter,
  boundsHalfWidthMeters,
  combinedRoutesBounds,
  createRoute,
  getGpxUploadLabel,
  readFileAsText,
  routeBounds,
} from "@/features/routes/infrastructure/helpers";

import type { ResolvedRouteOverlay } from "@/features/theme-designer/domain/types";

const MAX_COMBINED_HALF_WIDTH_METERS = 500_000;
const AI_ROUTE_COMBINED_FIT_MAX_HALF_WIDTH_METERS = 150_000;

export type UploadGpxResult =
  | { status: "added" }
  | {
      status: "needs-confirmation";
      pendingRoute: Route;
      newBounds: RouteBounds;
      combinedHalfWidthMeters: number;
      replaceOnly?: boolean;
    };

interface UseGpxUploadResult {
  uploadGpxFile: (file: File) => Promise<UploadGpxResult>;
  addBundledGpxFile: (filename: string) => UploadGpxResult;
  addGpxXml: (xml: string, filename: string, label?: string) => UploadGpxResult;
  addDbGpxFile: (filename: string, label?: string) => Promise<UploadGpxResult>;
  addAiRouteOverlay: (
    overlay: ResolvedRouteOverlay,
    options?: { preserveTitle?: boolean },
  ) => void;
  confirmAddRoute: (pendingRoute: Route, newBounds: RouteBounds) => void;
  confirmReplaceRoutes: (pendingRoute: Route, newBounds: RouteBounds) => void;
}

function isGpxFile(file: File): boolean {
  if (file.name.toLowerCase().endsWith(".gpx")) return true;
  if (file.type === "application/gpx+xml") return true;
  return false;
}

export function useGpxUpload(): UseGpxUploadResult {
  const { state, dispatch } = usePosterContext();
  const { routes, routeDefaults, form } = state;
  const latestGeocodeSeqRef = useRef(0);

  const fitBoundsToForm = useCallback(
    (bounds: RouteBounds, options?: { preserveTitle?: boolean }) => {
      const center = boundsCenter(bounds);
      const halfWidth = boundsHalfWidthMeters(bounds);
      if (!Number.isFinite(halfWidth) || halfWidth <= 0) return;

      dispatch({
        type: "SET_FORM_FIELDS",
        resetDisplayNameOverrides: !options?.preserveTitle,
        clearSelectedLocation: !options?.preserveTitle,
        fields: {
          latitude: center.lat.toFixed(6),
          longitude: center.lon.toFixed(6),
          distance: String(Math.round(halfWidth)),
        },
      });

      if (options?.preserveTitle) {
        return;
      }

      const lookupSeq = ++latestGeocodeSeqRef.current;
      void reverseGeocodeCoordinates(center.lat, center.lon)
        .then((nearest) => {
          if (lookupSeq !== latestGeocodeSeqRef.current) {
            return;
          }
          const fallbackLabel = String(nearest.label ?? "").trim();
          const nextCity = String(nearest.city ?? "").trim();
          const nextSubtitle = resolveDisplaySubtitle(nearest);
          const nextContinent = String(nearest.continent ?? "").trim();
          const nextLocation = formatLocationLabel(
            nextCity,
            nextSubtitle,
            fallbackLabel,
          );
          if (!nextLocation) {
            return;
          }
          dispatch({
            type: "SET_FORM_FIELDS",
            resetDisplayNameOverrides: true,
            fields: {
              location: nextLocation,
              displayCity: nextCity,
              displayCountry: nextSubtitle,
              displayContinent: nextContinent,
            },
          });
        })
        .catch(() => {
          // Ignore lookup failures; coordinates stay authoritative.
        });
    },
    [dispatch],
  );

  const addParsedGpxRoute = useCallback(
    (
      parsed: ParsedGpx,
      sourceFilename: string,
      explicitLabel?: string,
    ): UploadGpxResult => {
      const pendingRoute = createRoute({
        parsed,
        defaults: routeDefaults,
        source: "gpx",
        label: explicitLabel?.trim() || getGpxUploadLabel(sourceFilename),
        sourceFilename,
      });

      if (routes.length === 0) {
        dispatch({ type: "ADD_ROUTE", route: pendingRoute });
        fitBoundsToForm(parsed.bounds);
        return { status: "added" };
      }

      const combined = combinedRoutesBounds(routes, parsed.bounds);
      if (!combined) {
        dispatch({ type: "ADD_ROUTE", route: pendingRoute });
        return { status: "added" };
      }

      const combinedHalfWidth = boundsHalfWidthMeters(combined);
      if (combinedHalfWidth > MAX_COMBINED_HALF_WIDTH_METERS) {
        return {
          status: "needs-confirmation",
          pendingRoute,
          newBounds: parsed.bounds,
          combinedHalfWidthMeters: combinedHalfWidth,
          replaceOnly: true,
        };
      }

      const currentDistance = Number(form.distance) || 0;
      const firstBounds = routeBounds(routes[0]!);
      const firstHalfWidth = firstBounds ? boundsHalfWidthMeters(firstBounds) : 0;
      const threshold = Math.max(currentDistance * 2, firstHalfWidth * 2);

      if (threshold > 0 && combinedHalfWidth > threshold) {
        return {
          status: "needs-confirmation",
          pendingRoute,
          newBounds: parsed.bounds,
          combinedHalfWidthMeters: combinedHalfWidth,
        };
      }

      dispatch({ type: "ADD_ROUTE", route: pendingRoute });
      fitBoundsToForm(combined);
      return { status: "added" };
    },
    [dispatch, fitBoundsToForm, form.distance, routeDefaults, routes],
  );

  const uploadGpxFile = useCallback(
    async (file: File): Promise<UploadGpxResult> => {
      if (!isGpxFile(file)) {
        throw new Error("Please upload a .gpx file.");
      }
      if (file.size > MAX_GPX_FILE_SIZE_BYTES) {
        throw new Error("GPX file is too large (max 10 MB).");
      }

      const text = await readFileAsText(file);
      const parsed = gpxParser.parse(text, getGpxUploadLabel(file.name));
      return addParsedGpxRoute(parsed, file.name);
    },
    [addParsedGpxRoute],
  );

  const addGpxXml = useCallback(
    (xml: string, filename: string, label?: string): UploadGpxResult => {
      registerRuntimeGpxFile(filename, xml);
      const parsed = gpxParser.parse(xml, label || getGpxUploadLabel(filename));
      return addParsedGpxRoute(parsed, filename, label);
    },
    [addParsedGpxRoute],
  );

  const addBundledGpxFile = useCallback(
    (filename: string): UploadGpxResult => {
      const xml = getBundledGpxXml(filename);
      if (!xml) {
        throw new Error(`Could not find "${filename}" in the GPX library.`);
      }
      const parsed = gpxParser.parse(xml, getGpxUploadLabel(filename));
      return addParsedGpxRoute(parsed, filename);
    },
    [addParsedGpxRoute],
  );

  const addDbGpxFile = useCallback(
    async (filename: string, label?: string): Promise<UploadGpxResult> => {
      let xml = getBundledGpxXml(filename);
      if (!xml) {
        xml = await fetchGpxXmlFromDb(filename);
        if (xml) {
          registerRuntimeGpxFile(filename, xml);
        }
      }
      if (!xml) {
        throw new Error(`Could not load "${filename}" from the database.`);
      }
      const parsed = gpxParser.parse(xml, label || getGpxUploadLabel(filename));
      return addParsedGpxRoute(parsed, filename, label);
    },
    [addParsedGpxRoute],
  );

  const addAiRouteOverlay = useCallback(
    (
      overlay: ResolvedRouteOverlay,
      options?: { preserveTitle?: boolean },
    ) => {
      const parsed: ParsedGpx = {
        label: overlay.label,
        segments: overlay.segments,
        bounds: overlay.bounds,
        pointCount: overlay.pointCount,
      };

      const route = createRoute({
        parsed,
        defaults: routeDefaults,
        source: "gpx",
        label: overlay.label,
        sourceFilename: overlay.sourceFilename,
      });

      dispatch({ type: "ADD_ROUTE", route });
      if (!form.showRoutes) {
        dispatch({ type: "SET_FIELD", name: "showRoutes", value: true });
      }

      if (routes.length > 0) {
        const combined = combinedRoutesBounds(routes, parsed.bounds);
        if (
          combined &&
          boundsHalfWidthMeters(combined) <=
            AI_ROUTE_COMBINED_FIT_MAX_HALF_WIDTH_METERS
        ) {
          fitBoundsToForm(combined, options);
          return;
        }
      }
      fitBoundsToForm(parsed.bounds, options);
    },
    [dispatch, fitBoundsToForm, form.showRoutes, routeDefaults, routes],
  );

  const confirmAddRoute = useCallback(
    (pendingRoute: Route, newBounds: RouteBounds) => {
      dispatch({ type: "ADD_ROUTE", route: pendingRoute });
      const combined = combinedRoutesBounds(routes, newBounds);
      if (combined) fitBoundsToForm(combined);
    },
    [dispatch, fitBoundsToForm, routes],
  );

  const confirmReplaceRoutes = useCallback(
    (pendingRoute: Route, newBounds: RouteBounds) => {
      dispatch({ type: "REPLACE_ROUTES", routes: [pendingRoute] });
      fitBoundsToForm(newBounds);
    },
    [dispatch, fitBoundsToForm],
  );

  return {
    uploadGpxFile,
    addBundledGpxFile,
    addGpxXml,
    addDbGpxFile,
    addAiRouteOverlay,
    confirmAddRoute,
    confirmReplaceRoutes,
  };
}
