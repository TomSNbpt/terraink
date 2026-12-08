import { haversineMeters } from "@/shared/geo/math";
import type { Coordinate } from "@/shared/geo/types";
import { gpxParser } from "./gpxParser";

export interface BundledGpxEntry {
  filename: string;
  label: string;
  distanceMeters: number;
  pointCount: number;
}

const rawBundledGpxModules = import.meta.glob("/src/data/gpx/*.gpx", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const bundledXmlByFilename = new Map<string, string>();
const bundledFilenameLookup = new Map<string, string>();
const bundledNormalizedLookup = new Map<string, string>();
const bundledStemLookup = new Map<string, string>();
const parsedSegmentsCache = new Map<string, Coordinate[][]>();

function stripCopySuffixFromStem(filename: string): string {
  const withoutExt = filename.replace(/\.gpx$/i, "").trim();
  const stripped = withoutExt
    .replace(/(?:\s*\(\d+\)|\s*-\d+)$/i, "")
    .trim();
  return stripped.toLowerCase();
}

function indexGpxEntry(filename: string, xml: string): void {
  bundledXmlByFilename.set(filename, xml);
  bundledFilenameLookup.set(filename.toLowerCase(), filename);
  const normalized = normalizeGpxFilename(filename).toLowerCase();
  if (!bundledNormalizedLookup.has(normalized)) {
    bundledNormalizedLookup.set(normalized, filename);
  }
  const stem = stripCopySuffixFromStem(filename);
  if (stem && !bundledStemLookup.has(stem)) {
    bundledStemLookup.set(stem, filename);
  }
  const normalizedStem = stripCopySuffixFromStem(normalized);
  if (normalizedStem && !bundledStemLookup.has(normalizedStem)) {
    bundledStemLookup.set(normalizedStem, filename);
  }
}

for (const [modulePath, xml] of Object.entries(rawBundledGpxModules)) {
  if (typeof xml !== "string" || xml.trim().length === 0) continue;
  const filename = modulePath.split("/").pop()?.trim();
  if (!filename) continue;
  indexGpxEntry(filename, xml);
}

export function registerRuntimeGpxFile(filename: string, xml: string): void {
  const base = filename.split(/[\\/]/).pop()?.trim();
  if (!base || typeof xml !== "string" || xml.trim().length === 0) return;
  indexGpxEntry(base, xml);
  parsedSegmentsCache.delete(base);
  cachedBundledEntries = null;
}

export function unregisterRuntimeGpxFile(filename: string): void {
  const canonical = resolveCanonicalBundledFilename(filename);
  if (!canonical) return;
  bundledXmlByFilename.delete(canonical);
  bundledFilenameLookup.delete(canonical.toLowerCase());
  parsedSegmentsCache.delete(canonical);
  cachedBundledEntries = null;
}

function cloneSegments(segments: Coordinate[][]): Coordinate[][] {
  return segments.map((segment) =>
    segment.map((point) =>
      typeof point.ele === "number" && Number.isFinite(point.ele)
        ? { lat: point.lat, lon: point.lon, ele: point.ele }
        : { lat: point.lat, lon: point.lon },
    ),
  );
}

function parseGpxXmlSegments(xml: string): Coordinate[][] {
  if (typeof DOMParser !== "undefined") {
    try {
      return gpxParser.parse(xml).segments;
    } catch {
      // Fall through to lightweight regex fallback for non-standard files.
    }
  }

  const segments: Coordinate[][] = [];
  const segMatches = xml.match(/<trkseg\b[^>]*>[\s\S]*?<\/trkseg>/gi) ?? [];
  const blocks = segMatches.length > 0 ? segMatches : [xml];
  const ptPattern =
    /<(trkpt|rtept)\b[^>]*\blat=["']([^"']+)["'][^>]*\blon=["']([^"']+)["'][^>]*?(?:\/>|>([\s\S]*?)<\/\1>)/gi;
  const elePattern = /<ele>\s*([^<\s]+)\s*<\/ele>/i;

  for (const block of blocks) {
    const points: Coordinate[] = [];
    ptPattern.lastIndex = 0;
    let match: RegExpExecArray | null = ptPattern.exec(block);
    while (match) {
      const lat = Number(match[2]);
      const lon = Number(match[3]);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const inner = match[4];
        const eleMatch = inner ? elePattern.exec(inner) : null;
        const ele = eleMatch ? Number(eleMatch[1]) : NaN;
        points.push(
          Number.isFinite(ele) ? { lat, lon, ele } : { lat, lon },
        );
      }
      match = ptPattern.exec(block);
    }
    if (points.length >= 2) {
      segments.push(points);
    }
  }

  return segments;
}

