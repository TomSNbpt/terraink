import express, { type Express, type Request, type Response } from "express";
import type { GoogleGenAI } from "@google/genai";

const GEMINI_MODEL = "gemini-helium";
const MAX_IMAGE_BASE64_LENGTH = 20 * 1024 * 1024; // ~15MB decoded image

function parseDataUrl(dataUrl: unknown): { mimeType: string; base64: string } | null {
  if (typeof dataUrl !== "string" || dataUrl.length > MAX_IMAGE_BASE64_LENGTH + 64) {
    return null;
  }
  const match = dataUrl.match(
    /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/,
  );
  if (!match) return null;
  const mimeType = match[1] === "image/jpg" ? "image/jpeg" : match[1];
  return { mimeType, base64: match[2] };
}

function isValidBounds(
  b: unknown,
): b is { south: number; west: number; north: number; east: number } {
  if (!b || typeof b !== "object") return false;
  const { south, west, north, east } = b as Record<string, unknown>;
  if (
    typeof south !== "number" ||
    typeof west !== "number" ||
    typeof north !== "number" ||
    typeof east !== "number"
  ) {
    return false;
  }
  if (
    !Number.isFinite(south) ||
    !Number.isFinite(west) ||
    !Number.isFinite(north) ||
    !Number.isFinite(east)
  ) {
    return false;
  }
  if (south < -85 || north > 85 || west < -180 || east > 180) return false;
  if (north <= south || east <= west) return false;
  const latSpan = north - south;
  const lngSpan = east - west;
  return latSpan > 0.001 && latSpan < 3.0 && lngSpan > 0.001 && lngSpan < 4.0;
}

// ---------------- OSM STREET CENTERLINE PROXY & CACHE ----------------

const STREET_HIGHWAY_REGEX =
  "^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|pedestrian|footway|cycleway|path|track|bridleway|steps|busway|road|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$";

const ALLOWED_HIGHWAYS = new Set([
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "unclassified",
  "residential",
  "living_street",
  "service",
  "pedestrian",
  "footway",
  "cycleway",
  "path",
  "track",
  "bridleway",
  "steps",
  "busway",
  "road",
  "motorway_link",
  "trunk_link",
  "primary_link",
  "secondary_link",
  "tertiary_link",
]);

const TRAIL_HIGHWAYS = new Set([
  "pedestrian",
  "cycleway",
  "path",
  "track",
  "bridleway",
]);
const MINOR_SERVICE_TYPES = new Set([
  "parking_aisle",
  "driveway",
  "alley",
  "drive-through",
]);

type WayTier = "street" | "trail" | "sidewalk";

interface CompactStreetWay {
  id: number;
  highway: string;
  name?: string;
  layer: number;
  isTunnel: boolean;
  isPath: boolean;
  tier: WayTier;
  nodeIds: number[];
  coords: Array<[number, number]>; // [lat, lng]
}

interface StreetCacheEntry {
  fetchedAt: number;
  ways: CompactStreetWay[];
}

const streetBboxCache = new Map<string, StreetCacheEntry>();
const STREET_CACHE_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const STREET_CACHE_MAX_ENTRIES = 500;

const OVERPASS_MIRRORS = [
  "https://overpass.openstreetmap.fr/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass-api.de/api/interpreter",
];

function shouldKeepOsmWay(tags?: Record<string, string>): boolean {
  if (!tags || !tags.highway) return false;
  const hw = tags.highway;
  if (!ALLOWED_HIGHWAYS.has(hw)) return false;
  if (tags.area === "yes") return false;
  if (tags.indoor === "yes") return false;
  return true;
}

function classifyWayTier(tags: Record<string, string>): WayTier {
  const hw = tags.highway;
  if (hw === "steps") return "sidewalk";
  if (hw === "footway") {
    if (tags.footway === "sidewalk" || tags.footway === "crossing") {
      return "sidewalk";
    }
    return "trail";
  }
  if (TRAIL_HIGHWAYS.has(hw)) {
    return "trail";
  }
  if (hw === "service") {
    if (tags.service && MINOR_SERVICE_TYPES.has(tags.service)) {
      return "sidewalk";
    }
    return "trail";
  }
  return "street";
}

function parseLayer(tags?: Record<string, string>): number {
  if (!tags?.layer) return 0;
  const n = Number.parseInt(tags.layer, 10);
  return Number.isFinite(n) ? n : 0;
}

function isTunnelTag(tags?: Record<string, string>): boolean {
  if (!tags) return false;
  const t = tags.tunnel;
  if (t && t !== "no") return true;
  if (tags.covered === "yes" && parseLayer(tags) < 0) return true;
  return parseLayer(tags) < 0;
}

