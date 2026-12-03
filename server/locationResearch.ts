import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import type { RouteRequestPayload } from "./routeResolver.ts";
import {
  GEMINI_MODEL_CHAIN,
  clearModelQuotaCooldown,
  getPrioritizedModels,
  isAuthError,
  isModelInQuotaCooldown,
  isQuotaError,
  isTransientUpstreamError,
  markModelQuotaCooldown,
  shouldUseThinkingLow,
} from "./geminiModels.ts";

export type ResearchedLocationCategory =
  | "trail"
  | "park"
  | "mountain"
  | "water"
  | "region"
  | "landmark"
  | "event"
  | "city";

export interface ResearchedLocationBounds {
  south: number;
  west: number;
  north: number;
  east: number;
}

export interface ResearchedLocationResult {
  id: string;
  label: string;
  city: string;
  subtitle: string;
  state: string;
  country: string;
  countryCode: string;
  continent: string;
  lat: number;
  lon: number;
  source: "research";
  category: ResearchedLocationCategory;
  summary: string;
  bounds?: ResearchedLocationBounds;
  isRouteCapable: boolean;
  osmRelationSearch?: string;
  activityType?: "trail" | "road";
}

const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 250;

const VALID_CATEGORIES = new Set<ResearchedLocationCategory>([
  "trail",
  "park",
  "mountain",
  "water",
  "region",
  "landmark",
  "event",
  "city",
]);

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const locationResearchCache = new Map<
  string,
  CacheEntry<ResearchedLocationResult[]>
>();

function readCache<T>(
  map: Map<string, CacheEntry<T>>,
  key: string,
): T | null {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

function writeCache<T>(
  map: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
): void {
  if (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

function isValidLatLon(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -85 &&
    lat <= 85 &&
    lon >= -180 &&
    lon <= 180
  );
}

function inferContinent(lat: number, lon: number): string {
  if (lat <= -60) return "Antarctica";
  if (lat >= 5 && lat <= 82 && lon >= -170 && lon <= -20) return "North America";
  if (lat <= 15 && lat >= -60 && lon >= -92 && lon <= -30) return "South America";
  if (lat >= 35 && lon >= -25 && lon <= 60) return "Europe";
  if (lat >= -35 && lat <= 37 && lon >= -20 && lon <= 55) return "Africa";
  if (lat >= -50 && lat <= -10 && lon >= 110 && lon <= 180) return "Oceania";
  if (lon >= 25 && lon <= 180) return "Asia";
  return "";
}

function extractJsonObject(rawText: string): Record<string, unknown> {
  const trimmed = String(rawText ?? "").trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Try extracting outermost braces.
  }

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  }

  throw new Error("Could not parse structured JSON from Gemini response.");
}

const LOCATION_RESEARCH_SYSTEM_INSTRUCTION = `You are a cartographic geographic researcher for a map-poster design app.
Given a user's search query (which may be a famous long-distance trail like "Appalachian Trail", "Long Trail", or "Pacific Crest Trail", a national park, mountain range, peak, river, lake, island, historic route, race course, landmark, region, or town), identify the best real-world geographic matches (up to 4, ordered by relevance).

Rules:
- Always prioritize the iconic real-world feature (e.g., for "Appalachian Trail", return the 2,190-mile Georgia-to-Maine hiking trail FIRST, not a random suburban street; for "Long Trail", return Vermont's 272-mile Green Mountain Long Trail FIRST).
- Provide accurate geographic center coordinates (lat, lon) AND an accurate bounding box (south, west, north, east) that encloses the ENTIRE feature so the poster frames the whole trail, park, mountain range, or region cleanly.
- If the query is ambiguous or has notable distinct matches (for example, "Long Trail" in Vermont plus another well-known Long Trail, or a full trail plus its most famous section), return 2-4 distinct matches so the user can choose.
- Set "name" to a clean, poster-ready display title (e.g. "Appalachian Trail", "Long Trail", "Yosemite National Park").
- Set "subtitle" to a clean geographic subtitle suitable for a map poster (e.g. "Eastern United States", "Vermont, USA", "Western United States", "California, USA", "Alps, Europe").
- Set "summary" to a crisp 2-6 word badge describing the feature (e.g. "2,190 mi hiking trail", "272 mi trail · Vermont", "National Park · California", "14,505 ft peak").
- Set "isRouteCapable" to true ONLY for linear paths/trails/courses/routes (hiking trails, bike routes, marathons, scenic drives, pilgrimages) where plotting a route line makes sense; false for parks, peaks, cities, lakes, or broad regions.
- For route-capable features, set "osmRelationSearch" to the official OpenStreetMap route relation name (e.g. "Appalachian Trail", "Long Trail", "Pacific Crest Trail", "John Muir Trail") and "activityType" to "trail" or "road".
- Return ONLY valid JSON matching the schema. If the query is complete gibberish with no real-world place, return {"results": []}.`;