function resolveCanonicalBundledFilename(filename: string): string | null {
  const trimmed = filename.trim();
  if (!trimmed) return null;
  const base = trimmed.split(/[\\/]/).pop() ?? trimmed;
  if (bundledXmlByFilename.has(base)) return base;

  const exactLower = bundledFilenameLookup.get(base.toLowerCase());
  if (exactLower) return exactLower;

  const normalized = normalizeGpxFilename(base).toLowerCase();
  const normalizedMatch = bundledNormalizedLookup.get(normalized);
  if (normalizedMatch) return normalizedMatch;

  const stem = stripCopySuffixFromStem(base);
  if (stem) {
    const stemMatch = bundledStemLookup.get(stem);
    if (stemMatch) return stemMatch;
  }

  const normalizedStem = stripCopySuffixFromStem(normalized);
  if (normalizedStem) {
    const stemMatch = bundledStemLookup.get(normalizedStem);
    if (stemMatch) return stemMatch;
  }

  return null;
}

export function normalizeGpxFilename(
  rawName: string | undefined,
  fallbackLabel = "route",
): string {
  const baseSource = (rawName?.trim() || fallbackLabel.trim() || "route")
    .split(/[\\/]/)
    .pop()!
    .trim();

  const withoutExt = baseSource.replace(/\.gpx$/i, "");
  const cleaned = withoutExt
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return `${cleaned || "route"}.gpx`;
}

export function listBundledGpxFilenames(): string[] {
  return Array.from(bundledXmlByFilename.keys()).sort((a, b) =>
    a.localeCompare(b),
  );
}

export function getBundledGpxXml(filename: string | undefined): string | null {
  if (!filename) return null;
  const canonical = resolveCanonicalBundledFilename(filename);
  if (!canonical) return null;
  return bundledXmlByFilename.get(canonical) ?? null;
}

let cachedBundledEntries: BundledGpxEntry[] | null = null;

function computeSegmentsLengthMeters(segments: Coordinate[][]): number {
  let total = 0;
  for (const segment of segments) {
    for (let i = 1; i < segment.length; i += 1) {
      total += haversineMeters(segment[i - 1]!, segment[i]!);
    }
  }
  return total;
}

export function listBundledGpxEntries(): BundledGpxEntry[] {
  if (cachedBundledEntries) {
    return cachedBundledEntries;
  }

  const entries: BundledGpxEntry[] = [];
  for (const filename of listBundledGpxFilenames()) {
    const segments = getBundledGpxSegments(filename);
    if (!segments || segments.length === 0) continue;
    const pointCount = segments.reduce((sum, seg) => sum + seg.length, 0);
    const label = filename.replace(/\.gpx$/i, "").trim() || filename;
    entries.push({
      filename,
      label,
      distanceMeters: computeSegmentsLengthMeters(segments),
      pointCount,
    });
  }

  cachedBundledEntries = entries;
  return entries;
}

export function hasBundledGpxFile(filename: string | undefined): boolean {
  if (!filename) return false;
  return resolveCanonicalBundledFilename(filename) !== null;
}

export function getBundledGpxSegments(
  filename: string | undefined,
): Coordinate[][] | null {
  if (!filename) return null;
  const canonical = resolveCanonicalBundledFilename(filename);
  if (!canonical) return null;

  const cached = parsedSegmentsCache.get(canonical);
  if (cached) {
    return cloneSegments(cached);
  }

  const xml = bundledXmlByFilename.get(canonical);
  if (!xml) return null;

  const segments = parseGpxXmlSegments(xml);
  if (segments.length === 0) return null;

  parsedSegmentsCache.set(canonical, segments);
  return cloneSegments(segments);
}

export function doesRouteMatchBundledGpx(
  filename: string | undefined,
  segments: Coordinate[][],
): boolean {
  const bundled = getBundledGpxSegments(filename);
  if (!bundled || bundled.length !== segments.length) return false;
  for (let i = 0; i < bundled.length; i++) {
    const a = bundled[i];
    const b = segments[i];
    if (!a || !b || a.length !== b.length) return false;
    if (a.length === 0) continue;
    const firstA = a[0];
    const firstB = b[0];
    const lastA = a[a.length - 1];
    const lastB = b[b.length - 1];
    if (
      Math.abs(firstA.lat - firstB.lat) > 1e-6 ||
      Math.abs(firstA.lon - firstB.lon) > 1e-6 ||
      Math.abs(lastA.lat - lastB.lat) > 1e-6 ||
      Math.abs(lastA.lon - lastB.lon) > 1e-6
    ) {
      return false;
    }
  }
  return true;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function serializeRouteToGpxXml(
  label: string,
  segments: Coordinate[][],
): string {
  const safeName = escapeXml(label.trim() || "Route");
  const segmentXml = segments
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      const pointsXml = segment
        .map((point) =>
          typeof point.ele === "number" && Number.isFinite(point.ele)
            ? `      <trkpt lat="${point.lat}" lon="${point.lon}"><ele>${Math.round(point.ele * 100) / 100}</ele></trkpt>`
            : `      <trkpt lat="${point.lat}" lon="${point.lon}" />`,
        )
        .join("\n");
      return `    <trkseg>\n${pointsXml}\n    </trkseg>`;
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Terraink" xmlns="http://www.topografix.com/GPX/1/1">',
    "  <trk>",
    `    <name>${safeName}</name>`,
    segmentXml,
    "  </trk>",
    "</gpx>",
    "",
  ].join("\n");
}
