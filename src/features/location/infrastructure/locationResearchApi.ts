import { MAX_DISTANCE_METERS, MIN_DISTANCE_METERS } from "@/core/config";
import { clamp } from "@/shared/geo/math";
import type { ResolvedRouteOverlay } from "@/features/theme-designer/domain/types";
import type { LocationBounds, SearchResult } from "../domain/types";

const METERS_PER_DEGREE_LAT = 111_320;
const BOUNDS_FIT_PADDING = 1.18;

/**
 * Computes the poster half-width distance (in meters) needed so the entire
 * bounding box fits comfortably inside the poster viewport regardless of
 * portrait vs. landscape aspect ratio.
 */
export function computeBoundsHalfWidthMeters(
  bounds: LocationBounds,
  posterWidthCm: number,
  posterHeightCm: number,
): number {
  const midLatRad = (((bounds.south + bounds.north) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.15, Math.cos(midLatRad));

  const latSpanMeters =
    Math.max(0.002, bounds.north - bounds.south) * METERS_PER_DEGREE_LAT;
  const lonSpanMeters =
    Math.max(0.002, bounds.east - bounds.west) * METERS_PER_DEGREE_LAT * cosLat;

  const safeW =
    Number.isFinite(posterWidthCm) && posterWidthCm > 0 ? posterWidthCm : 20;
  const safeH =
    Number.isFinite(posterHeightCm) && posterHeightCm > 0 ? posterHeightCm : 30;
  const aspectRatio = safeW / safeH;

  // MapLibre distance represents half the horizontal span visible in the frame.
  // Vertical half-span visible is (halfWidth / aspectRatio), so to fit height
  // we need halfWidth >= (latSpanMeters / 2) * aspectRatio.
  const requiredForWidth = lonSpanMeters / 2;
  const requiredForHeight = (latSpanMeters / 2) * aspectRatio;
  const padded = Math.max(requiredForWidth, requiredForHeight) * BOUNDS_FIT_PADDING;

  return Math.round(clamp(padded, MIN_DISTANCE_METERS, MAX_DISTANCE_METERS));
}

export async function researchLocations(
  query: string,
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const trimmed = String(query ?? "").trim();
  if (trimmed.length < 2) return [];

  const response = await fetch("/api/location/research", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: trimmed }),
    signal,
  });

  const payload = (await response.json().catch(() => ({}))) as {
    results?: SearchResult[];
    error?: string;
  };

  if (!response.ok) {
    throw new Error(
      payload.error || "Unable to research that location right now.",
    );
  }

  return Array.isArray(payload.results) ? payload.results : [];
}

export async function fetchResearchedRouteOverlay(
  location: SearchResult,
  signal?: AbortSignal,
): Promise<ResolvedRouteOverlay> {
  const response = await fetch("/api/location/route", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      label: location.city || location.label,
      osmRelationSearch: location.osmRelationSearch,
      activityType: location.activityType ?? "trail",
      bounds: location.bounds,
    }),
    signal,
  });

  const payload = (await response.json().catch(() => ({}))) as {
    routeOverlay?: ResolvedRouteOverlay;
    error?: string;
  };

  if (!response.ok || !payload.routeOverlay) {
    throw new Error(
      payload.error ||
        `Could not resolve a trail route for "${location.city || location.label}".`,
    );
  }

  return payload.routeOverlay;
}