const LOCATION_RESEARCH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    results: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          subtitle: { type: Type.STRING },
          category: {
            type: Type.STRING,
            enum: [
              "trail",
              "park",
              "mountain",
              "water",
              "region",
              "landmark",
              "event",
              "city",
            ],
          },
          summary: { type: Type.STRING },
          country: { type: Type.STRING },
          countryCode: { type: Type.STRING },
          state: { type: Type.STRING },
          lat: { type: Type.NUMBER },
          lon: { type: Type.NUMBER },
          bounds: {
            type: Type.OBJECT,
            properties: {
              south: { type: Type.NUMBER },
              west: { type: Type.NUMBER },
              north: { type: Type.NUMBER },
              east: { type: Type.NUMBER },
            },
            required: ["south", "west", "north", "east"],
          },
          isRouteCapable: { type: Type.BOOLEAN },
          osmRelationSearch: { type: Type.STRING },
          activityType: {
            type: Type.STRING,
            enum: ["trail", "road"],
          },
        },
        required: [
          "name",
          "subtitle",
          "category",
          "summary",
          "country",
          "lat",
          "lon",
          "bounds",
          "isRouteCapable",
        ],
      },
    },
  },
  required: ["results"],
};

function sanitizeBounds(raw: unknown): ResearchedLocationBounds | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const b = raw as Record<string, unknown>;
  const south = Number(b.south);
  const west = Number(b.west);
  const north = Number(b.north);
  const east = Number(b.east);
  if (
    !isValidLatLon(south, west) ||
    !isValidLatLon(north, east) ||
    south >= north ||
    west >= east
  ) {
    return undefined;
  }
  return { south, west, north, east };
}