async function fetchFromOverpassMirror(
  mirrorUrl: string,
  south: number,
  west: number,
  north: number,
  east: number,
  timeoutMs: number,
): Promise<CompactStreetWay[] | null> {
  const query = `[out:json][timeout:${Math.max(6, Math.floor(timeoutMs / 1000))}];way["highway"~"${STREET_HIGHWAY_REGEX}"]["area"!="yes"](${south.toFixed(5)},${west.toFixed(5)},${north.toFixed(5)},${east.toFixed(5)});out geom;`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(mirrorUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
        Accept: "application/json",
        "User-Agent": "TerrainkGPXStudio/1.0",
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (!text.trim().startsWith("{")) return null;
    const data = JSON.parse(text) as {
      elements?: Array<{
        type?: string;
        id?: number;
        tags?: Record<string, string>;
        nodes?: number[];
        geometry?: Array<{ lat: number; lon: number }>;
      }>;
    };
    if (!Array.isArray(data.elements)) return null;
    const ways: CompactStreetWay[] = [];
    for (const el of data.elements) {
      if (el.type !== "way" || typeof el.id !== "number") continue;
      if (!shouldKeepOsmWay(el.tags)) continue;
      if (!Array.isArray(el.geometry) || !Array.isArray(el.nodes)) continue;
      const len = Math.min(el.geometry.length, el.nodes.length);
      if (len < 2) continue;
      const coords: Array<[number, number]> = [];
      const nodeIds: number[] = [];
      for (let i = 0; i < len; i++) {
        const g = el.geometry[i];
        const nid = el.nodes[i];
        if (
          g &&
          Number.isFinite(g.lat) &&
          Number.isFinite(g.lon) &&
          typeof nid === "number"
        ) {
          coords.push([g.lat, g.lon]);
          nodeIds.push(nid);
        }
      }
      if (coords.length < 2) continue;
      const hw = el.tags!.highway;
      const tier = classifyWayTier(el.tags!);
      ways.push({
        id: el.id,
        highway: hw,
        name: el.tags?.name || undefined,
        layer: parseLayer(el.tags),
        isTunnel: isTunnelTag(el.tags),
        isPath: tier !== "street",
        tier,
        nodeIds,
        coords,
      });
    }
    return ways;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchFromOsmApi06(
  south: number,
  west: number,
  north: number,
  east: number,
  timeoutMs: number,
): Promise<CompactStreetWay[] | null> {
  if (north - south > 0.045 || east - west > 0.045) return null;
  const url = `https://api.openstreetmap.org/api/0.6/map.json?bbox=${west.toFixed(5)},${south.toFixed(5)},${east.toFixed(5)},${north.toFixed(5)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "TerrainkGPXStudio/1.0",
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      elements?: Array<{
        type?: string;
        id?: number;
        lat?: number;
        lon?: number;
        nodes?: number[];
        tags?: Record<string, string>;
      }>;
    };
    if (!Array.isArray(data.elements)) return null;
    const nodeMap = new Map<number, [number, number]>();
    for (const el of data.elements) {
      if (
        el.type === "node" &&
        typeof el.id === "number" &&
        typeof el.lat === "number" &&
        typeof el.lon === "number"
      ) {
        nodeMap.set(el.id, [el.lat, el.lon]);
      }
    }
    const ways: CompactStreetWay[] = [];
    for (const el of data.elements) {
      if (el.type !== "way" || typeof el.id !== "number") continue;
      if (!shouldKeepOsmWay(el.tags) || !Array.isArray(el.nodes) || el.nodes.length < 2) {
        continue;
      }
      const coords: Array<[number, number]> = [];
      const nodeIds: number[] = [];
      for (const nid of el.nodes) {
        const pt = nodeMap.get(nid);
        if (pt) {
          coords.push(pt);
          nodeIds.push(nid);
        }
      }
      if (coords.length < 2) continue;
      const hw = el.tags!.highway;
      const tier = classifyWayTier(el.tags!);
      ways.push({
        id: el.id,
        highway: hw,
        name: el.tags?.name || undefined,
        layer: parseLayer(el.tags),
        isTunnel: isTunnelTag(el.tags),
        isPath: tier !== "street",
        tier,
        nodeIds,
        coords,
      });
    }
    return ways;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function cachePutStreets(key: string, ways: CompactStreetWay[]) {
  if (streetBboxCache.size >= STREET_CACHE_MAX_ENTRIES) {
    const oldestKey = streetBboxCache.keys().next().value;
    if (oldestKey) streetBboxCache.delete(oldestKey);
  }
  streetBboxCache.set(key, { fetchedAt: Date.now(), ways });
}

function extractInteractionText(interaction: unknown): string {
  if (!interaction || typeof interaction !== "object") return "";
  const obj = interaction as {
    output_text?: unknown;
    outputs?: Array<{ type?: string; text?: string }>;
  };
  if (typeof obj.output_text === "string" && obj.output_text.trim()) {
    return obj.output_text.trim();
  }
  if (Array.isArray(obj.outputs)) {
    const textPart = obj.outputs.find(
      (part) => part && part.type === "text" && typeof part.text === "string",
    );
    if (textPart?.text) return textPart.text.trim();
  }
  return "";
}

export function registerGpxStudioRoutes(
  app: Express,
  createGeminiClient: () => GoogleGenAI | null,
): void {
  const visionJsonParser = express.json({ limit: "25mb" });

  // 0. OpenStreetMap raw street centerlines for rule-free Street Snap (cached + multi-mirror failover)
  app.get("/api/osm/streets", async (req: Request, res: Response) => {
    const south = Number.parseFloat(String(req.query.south ?? ""));
    const west = Number.parseFloat(String(req.query.west ?? ""));
    const north = Number.parseFloat(String(req.query.north ?? ""));
    const east = Number.parseFloat(String(req.query.east ?? ""));
    if (
      !Number.isFinite(south) ||
      !Number.isFinite(west) ||
      !Number.isFinite(north) ||
      !Number.isFinite(east) ||
      south < -85 ||
      north > 85 ||
      west < -180 ||
      east > 180 ||
      north <= south ||
      east <= west
    ) {
      res.status(400).json({ error: "Invalid bounding box coordinates." });
      return;
    }
    if (north - south > 0.25 || east - west > 0.25) {
      res.status(400).json({
        error: "Bounding box too large for raw street fetch (max 0.25 deg).",
      });
      return;
    }

    const cacheKey = `${south.toFixed(4)},${west.toFixed(4)},${north.toFixed(4)},${east.toFixed(4)}`;
    const cached = streetBboxCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < STREET_CACHE_TTL_MS) {
      res.json({ ways: cached.ways, cached: true });
      return;
    }

    for (const mirror of OVERPASS_MIRRORS) {
      const ways = await fetchFromOverpassMirror(
        mirror,
        south,
        west,
        north,
        east,
        9500,
      );
      if (ways !== null) {
        cachePutStreets(cacheKey, ways);
        res.json({ ways, cached: false, source: mirror });
        return;
      }
    }

    const osmWays = await fetchFromOsmApi06(south, west, north, east, 9000);
    if (osmWays !== null) {
      cachePutStreets(cacheKey, osmWays);
      res.json({ ways: osmWays, cached: false, source: "osm-api-0.6" });
      return;
    }

    res.status(503).json({
      error:
        "OpenStreetMap street geometry servers are temporarily busy. Please try again in a moment.",
    });
  });

  // 1. Gemini Vision: Rough georeferencing of a course map image or PDF page
  app.post(
    "/api/vision/georeference",
    visionJsonParser,
    async (req: Request, res: Response) => {
      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            "Gemini API key is not configured on the server. Set GEMINI_API_KEY in Settings > Secrets, or use manual placement.",
          code: "NO_API_KEY",
        });
        return;
      }

      const { imageDataUrl, fileName } = (req.body ?? {}) as {
        imageDataUrl?: unknown;
        fileName?: unknown;
      };
      const parsed = parseDataUrl(imageDataUrl);
      if (!parsed) {
        res.status(400).json({
          error:
            "Invalid or unsupported image data URL (expected PNG, JPEG, or WebP).",
        });
        return;
      }

      try {
        const prompt = [
          "You are a precision GIS cartographer inspecting a running/marathon course map image.",
          typeof fileName === "string" && fileName.trim()
            ? `Source filename hint: "${fileName.trim().slice(0, 140)}".`
            : "",
          "Inspect the map image carefully to identify:",
          "1. The city, state/region, country, and event/race name if visible.",
          "2. Up to 10 clearly readable major street names, bridges, parks, or neighborhoods.",
          "3. The Start landmark/intersection and Finish landmark/intersection if labeled.",
          "4. The approximate geographic bounding box of the ENTIRE map image canvas (south, west, north, east in WGS84 decimal degrees). Think carefully about the real-world coordinates of the visible streets, waterfronts, highways, and landmarks near the 4 edges of the map image.",
          '5. A clean geocodeQuery string (e.g. "Boston, Massachusetts, USA" or "Grant Park, Chicago, IL") suitable for Nominatim OpenStreetMap fallback search.',
          '6. Your confidence level ("high", "medium", or "low") for the bounding box accuracy.',
          'If the map is schematic or you cannot determine real-world coordinates with high certainty, still provide your best estimate for city/region and geocodeQuery and mark confidence as "low".',
        ]
          .filter(Boolean)
          .join("\n");

        const interaction = await ai.interactions.create({
          model: GEMINI_MODEL,
          input: [
            {
              type: "image",
              mime_type: parsed.mimeType,
              data: parsed.base64,
            },
            {
              type: "text",
              text: prompt,
            },
          ],
          store: false,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: {
              type: "object",
              properties: {
                eventName: { type: "string" },
                city: { type: "string" },
                region: { type: "string" },
                country: { type: "string" },
                geocodeQuery: { type: "string" },
                startLandmark: { type: "string" },
                finishLandmark: { type: "string" },
                keyStreets: {
                  type: "array",
                  items: { type: "string" },
                },
                confidence: {
                  type: "string",
                  enum: ["high", "medium", "low"],
                },
                bounds: {
                  type: "object",
                  properties: {
                    south: { type: "number" },
                    west: { type: "number" },
                    north: { type: "number" },
                    east: { type: "number" },
                  },
                  required: ["south", "west", "north", "east"],
                },
                notes: { type: "string" },
              },
              required: [
                "eventName",
                "city",
                "geocodeQuery",
                "confidence",
                "notes",
              ],
            },
          },
        } as Parameters<typeof ai.interactions.create>[0]);

        const raw = extractInteractionText(interaction);
        if (!raw) {
          res.status(502).json({
            error: "Gemini returned an empty response for georeferencing.",
          });
          return;
        }
        const data = JSON.parse(raw) as Record<string, unknown>;
        const validBounds = isValidBounds(data.bounds) ? data.bounds : null;
        res.json({
          eventName: typeof data.eventName === "string" ? data.eventName : "",
          city: typeof data.city === "string" ? data.city : "",
          region: typeof data.region === "string" ? data.region : "",
          country: typeof data.country === "string" ? data.country : "",
          geocodeQuery:
            typeof data.geocodeQuery === "string" ? data.geocodeQuery : "",
          startLandmark:
            typeof data.startLandmark === "string" ? data.startLandmark : "",
          finishLandmark:
            typeof data.finishLandmark === "string" ? data.finishLandmark : "",
          keyStreets: Array.isArray(data.keyStreets)
            ? data.keyStreets.slice(0, 12).map(String)
            : [],
          confidence:
            data.confidence === "high" || data.confidence === "medium"
              ? data.confidence
              : "low",
          bounds: validBounds,
          notes: typeof data.notes === "string" ? data.notes : "",
        });
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : "Gemini georeference request failed.";
        const status =
          message.includes("429") || message.includes("RESOURCE_EXHAUSTED")
            ? 429
            : 502;
        res.status(status).json({ error: message });
      }
    },
  );

  // 2. Gemini Vision: Extract ordered course anchors
  app.post(
    "/api/vision/extract-course",
    visionJsonParser,
    async (req: Request, res: Response) => {
      const ai = createGeminiClient();
      if (!ai) {
        res.status(503).json({
          error:
            "Gemini API key is not configured on the server. Set GEMINI_API_KEY in Settings > Secrets.",
          code: "NO_API_KEY",
        });
        return;
      }

      const { imageDataUrl, cityHint, bounds } = (req.body ?? {}) as {
        imageDataUrl?: unknown;
        cityHint?: unknown;
        bounds?: unknown;
      };
      const parsed = parseDataUrl(imageDataUrl);
      if (!parsed) {
        res
          .status(400)
          .json({ error: "Invalid or unsupported image data URL." });
        return;
      }

      try {
        const boundsText = isValidBounds(bounds)
          ? `Current map overlay bounding box: south=${bounds.south.toFixed(5)}, west=${bounds.west.toFixed(5)}, north=${bounds.north.toFixed(5)}, east=${bounds.east.toFixed(5)}.`
          : "";

        const prompt = [
          "You are a running course cartographer tracing the marathon/race route drawn on this map image.",
          typeof cityHint === "string" && cityHint.trim()
            ? `Known city/area context: ${cityHint.trim().slice(0, 120)}.`
            : "",
          boundsText,
          "Trace the course line IN ORDER from START to FINISH, paying close attention to directional arrows, mile/km markers, loops, and out-and-back turnarounds.",
          "Extract an ordered list of 8 to 28 key route anchors (Start, major street intersections/turns, turnaround points, key mile markers, and Finish).",
          "For EACH anchor, return:",
          '- label: concise human label (e.g. "Start - Columbus Dr", "Turn onto Michigan Ave", "Mile 10 Turnaround", "Finish")',
          '- query: specific OpenStreetMap/Nominatim search query including street intersection or landmark and city (e.g. "Michigan Ave & Randolph St, Chicago")',
          '- role: one of "start", "turn", "mile", "turnaround", "finish"',
          '- mileHint: optional mile/km marker text if visible near this point (e.g. "Mile 6" or "10K")',
          "- relativeX: normalized horizontal position on this image from 0.0 (left edge) to 1.0 (right edge)",
          "- relativeY: normalized vertical position on this image from 0.0 (top edge) to 1.0 (bottom edge)",
          "Be accurate with relativeX and relativeY along the actual drawn route line so anchors can also be mapped directly onto the georeferenced overlay.",
        ]
          .filter(Boolean)
          .join("\n");

        const interaction = await ai.interactions.create({
          model: GEMINI_MODEL,
          input: [
            {
              type: "image",
              mime_type: parsed.mimeType,
              data: parsed.base64,
            },
            {
              type: "text",
              text: prompt,
            },
          ],
          store: false,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: {
              type: "object",
              properties: {
                courseName: { type: "string" },
                city: { type: "string" },
                estimatedDistanceText: { type: "string" },
                confidence: {
                  type: "string",
                  enum: ["high", "medium", "low"],
                },
                notes: { type: "string" },
                orderedAnchors: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      label: { type: "string" },
                      query: { type: "string" },
                      role: {
                        type: "string",
                        enum: ["start", "turn", "mile", "turnaround", "finish"],
                      },
                      mileHint: { type: "string" },
                      relativeX: { type: "number" },
                      relativeY: { type: "number" },
                    },
                    required: [
                      "label",
                      "query",
                      "role",
                      "relativeX",
                      "relativeY",
                    ],
                  },
                },
              },
              required: ["orderedAnchors", "confidence", "notes"],
            },
          },
        } as Parameters<typeof ai.interactions.create>[0]);

        const raw = extractInteractionText(interaction);
        if (!raw) {
          res.status(502).json({
            error:
              "Gemini returned an empty response while extracting the course.",
          });
          return;
        }
        const data = JSON.parse(raw) as Record<string, unknown>;
        const anchors = Array.isArray(data.orderedAnchors)
          ? data.orderedAnchors
              .filter(
                (a): a is Record<string, unknown> =>
                  Boolean(a) &&
                  typeof a === "object" &&
                  typeof (a as Record<string, unknown>).label === "string",
              )
              .slice(0, 32)
              .map((a) => ({
                label: String(a.label),
                query: typeof a.query === "string" ? a.query : String(a.label),
                role:
                  a.role === "start" ||
                  a.role === "turn" ||
                  a.role === "mile" ||
                  a.role === "turnaround" ||
                  a.role === "finish"
                    ? a.role
                    : "turn",
                mileHint:
                  typeof a.mileHint === "string" ? a.mileHint : undefined,
                relativeX:
                  typeof a.relativeX === "number" &&
                  Number.isFinite(a.relativeX)
                    ? Math.max(0, Math.min(1, a.relativeX))
                    : 0.5,
                relativeY:
                  typeof a.relativeY === "number" &&
                  Number.isFinite(a.relativeY)
                    ? Math.max(0, Math.min(1, a.relativeY))
                    : 0.5,
              }))
          : [];

        res.json({
          courseName:
            typeof data.courseName === "string" ? data.courseName : "",
          city: typeof data.city === "string" ? data.city : "",
          estimatedDistanceText:
            typeof data.estimatedDistanceText === "string"
              ? data.estimatedDistanceText
              : "",
          confidence:
            data.confidence === "high" || data.confidence === "medium"
              ? data.confidence
              : "low",
          notes: typeof data.notes === "string" ? data.notes : "",
          orderedAnchors: anchors,
        });
      } catch (err: unknown) {
        const message =
          err instanceof Error
            ? err.message
            : "Gemini course extraction failed.";
        const status =
          message.includes("429") || message.includes("RESOURCE_EXHAUSTED")
            ? 429
            : 502;
        res.status(status).json({ error: message });
      }
    },
  );
}