function sanitizeResearchedResult(
  raw: unknown,
  idx: number,
): ResearchedLocationResult | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;

  const name = String(item.name ?? "").trim().slice(0, 100);
  if (!name) return null;

  const rawLat = Number(item.lat);
  const rawLon = Number(item.lon);
  const bounds = sanitizeBounds(item.bounds);

  const lat = isValidLatLon(rawLat, rawLon)
    ? rawLat
    : bounds
      ? (bounds.south + bounds.north) / 2
      : NaN;
  const lon = isValidLatLon(rawLat, rawLon)
    ? rawLon
    : bounds
      ? (bounds.west + bounds.east) / 2
      : NaN;

  if (!isValidLatLon(lat, lon)) return null;

  const subtitle = String(item.subtitle ?? "").trim().slice(0, 100);
  const country = String(item.country ?? "").trim().slice(0, 80);
  const state = String(item.state ?? "").trim().slice(0, 80);
  const countryCode = String(item.countryCode ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 2);

  const rawCategory = String(item.category ?? "")
    .trim()
    .toLowerCase() as ResearchedLocationCategory;
  const category: ResearchedLocationCategory = VALID_CATEGORIES.has(rawCategory)
    ? rawCategory
    : "landmark";

  const summary = String(item.summary ?? "").trim().slice(0, 80);
  const displaySubtitle = subtitle || state || country;
  const label =
    displaySubtitle &&
    displaySubtitle.toLowerCase() !== name.toLowerCase()
      ? `${name}, ${displaySubtitle}`
      : name;

  const isRouteCapable = Boolean(item.isRouteCapable);
  const osmRelationSearch = String(item.osmRelationSearch ?? "")
    .trim()
    .slice(0, 100);
  const activityType: "trail" | "road" =
    String(item.activityType ?? "").toLowerCase() === "road" ? "road" : "trail";

  return {
    id: `research:${idx}:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    label,
    city: name,
    subtitle: displaySubtitle,
    state,
    country: country || displaySubtitle,
    countryCode,
    continent: inferContinent(lat, lon),
    lat,
    lon,
    source: "research",
    category,
    summary,
    ...(bounds ? { bounds } : {}),
    isRouteCapable,
    ...(osmRelationSearch ? { osmRelationSearch } : {}),
    ...(isRouteCapable ? { activityType } : {}),
  };
}

export async function researchLocationsWithGemini(
  ai: GoogleGenAI,
  query: string,
): Promise<ResearchedLocationResult[]> {
  const normalizedQuery = query.trim().slice(0, 160);
  if (normalizedQuery.length < 2) return [];

  const cacheKey = normalizedQuery.toLowerCase();
  const cached = readCache(locationResearchCache, cacheKey);
  if (cached) return cached;

  const attempts: Array<{ model: string; useSearch: boolean; thinkingLow: boolean }> = [
    ...getPrioritizedModels(GEMINI_MODEL_CHAIN, true)
      .filter((model) => !isModelInQuotaCooldown(model, true))
      .map((model) => ({
        model,
        useSearch: true,
        thinkingLow: shouldUseThinkingLow(model),
      })),
    ...getPrioritizedModels(GEMINI_MODEL_CHAIN, false).map((model) => ({
      model,
      useSearch: false,
      thinkingLow: shouldUseThinkingLow(model),
    })),
  ];

  const skippedKeys = new Set<string>();
  let lastError: unknown;
  for (const attempt of attempts) {
    const key = attempt.useSearch ? `${attempt.model}:search` : attempt.model;
    if (skippedKeys.has(key) || skippedKeys.has(attempt.model)) continue;
    try {
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: `Research real-world geographic matches for the map location query: "${normalizedQuery}".`,
        config: {
          systemInstruction: LOCATION_RESEARCH_SYSTEM_INSTRUCTION,
          ...(attempt.useSearch ? { tools: [{ googleSearch: {} }] } : {}),
          ...(attempt.thinkingLow
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: "application/json",
          responseSchema: LOCATION_RESEARCH_SCHEMA,
        },
      });
      clearModelQuotaCooldown(attempt.model, attempt.useSearch);

      const rawText = String(response.text ?? "").trim();
      if (!rawText) continue;

      const parsed = extractJsonObject(rawText);
      const rawResults = Array.isArray(parsed.results) ? parsed.results : [];
      const sanitized = rawResults
        .slice(0, 4)
        .map((item, idx) => sanitizeResearchedResult(item, idx))
        .filter((item): item is ResearchedLocationResult => item !== null);

      writeCache(locationResearchCache, cacheKey, sanitized);
      return sanitized;
    } catch (error) {
      lastError = error;
      if (isAuthError(error)) {
        break;
      }
      if (isQuotaError(error)) {
        markModelQuotaCooldown(attempt.model, error, attempt.useSearch);
        skippedKeys.add(key);
        if (!attempt.useSearch) skippedKeys.add(attempt.model);
      } else if (isTransientUpstreamError(error)) {
        skippedKeys.add(key);
        if (!attempt.useSearch) skippedKeys.add(attempt.model);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Unable to research that location right now.");
}

const ROUTE_RESEARCH_SYSTEM_INSTRUCTION = `You are a geographic trail and route researcher for a map-poster app.
Given a trail, long-distance hike, bike route, scenic drive, or race course name and its approximate bounds, research its authentic path from start terminus to end terminus.

Rules:
- Populate "osmRelationSearch" with the exact OpenStreetMap route relation name (e.g. "Long Trail", "Appalachian Trail", "Pacific Crest Trail", "John Muir Trail").
- Populate "publicGpxOrGeoJsonUrl" ONLY if you verify a direct public HTTPS raw .gpx or .geojson download URL via search; otherwise return "".
- Populate "bbox" tightly around the route (south, west, north, east).
- ALWAYS populate "waypoints" with 24 to 45 accurate, geographically ordered [lat, lon] coordinates tracing the real corridor from start to finish (hitting major trailheads, mountain passes, summits, towns, river crossings, and turns along the actual trail so even long continental trails look crisp and geographically faithful).
- Set "activityType" to "trail" for hiking/backcountry trails or "road" for marathons/road cycling/drives.
- Return ONLY valid JSON matching the schema.`;

const ROUTE_RESEARCH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    label: { type: Type.STRING },
    activityType: { type: Type.STRING },
    publicGpxOrGeoJsonUrl: { type: Type.STRING },
    osmRelationSearch: { type: Type.STRING },
    bbox: {
      type: Type.OBJECT,
      properties: {
        south: { type: Type.NUMBER },
        west: { type: Type.NUMBER },
        north: { type: Type.NUMBER },
        east: { type: Type.NUMBER },
      },
      required: ["south", "west", "north", "east"],
    },
    waypoints: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          lat: { type: Type.NUMBER },
          lon: { type: Type.NUMBER },
          name: { type: Type.STRING },
        },
        required: ["lat", "lon"],
      },
    },
  },
  required: ["label", "activityType", "waypoints"],
};

export async function researchRoutePayloadWithGemini(
  ai: GoogleGenAI,
  input: {
    label: string;
    osmRelationSearch?: string;
    activityType?: "trail" | "road";
    bounds?: ResearchedLocationBounds;
  },
): Promise<RouteRequestPayload | null> {
  const cleanLabel = input.label.trim().slice(0, 100);
  if (!cleanLabel) return null;

  const boundsHint = input.bounds
    ? ` Approximate bounding box: south=${input.bounds.south.toFixed(3)}, west=${input.bounds.west.toFixed(3)}, north=${input.bounds.north.toFixed(3)}, east=${input.bounds.east.toFixed(3)}.`
    : "";
  const osmHint = input.osmRelationSearch
    ? ` Expected OSM route relation name: "${input.osmRelationSearch}".`
    : "";

  const attempts: Array<{ model: string; useSearch: boolean; thinkingLow: boolean }> = [
    ...getPrioritizedModels(GEMINI_MODEL_CHAIN, true)
      .filter((model) => !isModelInQuotaCooldown(model, true))
      .map((model) => ({
        model,
        useSearch: true,
        thinkingLow: shouldUseThinkingLow(model),
      })),
    ...getPrioritizedModels(GEMINI_MODEL_CHAIN, false).map((model) => ({
      model,
      useSearch: false,
      thinkingLow: shouldUseThinkingLow(model),
    })),
  ];

  const skippedKeys = new Set<string>();
  for (const attempt of attempts) {
    const key = attempt.useSearch ? `${attempt.model}:search` : attempt.model;
    if (skippedKeys.has(key) || skippedKeys.has(attempt.model)) continue;
    try {
      const response = await ai.models.generateContent({
        model: attempt.model,
        contents: `Research the complete geographic path for "${cleanLabel}".${boundsHint}${osmHint}`,
        config: {
          systemInstruction: ROUTE_RESEARCH_SYSTEM_INSTRUCTION,
          ...(attempt.useSearch ? { tools: [{ googleSearch: {} }] } : {}),
          ...(attempt.thinkingLow
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: "application/json",
          responseSchema: ROUTE_RESEARCH_SCHEMA,
        },
      });
      clearModelQuotaCooldown(attempt.model, attempt.useSearch);

      const rawText = String(response.text ?? "").trim();
      if (!rawText) continue;

      const parsed = extractJsonObject(rawText);
      const bbox = sanitizeBounds(parsed.bbox) ?? input.bounds;
      const waypoints = Array.isArray(parsed.waypoints)
        ? parsed.waypoints
            .map((wp) => {
              if (!wp || typeof wp !== "object") return null;
              const entry = wp as Record<string, unknown>;
              const lat = Number(entry.lat);
              const lon = Number(entry.lon);
              if (!isValidLatLon(lat, lon)) return null;
              const name = String(entry.name ?? "").trim().slice(0, 80);
              return { lat, lon, ...(name ? { name } : {}) };
            })
            .filter(
              (wp): wp is { lat: number; lon: number; name?: string } =>
                wp !== null,
            )
            .slice(0, 60)
        : [];

      const osmRelationSearch =
        String(parsed.osmRelationSearch ?? "").trim().slice(0, 100) ||
        input.osmRelationSearch;
      const publicGpxOrGeoJsonUrl = String(parsed.publicGpxOrGeoJsonUrl ?? "")
        .trim()
        .slice(0, 400);
      const activityType: "trail" | "road" =
        String(parsed.activityType ?? input.activityType ?? "trail").toLowerCase() ===
        "road"
          ? "road"
          : "trail";

      return {
        label: String(parsed.label ?? "").trim().slice(0, 80) || cleanLabel,
        activityType,
        ...(publicGpxOrGeoJsonUrl ? { publicGpxOrGeoJsonUrl } : {}),
        ...(osmRelationSearch ? { osmRelationSearch } : {}),
        ...(bbox ? { bbox } : {}),
        ...(waypoints.length >= 2 ? { waypoints } : {}),
      };
    } catch (error) {
      if (isAuthError(error)) {
        break;
      }
      if (isQuotaError(error)) {
        markModelQuotaCooldown(attempt.model, error, attempt.useSearch);
        skippedKeys.add(key);
        if (!attempt.useSearch) skippedKeys.add(attempt.model);
      } else if (isTransientUpstreamError(error)) {
        skippedKeys.add(key);
        if (!attempt.useSearch) skippedKeys.add(attempt.model);
      }
    }
  }

  return null;
}
