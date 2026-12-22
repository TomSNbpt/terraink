import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "./index.ts";
import {
  catalogMeta,
  dataSources,
  gpxRoutes,
  layouts,
  products,
  themes,
  uploadedMarkers,
} from "./schema.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SEED_CONFIG_PATH = path.resolve(__dirname, "../data/config.json");
const SEED_GPX_DIR = path.resolve(__dirname, "../data/gpx");
const SEED_META_KEY = "seeded_v1";
const DATA_SOURCES_SEED_META_KEY = "data_sources_seeded_v1";
const SETTINGS_META_KEY = "app_settings";

export class LockedEntityError extends Error {
  readonly status = 423;
  readonly lockedIds: string[];

  constructor(message: string, lockedIds: string[]) {
    super(message);
    this.name = "LockedEntityError";
    this.lockedIds = lockedIds;
  }
}

export class NotFoundEntityError extends Error {
  readonly status = 404;

  constructor(message: string) {
    super(message);
    this.name = "NotFoundEntityError";
  }
}

export class ValidationEntityError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "ValidationEntityError";
  }
}

export interface GpxMetrics {
  pointCount: number;
  distanceMeters: number;
}

function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeGpxMetrics(xml: string): GpxMetrics {
  const segMatches = xml.match(/<trkseg\b[^>]*>[\s\S]*?<\/trkseg>/gi) ?? [];
  const blocks = segMatches.length > 0 ? segMatches : [xml];
  const ptPattern =
    /<(?:trkpt|rtept)\b[^>]*\blat=["']([^"']+)["'][^>]*\blon=["']([^"']+)["'][^>]*\/?>/gi;

  let pointCount = 0;
  let distanceMeters = 0;

  for (const block of blocks) {
    ptPattern.lastIndex = 0;
    let prevLat: number | null = null;
    let prevLon: number | null = null;
    let match: RegExpExecArray | null = ptPattern.exec(block);
    while (match) {
      const lat = Number(match[1]);
      const lon = Number(match[2]);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        pointCount += 1;
        if (prevLat !== null && prevLon !== null) {
          distanceMeters += haversineMeters(prevLat, prevLon, lat, lon);
        }
        prevLat = lat;
        prevLon = lon;
      }
      match = ptPattern.exec(block);
    }
  }

  return { pointCount, distanceMeters };
}

export function normalizeGpxFilenameForDb(raw: string): string {
  const base = raw.split(/[\\/]/).pop()?.trim() ?? "";
  const stem = base
    .replace(/\.gpx$/i, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${stem || "route"}.gpx`.toLowerCase();
}

export function stripGpxCopySuffixForDb(raw: string): string {
  return (raw.split(/[\\/]/).pop() ?? raw)
    .replace(/\.gpx$/i, "")
    .replace(/(?:\s*\(\d{1,3}\)|-\d{1,3})$/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

let seedPromise: Promise<void> | null = null;

export async function ensureCatalogSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runOneTimeSeed().catch((error) => {
      seedPromise = null;
      throw error;
    });
  }
  return seedPromise;
}

const DEFAULT_DATA_SOURCES: Array<typeof dataSources.$inferInsert> = [
  {
    id: "nh-granit-lakes",
    name: "NH GRANIT Lake Bathymetry",
    category: "bathymetry",
    providerType: "arcgis_polygons",
    endpointUrl:
      "https://nhgeodata.unh.edu/nhgeodata/rest/services/EDP/Bathymetry_Lakes/MapServer/1",
    regionLabel: "New Hampshire, USA",
    bboxWest: -72.6,
    bboxSouth: 42.68,
    bboxEast: -70.58,
    bboxNorth: 45.32,
    depthUnit: "feet",
    minField: "DEPTHMIN",
    maxField: "DEPTHMAX",
    priority: 100,
    enabled: true,
    isBuiltin: true,
    notes:
      "NHDES & NH Fish and Game lake depth contour polygons (Layer 1). Auto-merged over NOAA for NH lakes; Layer 0 provides polyline contours.",
    isLocked: false,
  },
  {
    id: "noaa-global-bathymetry",
    name: "NOAA NCEI Global Mosaic",
    category: "bathymetry",
    providerType: "arcgis_image",
    endpointUrl:
      "https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_global_mosaic/ImageServer",
    regionLabel: "Global Oceans & Great Lakes",
    bboxWest: -180,
    bboxSouth: -85,
    bboxEast: 180,
    bboxNorth: 85,
    depthUnit: "meters",
    minField: "",
    maxField: "",
    priority: 10,
    enabled: true,
    isBuiltin: true,
    notes:
      "Default global ocean, US coastal, and Great Lakes topobathymetric DEM mosaic (fallback: Mapzen Terrarium).",
    isLocked: false,
  },
  {
    id: "aws-terrarium-elevation",
    name: "AWS / Mapzen Terrarium DEM",
    category: "elevation",
    providerType: "xyz_terrarium",
    endpointUrl:
      "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
    regionLabel: "Global Land",
    bboxWest: -180,
    bboxSouth: -85,
    bboxEast: 180,
    bboxNorth: 85,
    depthUnit: "meters",
    minField: "",
    maxField: "",
    priority: 10,
    enabled: true,
    isBuiltin: true,
    notes:
      "Default global land elevation DEM used by Paper Cut Elevation, 3D terrain, hillshade, and contours.",
    isLocked: false,
  },
  {
    id: "usgs-inland-bathymetry",
    name: "USGS Inland Bathymetry (National Map)",
    category: "bathymetry",
    providerType: "reference",
    endpointUrl:
      "https://partnerships.nationalmap.gov/arcgis/rest/services/USGS_Inland_Bathymetry/MapServer",
    regionLabel: "United States (Inventory)",
    bboxWest: -125,
    bboxSouth: 24,
    bboxEast: -66,
    bboxNorth: 50,
    depthUnit: "meters",
    minField: "",
    maxField: "",
    priority: 20,
    enabled: false,
    isBuiltin: true,
    notes:
      "National inventory reference service for US inland lake bathymetry surveys.",
    isLocked: false,
  },
];

async function ensureDefaultDataSourcesSeeded(): Promise<void> {
  const existing = await db
    .select()
    .from(catalogMeta)
    .where(eq(catalogMeta.key, DATA_SOURCES_SEED_META_KEY));
  if (existing.length > 0) {
    return;
  }
  await db
    .insert(dataSources)
    .values(DEFAULT_DATA_SOURCES)
    .onConflictDoNothing();
  await db
    .insert(catalogMeta)
    .values({
      key: DATA_SOURCES_SEED_META_KEY,
      value: {
        seededAt: new Date().toISOString(),
        count: DEFAULT_DATA_SOURCES.length,
      },
    })
    .onConflictDoNothing();
}

async function runOneTimeSeed(): Promise<void> {
  try {
    await ensureDefaultDataSourcesSeeded();

    const existingMeta = await db
      .select()
      .from(catalogMeta)
      .where(eq(catalogMeta.key, SEED_META_KEY));

    if (existingMeta.length > 0) {
      return;
    }

    let rawConfig: {
      themes?: Record<string, Record<string, unknown>>;
      layouts?: {
        defaultLayoutId?: string;
        categories?: Array<{
          id: string;
          name: string;
          layouts?: Array<Record<string, unknown>>;
        }>;
      };
      presets?: Array<Record<string, unknown>>;
    } = {};

    if (fs.existsSync(SEED_CONFIG_PATH)) {
      rawConfig = JSON.parse(fs.readFileSync(SEED_CONFIG_PATH, "utf8"));
    }

    // 1. Seed Themes
    const themeEntries = Object.entries(rawConfig.themes ?? {});
    if (themeEntries.length > 0) {
      await db
        .insert(themes)
        .values(
          themeEntries.map(([id, data], idx) => ({
            id,
            name:
              typeof data.name === "string" && data.name.trim()
                ? data.name.trim()
                : id,
            description:
              typeof data.description === "string" ? data.description : "",
            colors: {
              ui: data.ui ?? {},
              map: data.map ?? {},
            },
            isLocked: false,
            sortOrder: idx,
          })),
        )
        .onConflictDoNothing();
    }

    // 2. Seed Layouts
    const layoutRows: Array<typeof layouts.$inferInsert> = [];
    let layoutSort = 0;
    for (const category of rawConfig.layouts?.categories ?? []) {
      const categoryId = String(category.id ?? "custom").trim() || "custom";
      const categoryName =
        String(category.name ?? categoryId).trim() || categoryId;
      for (const item of category.layouts ?? []) {
        const id = String(item.id ?? "").trim();
        if (!id) continue;
        layoutRows.push({
          id,
          categoryId,
          categoryName,
          name: String(item.name ?? id),
          description: String(item.description ?? ""),
          width: Number(item.width) || 18,
          height: Number(item.height) || 24,
          unit:
            item.unit === "px" || item.unit === "cm" || item.unit === "in"
              ? item.unit
              : "in",
          posterWidthCm: Number(item.posterWidthCm) || 45.72,
          posterHeightCm: Number(item.posterHeightCm) || 60.96,
          guides: Array.isArray(item.guides) ? item.guides : null,
          isLocked: false,
          sortOrder: layoutSort++,
        });
      }
    }
    if (layoutRows.length > 0) {
      await db.insert(layouts).values(layoutRows).onConflictDoNothing();
    }

    // 3. Seed GPX Files from src/data/gpx/
    if (fs.existsSync(SEED_GPX_DIR)) {
      const files = fs
        .readdirSync(SEED_GPX_DIR, { withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.gpx$/i.test(entry.name))
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b));

      const gpxRows: Array<typeof gpxRoutes.$inferInsert> = [];
      for (const filename of files) {
        const resolved = path.resolve(SEED_GPX_DIR, filename);
        if (!resolved.startsWith(SEED_GPX_DIR + path.sep)) continue;
        const xml = fs.readFileSync(resolved, "utf8");
        if (!xml.trim()) continue;
        const metrics = computeGpxMetrics(xml);
        gpxRows.push({
          id: filename,
          filename,
          name: filename.replace(/\.gpx$/i, ""),
          xml,
          pointCount: metrics.pointCount,
          distanceMeters: metrics.distanceMeters,
          isLocked: false,
        });
      }
      if (gpxRows.length > 0) {
        await db.insert(gpxRoutes).values(gpxRows).onConflictDoNothing();
      }
    }

    // 4. Seed Products (Presets)
    const presetRows: Array<typeof products.$inferInsert> = [];
    for (let i = 0; i < (rawConfig.presets ?? []).length; i++) {
      const item = rawConfig.presets![i]!;
      const id = String(item.id ?? "").trim();
      if (!id) continue;
      presetRows.push({
        id,
        name: String(item.name ?? id),
        snapshot: (item.snapshot ?? {}) as Record<string, unknown>,
        isLocked: false,
        sortOrder: i,
        createdAt:
          typeof item.createdAt === "string"
            ? new Date(item.createdAt)
            : new Date(),
        updatedAt:
          typeof item.updatedAt === "string"
            ? new Date(item.updatedAt)
            : new Date(),
      });
    }
    if (presetRows.length > 0) {
      await db.insert(products).values(presetRows).onConflictDoNothing();
    }

    // 5. Seed Default Settings & Seed Marker
    await db
      .insert(catalogMeta)
      .values([
        {
          key: SETTINGS_META_KEY,
          value: {
            bleedInches: 0.125,
            defaultLayoutId: rawConfig.layouts?.defaultLayoutId ?? "18x24",
          },
        },
        {
          key: SEED_META_KEY,
          value: {
            seededAt: new Date().toISOString(),
            themeCount: themeEntries.length,
            layoutCount: layoutRows.length,
            productCount: presetRows.length,
          },
        },
      ])
      .onConflictDoNothing();
  } catch (error) {
    console.error("[db/catalog] Failed to seed initial catalog:", error);
    throw new Error("Failed to initialize database catalog.");
  }
}

export async function getBootstrapCatalog() {
  await ensureCatalogSeeded();
  try {
    const [
      themeRows,
      layoutRows,
      gpxRows,
      markerRows,
      productRows,
      dataSourceRows,
      settingsRows,
    ] = await Promise.all([
      db.select().from(themes).orderBy(asc(themes.sortOrder), asc(themes.name)),
      db
        .select()
        .from(layouts)
        .orderBy(asc(layouts.sortOrder), asc(layouts.name)),
      db
        .select({
          id: gpxRoutes.id,
          filename: gpxRoutes.filename,
          name: gpxRoutes.name,
          pointCount: gpxRoutes.pointCount,
          distanceMeters: gpxRoutes.distanceMeters,
          isLocked: gpxRoutes.isLocked,
          createdAt: gpxRoutes.createdAt,
          updatedAt: gpxRoutes.updatedAt,
        })
        .from(gpxRoutes)
        .orderBy(asc(gpxRoutes.name)),
      db
        .select()
        .from(uploadedMarkers)
        .orderBy(asc(uploadedMarkers.label)),
      db
        .select()
        .from(products)
        .orderBy(asc(products.sortOrder), asc(products.name)),
      db
        .select()
        .from(dataSources)
        .orderBy(desc(dataSources.priority), asc(dataSources.name)),
      db
        .select()
        .from(catalogMeta)
        .where(eq(catalogMeta.key, SETTINGS_META_KEY)),
    ]);

    const settingsValue = (settingsRows[0]?.value ?? {
      bleedInches: 0.125,
      defaultLayoutId: "18x24",
    }) as { bleedInches?: number; defaultLayoutId?: string };

    return {
      themes: themeRows,
      layouts: layoutRows,
      gpxRoutes: gpxRows,
      uploadedMarkers: markerRows,
      products: productRows,
      dataSources: dataSourceRows,
      settings: {
        bleedInches:
          typeof settingsValue.bleedInches === "number"
            ? settingsValue.bleedInches
            : 0.125,
        defaultLayoutId:
          typeof settingsValue.defaultLayoutId === "string"
            ? settingsValue.defaultLayoutId
            : "18x24",
      },
    };
  } catch (error) {
    console.error("[db/catalog] Failed to load bootstrap catalog:", error);
    throw new Error("Failed to load catalog from database.");
  }
}

export async function updateAppSettings(patch: {
  bleedInches?: number;
  defaultLayoutId?: string;
}) {
  await ensureCatalogSeeded();
  try {
    const existingRows = await db
      .select()
      .from(catalogMeta)
      .where(eq(catalogMeta.key, SETTINGS_META_KEY));
    const current = (existingRows[0]?.value ?? {
      bleedInches: 0.125,
      defaultLayoutId: "18x24",
    }) as Record<string, unknown>;
    const nextValue = {
      ...current,
      ...(typeof patch.bleedInches === "number" &&
      Number.isFinite(patch.bleedInches)
        ? { bleedInches: patch.bleedInches }
        : {}),
      ...(typeof patch.defaultLayoutId === "string" &&
      patch.defaultLayoutId.trim()
        ? { defaultLayoutId: patch.defaultLayoutId.trim() }
        : {}),
    };
    await db
      .insert(catalogMeta)
      .values({
        key: SETTINGS_META_KEY,
        value: nextValue,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: catalogMeta.key,
        set: {
          value: nextValue,
          updatedAt: new Date(),
        },
      });
    return nextValue;
  } catch (error) {
    console.error("[db/catalog] Failed to update settings:", error);
    throw new Error("Failed to save settings.");
  }
}

/* ────────────────── Themes ────────────────── */

export async function createTheme(input: {
  id: string;
  name: string;
  description?: string;
  colors: Record<string, unknown>;
  isLocked?: boolean;
}) {
  await ensureCatalogSeeded();
  try {
    const rows = await db
      .insert(themes)
      .values({
        id: input.id,
        name: input.name.trim(),
        description: (input.description ?? "").trim(),
        colors: input.colors,
        isLocked: Boolean(input.isLocked),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: themes.id,
        set: {
          name: input.name.trim(),
          description: (input.description ?? "").trim(),
          colors: input.colors,
          updatedAt: new Date(),
        },
      })
      .returning();
    return rows[0]!;
  } catch (error) {
    console.error("[db/themes] createTheme failed:", error);
    throw new Error("Failed to save theme.");
  }
}

export async function updateTheme(
  id: string,
  changes: {
    name?: string;
    description?: string;
    colors?: Record<string, unknown>;
    isLocked?: boolean;
  },
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  try {
    const existing = await db.select().from(themes).where(eq(themes.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("Theme not found.");

    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.name}" is locked. Confirm to apply changes.`,
        [id],
      );
    }

    const rows = await db
      .update(themes)
      .set({
        ...(typeof changes.name === "string" && changes.name.trim()
          ? { name: changes.name.trim() }
          : {}),
        ...(typeof changes.description === "string"
          ? { description: changes.description.trim() }
          : {}),
        ...(changes.colors ? { colors: changes.colors } : {}),
        ...(typeof changes.isLocked === "boolean"
          ? { isLocked: changes.isLocked }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(themes.id, id))
      .returning();
    return rows[0]!;
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError
    ) {
      throw error;
    }
    console.error("[db/themes] updateTheme failed:", error);
    throw new Error("Failed to update theme.");
  }
}

export async function deleteTheme(id: string, confirmLocked = false) {
  await ensureCatalogSeeded();
  try {
    const existing = await db.select().from(themes).where(eq(themes.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("Theme not found.");
    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.name}" is locked. Confirm before deleting.`,
        [id],
      );
    }
    await db.delete(themes).where(eq(themes.id, id));
    return { deletedId: id };
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError
    ) {
      throw error;
    }
    console.error("[db/themes] deleteTheme failed:", error);
    throw new Error("Failed to delete theme.");
  }
}

export async function bulkThemesAction(
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  if (ids.length === 0) return { affected: 0 };
  try {
    const rows = await db.select().from(themes).where(inArray(themes.id, ids));
    const lockedRows = rows.filter((r) => r.isLocked);
    if (
      (action === "delete" || action === "unlock") &&
      lockedRows.length > 0 &&
      !confirmLocked
    ) {
      throw new LockedEntityError(
        `${lockedRows.length} selected theme(s) are locked. Confirm to proceed.`,
        lockedRows.map((r) => r.id),
      );
    }
    if (action === "delete") {
      await db.delete(themes).where(inArray(themes.id, ids));
    } else {
      await db
        .update(themes)
        .set({ isLocked: action === "lock", updatedAt: new Date() })
        .where(inArray(themes.id, ids));
    }
    return { affected: rows.length };
  } catch (error) {
    if (error instanceof LockedEntityError) throw error;
    console.error("[db/themes] bulkThemesAction failed:", error);
    throw new Error("Bulk theme update failed.");
  }
}

/* ────────────────── Layouts ────────────────── */

export async function createLayout(input: {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  description?: string;
  width: number;
  height: number;
  unit: "in" | "px" | "cm";
  posterWidthCm: number;
  posterHeightCm: number;
  guides?: unknown[] | null;
  isLocked?: boolean;
}) {
  await ensureCatalogSeeded();
  try {
    const rows = await db
      .insert(layouts)
      .values({
        id: input.id,
        categoryId: input.categoryId,
        categoryName: input.categoryName,
        name: input.name.trim(),
        description: (input.description ?? "").trim(),
        width: input.width,
        height: input.height,
        unit: input.unit,
        posterWidthCm: input.posterWidthCm,
        posterHeightCm: input.posterHeightCm,
        guides: input.guides ?? null,
        isLocked: Boolean(input.isLocked),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: layouts.id,
        set: {
          name: input.name.trim(),
          description: (input.description ?? "").trim(),
          categoryId: input.categoryId,
          categoryName: input.categoryName,
          width: input.width,
          height: input.height,
          unit: input.unit,
          posterWidthCm: input.posterWidthCm,
          posterHeightCm: input.posterHeightCm,
          guides: input.guides ?? null,
          updatedAt: new Date(),
        },
      })
      .returning();
    return rows[0]!;
  } catch (error) {
    console.error("[db/layouts] createLayout failed:", error);
    throw new Error("Failed to save layout.");
  }
}

export async function updateLayout(
  id: string,
  changes: {
    name?: string;
    description?: string;
    categoryId?: string;
    categoryName?: string;
    isLocked?: boolean;
  },
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  try {
    const existing = await db.select().from(layouts).where(eq(layouts.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("Layout not found.");
    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.name}" is locked. Confirm to apply changes.`,
        [id],
      );
    }
    const rows = await db
      .update(layouts)
      .set({
        ...(typeof changes.name === "string" && changes.name.trim()
          ? { name: changes.name.trim() }
          : {}),
        ...(typeof changes.description === "string"
          ? { description: changes.description.trim() }
          : {}),
        ...(typeof changes.categoryId === "string" && changes.categoryId.trim()
          ? { categoryId: changes.categoryId.trim() }
          : {}),
        ...(typeof changes.categoryName === "string" &&
        changes.categoryName.trim()
          ? { categoryName: changes.categoryName.trim() }
          : {}),
        ...(typeof changes.isLocked === "boolean"
          ? { isLocked: changes.isLocked }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(layouts.id, id))
      .returning();
    return rows[0]!;
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError
    ) {
      throw error;
    }
    console.error("[db/layouts] updateLayout failed:", error);
    throw new Error("Failed to update layout.");
  }
}

export async function deleteLayout(id: string, confirmLocked = false) {
  await ensureCatalogSeeded();
  try {
    const existing = await db.select().from(layouts).where(eq(layouts.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("Layout not found.");
    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.name}" is locked. Confirm before deleting.`,
        [id],
      );
    }
    await db.delete(layouts).where(eq(layouts.id, id));
    return { deletedId: id };
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError
    ) {
      throw error;
    }
    console.error("[db/layouts] deleteLayout failed:", error);
    throw new Error("Failed to delete layout.");
  }
}

export async function bulkLayoutsAction(
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  if (ids.length === 0) return { affected: 0 };
  try {
    const rows = await db
      .select()
      .from(layouts)
      .where(inArray(layouts.id, ids));
    const lockedRows = rows.filter((r) => r.isLocked);
    if (
      (action === "delete" || action === "unlock") &&
      lockedRows.length > 0 &&
      !confirmLocked
    ) {
      throw new LockedEntityError(
        `${lockedRows.length} selected layout(s) are locked. Confirm to proceed.`,
        lockedRows.map((r) => r.id),
      );
    }
    if (action === "delete") {
      await db.delete(layouts).where(inArray(layouts.id, ids));
    } else {
      await db
        .update(layouts)
        .set({ isLocked: action === "lock", updatedAt: new Date() })
        .where(inArray(layouts.id, ids));
    }
    return { affected: rows.length };
  } catch (error) {
    if (error instanceof LockedEntityError) throw error;
    console.error("[db/layouts] bulkLayoutsAction failed:", error);
    throw new Error("Bulk layout update failed.");
  }
}

/* ────────────────── GPX Routes ────────────────── */

export async function findGpxRouteXmlByLookup(lookup: string) {
  await ensureCatalogSeeded();
  try {
    const trimmed = lookup.trim();
    if (!trimmed) return null;

    // 1. Direct ID or exact filename match
    const direct = await db
      .select()
      .from(gpxRoutes)
      .where(eq(gpxRoutes.id, trimmed));
    if (direct[0]) return direct[0];

    const byFilename = await db
      .select()
      .from(gpxRoutes)
      .where(eq(gpxRoutes.filename, trimmed));
    if (byFilename[0]) return byFilename[0];

    // 2. Fuzzy case-insensitive / normalized / copy-suffix-stripped match
    const allMeta = await db
      .select({
        id: gpxRoutes.id,
        filename: gpxRoutes.filename,
      })
      .from(gpxRoutes);

    const lowerReq = trimmed.toLowerCase();
    const normReq = normalizeGpxFilenameForDb(trimmed);
    const stemReq = stripGpxCopySuffixForDb(trimmed);

    const matched =
      allMeta.find((row) => row.filename.toLowerCase() === lowerReq) ??
      allMeta.find(
        (row) => normalizeGpxFilenameForDb(row.filename) === normReq,
      ) ??
      (stemReq
        ? allMeta.find(
            (row) => stripGpxCopySuffixForDb(row.filename) === stemReq,
          )
        : undefined);

    if (!matched) return null;
    const rows = await db
      .select()
      .from(gpxRoutes)
      .where(eq(gpxRoutes.id, matched.id));
    return rows[0] ?? null;
  } catch (error) {
    console.error("[db/gpx] findGpxRouteXmlByLookup failed:", error);
    throw new Error("Failed to fetch GPX route.");
  }
}

export async function upsertGpxRoute(input: {
  id?: string;
  filename: string;
  name?: string;
  xml: string;
  isLocked?: boolean;
}) {
  await ensureCatalogSeeded();
  const cleanFilename = input.filename.split(/[\\/]/).pop()?.trim() ?? "";
  if (!cleanFilename || !/\.gpx$/i.test(cleanFilename)) {
    throw new ValidationEntityError("A valid .gpx filename is required.");
  }
  if (!/(<gpx\b|<trkpt\b|<rtept\b)/i.test(input.xml)) {
    throw new ValidationEntityError("Invalid GPX XML content.");
  }

  const metrics = computeGpxMetrics(input.xml);
  const id = (input.id?.trim() || cleanFilename).slice(0, 180);
  const name =
    input.name?.trim() || cleanFilename.replace(/\.gpx$/i, "").trim() || id;

  try {
    const rows = await db
      .insert(gpxRoutes)
      .values({
        id,
        filename: cleanFilename,
        name,
        xml: input.xml,
        pointCount: metrics.pointCount,
        distanceMeters: metrics.distanceMeters,
        isLocked: Boolean(input.isLocked),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: gpxRoutes.filename,
        set: {
          name,
          xml: input.xml,
          pointCount: metrics.pointCount,
          distanceMeters: metrics.distanceMeters,
          updatedAt: new Date(),
        },
      })
      .returning({
        id: gpxRoutes.id,
        filename: gpxRoutes.filename,
        name: gpxRoutes.name,
        pointCount: gpxRoutes.pointCount,
        distanceMeters: gpxRoutes.distanceMeters,
        isLocked: gpxRoutes.isLocked,
        createdAt: gpxRoutes.createdAt,
        updatedAt: gpxRoutes.updatedAt,
      });
    return rows[0]!;
  } catch (error) {
    console.error("[db/gpx] upsertGpxRoute failed:", error);
    throw new Error("Failed to save GPX route.");
  }
}

export async function duplicateGpxRoute(sourceId: string, newName: string) {
  await ensureCatalogSeeded();
  try {
    const sourceRows = await db
      .select()
      .from(gpxRoutes)
      .where(eq(gpxRoutes.id, sourceId));
    const source = sourceRows[0];
    if (!source) throw new NotFoundEntityError("GPX route not found.");

    const cleanName = newName.trim() || `${source.name} Copy`;
    const baseSlug = cleanName
      .replace(/\.gpx$/i, "")
      .replace(/[^a-zA-Z0-9._ -]+/g, "-")
      .replace(/-+/g, "-")
      .trim();
    const filename = `${baseSlug || "route"}-${Date.now().toString(36)}.gpx`;

    const rows = await db
      .insert(gpxRoutes)
      .values({
        id: filename,
        filename,
        name: cleanName,
        xml: source.xml,
        pointCount: source.pointCount,
        distanceMeters: source.distanceMeters,
        isLocked: false,
      })
      .returning({
        id: gpxRoutes.id,
        filename: gpxRoutes.filename,
        name: gpxRoutes.name,
        pointCount: gpxRoutes.pointCount,
        distanceMeters: gpxRoutes.distanceMeters,
        isLocked: gpxRoutes.isLocked,
        createdAt: gpxRoutes.createdAt,
        updatedAt: gpxRoutes.updatedAt,
      });
    return rows[0]!;
  } catch (error) {
    if (error instanceof NotFoundEntityError) throw error;
    console.error("[db/gpx] duplicateGpxRoute failed:", error);
    throw new Error("Failed to duplicate GPX route.");
  }
}

export async function updateGpxRoute(
  id: string,
  changes: { name?: string; isLocked?: boolean },
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  try {
    const existing = await db
      .select({
        id: gpxRoutes.id,
        name: gpxRoutes.name,
        isLocked: gpxRoutes.isLocked,
      })
      .from(gpxRoutes)
      .where(eq(gpxRoutes.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("GPX route not found.");
    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.name}" is locked. Confirm to apply changes.`,
        [id],
      );
    }

    const rows = await db
      .update(gpxRoutes)
      .set({
        ...(typeof changes.name === "string" && changes.name.trim()
          ? { name: changes.name.trim() }
          : {}),
        ...(typeof changes.isLocked === "boolean"
          ? { isLocked: changes.isLocked }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(gpxRoutes.id, id))
      .returning({
        id: gpxRoutes.id,
        filename: gpxRoutes.filename,
        name: gpxRoutes.name,
        pointCount: gpxRoutes.pointCount,
        distanceMeters: gpxRoutes.distanceMeters,
        isLocked: gpxRoutes.isLocked,
        createdAt: gpxRoutes.createdAt,
        updatedAt: gpxRoutes.updatedAt,
      });
    return rows[0]!;
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError
    ) {
      throw error;
    }
    console.error("[db/gpx] updateGpxRoute failed:", error);
    throw new Error("Failed to update GPX route.");
  }
}

export async function deleteGpxRoute(id: string, confirmLocked = false) {
  await ensureCatalogSeeded();
  try {
    const existing = await db
      .select({
        id: gpxRoutes.id,
        name: gpxRoutes.name,
        isLocked: gpxRoutes.isLocked,
      })
      .from(gpxRoutes)
      .where(eq(gpxRoutes.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("GPX route not found.");
    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.name}" is locked. Confirm before deleting.`,
        [id],
      );
    }
    await db.delete(gpxRoutes).where(eq(gpxRoutes.id, id));
    return { deletedId: id };
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError
    ) {
      throw error;
    }
    console.error("[db/gpx] deleteGpxRoute failed:", error);
    throw new Error("Failed to delete GPX route.");
  }
}

export async function bulkGpxRoutesAction(
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  if (ids.length === 0) return { affected: 0 };
  try {
    const rows = await db
      .select({ id: gpxRoutes.id, isLocked: gpxRoutes.isLocked })
      .from(gpxRoutes)
      .where(inArray(gpxRoutes.id, ids));
    const lockedRows = rows.filter((r) => r.isLocked);
    if (
      (action === "delete" || action === "unlock") &&
      lockedRows.length > 0 &&
      !confirmLocked
    ) {
      throw new LockedEntityError(
        `${lockedRows.length} selected GPX route(s) are locked. Confirm to proceed.`,
        lockedRows.map((r) => r.id),
      );
    }
    if (action === "delete") {
      await db.delete(gpxRoutes).where(inArray(gpxRoutes.id, ids));
    } else {
      await db
        .update(gpxRoutes)
        .set({ isLocked: action === "lock", updatedAt: new Date() })
        .where(inArray(gpxRoutes.id, ids));
    }
    return { affected: rows.length };
  } catch (error) {
    if (error instanceof LockedEntityError) throw error;
    console.error("[db/gpx] bulkGpxRoutesAction failed:", error);
    throw new Error("Bulk GPX route update failed.");
  }
}

/* ────────────────── Uploaded Markers ────────────────── */

export async function createUploadedMarker(input: {
  id: string;
  label: string;
  svgDataUrl: string;
  isLocked?: boolean;
}) {
  await ensureCatalogSeeded();
  if (
    !input.svgDataUrl.startsWith("data:image/") &&
    !input.svgDataUrl.startsWith("data:application/")
  ) {
    throw new ValidationEntityError("Marker icon must be a valid data URL.");
  }
  try {
    const rows = await db
      .insert(uploadedMarkers)
      .values({
        id: input.id,
        label: input.label.trim() || "Custom Marker",
        svgDataUrl: input.svgDataUrl,
        isLocked: Boolean(input.isLocked),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: uploadedMarkers.id,
        set: {
          label: input.label.trim() || "Custom Marker",
          svgDataUrl: input.svgDataUrl,
          updatedAt: new Date(),
        },
      })
      .returning();
    return rows[0]!;
  } catch (error) {
    console.error("[db/markers] createUploadedMarker failed:", error);
    throw new Error("Failed to save uploaded marker.");
  }
}

export async function updateUploadedMarker(
  id: string,
  changes: { label?: string; isLocked?: boolean },
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  try {
    const existing = await db
      .select()
      .from(uploadedMarkers)
      .where(eq(uploadedMarkers.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("Uploaded marker not found.");
    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.label}" is locked. Confirm to apply changes.`,
        [id],
      );
    }

    const rows = await db
      .update(uploadedMarkers)
      .set({
        ...(typeof changes.label === "string" && changes.label.trim()
          ? { label: changes.label.trim() }
          : {}),
        ...(typeof changes.isLocked === "boolean"
          ? { isLocked: changes.isLocked }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(uploadedMarkers.id, id))
      .returning();
    return rows[0]!;
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError
    ) {
      throw error;
    }
    console.error("[db/markers] updateUploadedMarker failed:", error);
    throw new Error("Failed to update uploaded marker.");
  }
}

export async function deleteUploadedMarker(id: string, confirmLocked = false) {
  await ensureCatalogSeeded();
  try {
    const existing = await db
      .select()
      .from(uploadedMarkers)
      .where(eq(uploadedMarkers.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("Uploaded marker not found.");
    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.label}" is locked. Confirm before deleting.`,
        [id],
      );
    }
    await db.delete(uploadedMarkers).where(eq(uploadedMarkers.id, id));
    return { deletedId: id };
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError
    ) {
      throw error;
    }
    console.error("[db/markers] deleteUploadedMarker failed:", error);
    throw new Error("Failed to delete uploaded marker.");
  }
}

export async function bulkUploadedMarkersAction(
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  if (ids.length === 0) return { affected: 0 };
  try {
    const rows = await db
      .select()
      .from(uploadedMarkers)
      .where(inArray(uploadedMarkers.id, ids));
    const lockedRows = rows.filter((r) => r.isLocked);
    if (
      (action === "delete" || action === "unlock") &&
      lockedRows.length > 0 &&
      !confirmLocked
    ) {
      throw new LockedEntityError(
        `${lockedRows.length} selected marker(s) are locked. Confirm to proceed.`,
        lockedRows.map((r) => r.id),
      );
    }
    if (action === "delete") {
      await db.delete(uploadedMarkers).where(inArray(uploadedMarkers.id, ids));
    } else {
      await db
        .update(uploadedMarkers)
        .set({ isLocked: action === "lock", updatedAt: new Date() })
        .where(inArray(uploadedMarkers.id, ids));
    }
    return { affected: rows.length };
  } catch (error) {
    if (error instanceof LockedEntityError) throw error;
    console.error("[db/markers] bulkUploadedMarkersAction failed:", error);
    throw new Error("Bulk marker update failed.");
  }
}

/* ────────────────── Products ────────────────── */

async function reconcileProductGpxAttachments(
  snapshot: Record<string, unknown> | undefined,
  attachments:
    | Array<{ filename: string; name?: string; xml: string }>
    | undefined,
): Promise<Record<string, unknown> | undefined> {
  if (!attachments || attachments.length === 0) {
    return snapshot;
  }

  const existingMeta = await db
    .select({
      id: gpxRoutes.id,
      filename: gpxRoutes.filename,
    })
    .from(gpxRoutes);

  const byExactLower = new Map<string, string>();
  const byNormalized = new Map<string, string>();
  for (const row of existingMeta) {
    const lower = row.filename.trim().toLowerCase();
    if (!byExactLower.has(lower)) {
      byExactLower.set(lower, row.filename);
    }
    const norm = normalizeGpxFilenameForDb(row.filename);
    if (!byNormalized.has(norm)) {
      byNormalized.set(norm, row.filename);
    }
  }

  const filenameRemap = new Map<string, string>();

  for (const attachment of attachments) {
    const clean = attachment.filename.split(/[\\/]/).pop()?.trim() ?? "";
    if (!clean) continue;
    const lower = clean.toLowerCase();
    const norm = normalizeGpxFilenameForDb(clean);
    const existingFilename = byExactLower.get(lower) ?? byNormalized.get(norm);

    if (existingFilename) {
      // Reuse the existing DB GPX record (preserving its display name & avoiding duplicates).
      filenameRemap.set(lower, existingFilename);
      filenameRemap.set(norm, existingFilename);
      continue;
    }

    const inserted = await upsertGpxRoute({
      filename: clean,
      name: attachment.name,
      xml: attachment.xml,
    });
    byExactLower.set(inserted.filename.toLowerCase(), inserted.filename);
    byNormalized.set(
      normalizeGpxFilenameForDb(inserted.filename),
      inserted.filename,
    );
  }

  if (!snapshot || filenameRemap.size === 0 || !Array.isArray(snapshot.routes)) {
    return snapshot;
  }

  let didRemap = false;
  const updatedRoutes = snapshot.routes.map((route) => {
    if (!route || typeof route !== "object") return route;
    const rec = route as Record<string, unknown>;
    const raw =
      typeof rec.gpxFile === "string" && rec.gpxFile.trim()
        ? rec.gpxFile
        : typeof rec.sourceFilename === "string" && rec.sourceFilename.trim()
          ? rec.sourceFilename
          : null;
    if (!raw) return route;
    const mapped =
      filenameRemap.get(raw.trim().toLowerCase()) ??
      filenameRemap.get(normalizeGpxFilenameForDb(raw));
    if (!mapped || (rec.gpxFile === mapped && rec.sourceFilename === mapped)) {
      return route;
    }
    didRemap = true;
    return {
      ...rec,
      gpxFile: mapped,
      sourceFilename: mapped,
    };
  });

  return didRemap ? { ...snapshot, routes: updatedRoutes } : snapshot;
}

export async function createProduct(input: {
  id: string;
  name: string;
  snapshot: Record<string, unknown>;
  gpxAttachments?: Array<{ filename: string; name?: string; xml: string }>;
  isLocked?: boolean;
}) {
  await ensureCatalogSeeded();
  try {
    const reconciledSnapshot =
      (await reconcileProductGpxAttachments(
        input.snapshot,
        input.gpxAttachments,
      )) ?? input.snapshot;

    const rows = await db
      .insert(products)
      .values({
        id: input.id,
        name: input.name.trim(),
        snapshot: reconciledSnapshot,
        isLocked: Boolean(input.isLocked),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: products.id,
        set: {
          name: input.name.trim(),
          snapshot: reconciledSnapshot,
          updatedAt: new Date(),
        },
      })
      .returning();
    return rows[0]!;
  } catch (error) {
    if (error instanceof ValidationEntityError) throw error;
    console.error("[db/products] createProduct failed:", error);
    throw new Error("Failed to save product.");
  }
}

export async function updateProduct(
  id: string,
  changes: {
    name?: string;
    snapshot?: Record<string, unknown>;
    gpxAttachments?: Array<{ filename: string; name?: string; xml: string }>;
    isLocked?: boolean;
  },
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  try {
    const existing = await db
      .select()
      .from(products)
      .where(eq(products.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("Product not found.");

    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.name}" is locked. Confirm to apply changes.`,
        [id],
      );
    }

    const reconciledSnapshot = await reconcileProductGpxAttachments(
      changes.snapshot,
      changes.gpxAttachments,
    );

    const rows = await db
      .update(products)
      .set({
        ...(typeof changes.name === "string" && changes.name.trim()
          ? { name: changes.name.trim() }
          : {}),
        ...(reconciledSnapshot ? { snapshot: reconciledSnapshot } : {}),
        ...(typeof changes.isLocked === "boolean"
          ? { isLocked: changes.isLocked }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(products.id, id))
      .returning();
    return rows[0]!;
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError ||
      error instanceof ValidationEntityError
    ) {
      throw error;
    }
    console.error("[db/products] updateProduct failed:", error);
    throw new Error("Failed to update product.");
  }
}

export async function deleteProduct(id: string, confirmLocked = false) {
  await ensureCatalogSeeded();
  if (id === "default") {
    throw new ValidationEntityError("The DEFAULT product cannot be deleted.");
  }
  try {
    const existing = await db
      .select()
      .from(products)
      .where(eq(products.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("Product not found.");
    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.name}" is locked. Confirm before deleting.`,
        [id],
      );
    }
    await db.delete(products).where(eq(products.id, id));
    return { deletedId: id };
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError ||
      error instanceof ValidationEntityError
    ) {
      throw error;
    }
    console.error("[db/products] deleteProduct failed:", error);
    throw new Error("Failed to delete product.");
  }
}

export async function bulkProductsAction(
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  const filteredIds =
    action === "delete" ? ids.filter((id) => id !== "default") : ids;
  if (filteredIds.length === 0) return { affected: 0 };
  try {
    const rows = await db
      .select()
      .from(products)
      .where(inArray(products.id, filteredIds));
    const lockedRows = rows.filter((r) => r.isLocked);
    if (
      (action === "delete" || action === "unlock") &&
      lockedRows.length > 0 &&
      !confirmLocked
    ) {
      throw new LockedEntityError(
        `${lockedRows.length} selected product(s) are locked. Confirm to proceed.`,
        lockedRows.map((r) => r.id),
      );
    }
    if (action === "delete") {
      await db.delete(products).where(inArray(products.id, filteredIds));
    } else {
      await db
        .update(products)
        .set({ isLocked: action === "lock", updatedAt: new Date() })
        .where(inArray(products.id, filteredIds));
    }
    return { affected: rows.length };
  } catch (error) {
    if (error instanceof LockedEntityError) throw error;
    console.error("[db/products] bulkProductsAction failed:", error);
    throw new Error("Bulk product update failed.");
  }
}

/* ────────────────── Data Sources ────────────────── */

export type DataSourceCategory = "bathymetry" | "elevation";
export type DataSourceProviderType =
  | "arcgis_polygons"
  | "arcgis_image"
  | "xyz_terrarium"
  | "reference";
export type DataSourceDepthUnit = "feet" | "meters";

const VALID_CATEGORIES = new Set<string>(["bathymetry", "elevation"]);
const VALID_PROVIDER_TYPES = new Set<string>([
  "arcgis_polygons",
  "arcgis_image",
  "xyz_terrarium",
  "reference",
]);
const VALID_DEPTH_UNITS = new Set<string>(["feet", "meters"]);

export function validatePublicHttpsEndpointUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1024) {
    throw new ValidationEntityError("A valid HTTPS endpoint URL is required.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed.replace(/\{[zxy]\}/gi, "0"));
  } catch {
    throw new ValidationEntityError("Endpoint URL is malformed.");
  }
  if (parsed.protocol !== "https:") {
    throw new ValidationEntityError("Endpoint URL must use https://.");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    !host.includes(".") ||
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    /^(\d{1,3}\.){3}\d{1,3}$/.test(host) ||
    host.includes(":")
  ) {
    throw new ValidationEntityError(
      "Endpoint URL must point to a public HTTPS domain.",
    );
  }
  return trimmed;
}

function sanitizeFieldIdentifier(raw: unknown): string {
  const str = typeof raw === "string" ? raw.trim() : "";
  if (!str) return "";
  if (!/^[A-Za-z0-9_]{1,64}$/.test(str)) {
    throw new ValidationEntityError(
      "Attribute field names may only contain letters, numbers, and underscores.",
    );
  }
  return str;
}

function clampCoord(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

export async function listEnabledDataSources(category?: DataSourceCategory) {
  await ensureCatalogSeeded();
  try {
    const rows = await db
      .select()
      .from(dataSources)
      .orderBy(desc(dataSources.priority), asc(dataSources.name));
    return rows.filter(
      (row) => row.enabled && (!category || row.category === category),
    );
  } catch (error) {
    console.error("[db/dataSources] listEnabledDataSources failed:", error);
    return [];
  }
}

export async function createDataSource(input: {
  id: string;
  name: string;
  category?: string;
  providerType?: string;
  endpointUrl: string;
  regionLabel?: string;
  bboxWest?: number;
  bboxSouth?: number;
  bboxEast?: number;
  bboxNorth?: number;
  depthUnit?: string;
  minField?: string;
  maxField?: string;
  priority?: number;
  enabled?: boolean;
  notes?: string;
  isLocked?: boolean;
}) {
  await ensureCatalogSeeded();
  const id = input.id.trim().slice(0, 120);
  const name = input.name.trim().slice(0, 160);
  if (!id || !name) {
    throw new ValidationEntityError("Data source requires id and name.");
  }
  const endpointUrl = validatePublicHttpsEndpointUrl(input.endpointUrl);
  const category = VALID_CATEGORIES.has(input.category ?? "")
    ? (input.category as DataSourceCategory)
    : "bathymetry";
  const providerType = VALID_PROVIDER_TYPES.has(input.providerType ?? "")
    ? (input.providerType as DataSourceProviderType)
    : "arcgis_polygons";
  const depthUnit = VALID_DEPTH_UNITS.has(input.depthUnit ?? "")
    ? (input.depthUnit as DataSourceDepthUnit)
    : "feet";
  const bboxWest = clampCoord(input.bboxWest, -180, 180, -180);
  const bboxEast = clampCoord(input.bboxEast, -180, 180, 180);
  const bboxSouth = clampCoord(input.bboxSouth, -85, 85, -85);
  const bboxNorth = clampCoord(input.bboxNorth, -85, 85, 85);
  const minField = sanitizeFieldIdentifier(input.minField ?? "");
  const maxField = sanitizeFieldIdentifier(input.maxField ?? "");
  const priority = Math.round(clampCoord(input.priority, 0, 1000, 100));
  const regionLabel = (input.regionLabel ?? "").trim().slice(0, 160);
  const notes = (input.notes ?? "").trim().slice(0, 1000);

  try {
    const rows = await db
      .insert(dataSources)
      .values({
        id,
        name,
        category,
        providerType,
        endpointUrl,
        regionLabel,
        bboxWest: Math.min(bboxWest, bboxEast),
        bboxSouth: Math.min(bboxSouth, bboxNorth),
        bboxEast: Math.max(bboxWest, bboxEast),
        bboxNorth: Math.max(bboxSouth, bboxNorth),
        depthUnit,
        minField,
        maxField,
        priority,
        enabled: input.enabled !== false,
        isBuiltin: false,
        notes,
        isLocked: Boolean(input.isLocked),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: dataSources.id,
        set: {
          name,
          category,
          providerType,
          endpointUrl,
          regionLabel,
          bboxWest: Math.min(bboxWest, bboxEast),
          bboxSouth: Math.min(bboxSouth, bboxNorth),
          bboxEast: Math.max(bboxWest, bboxEast),
          bboxNorth: Math.max(bboxSouth, bboxNorth),
          depthUnit,
          minField,
          maxField,
          priority,
          enabled: input.enabled !== false,
          notes,
          updatedAt: new Date(),
        },
      })
      .returning();
    return rows[0]!;
  } catch (error) {
    if (error instanceof ValidationEntityError) throw error;
    console.error("[db/dataSources] createDataSource failed:", error);
    throw new Error("Failed to save data source.");
  }
}

export async function updateDataSource(
  id: string,
  changes: {
    name?: string;
    category?: string;
    providerType?: string;
    endpointUrl?: string;
    regionLabel?: string;
    bboxWest?: number;
    bboxSouth?: number;
    bboxEast?: number;
    bboxNorth?: number;
    depthUnit?: string;
    minField?: string;
    maxField?: string;
    priority?: number;
    enabled?: boolean;
    notes?: string;
    isLocked?: boolean;
  },
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  try {
    const existing = await db
      .select()
      .from(dataSources)
      .where(eq(dataSources.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("Data source not found.");
    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.name}" is locked. Confirm to apply changes.`,
        [id],
      );
    }

    const nextWest =
      changes.bboxWest !== undefined
        ? clampCoord(changes.bboxWest, -180, 180, current.bboxWest)
        : current.bboxWest;
    const nextEast =
      changes.bboxEast !== undefined
        ? clampCoord(changes.bboxEast, -180, 180, current.bboxEast)
        : current.bboxEast;
    const nextSouth =
      changes.bboxSouth !== undefined
        ? clampCoord(changes.bboxSouth, -85, 85, current.bboxSouth)
        : current.bboxSouth;
    const nextNorth =
      changes.bboxNorth !== undefined
        ? clampCoord(changes.bboxNorth, -85, 85, current.bboxNorth)
        : current.bboxNorth;

    const rows = await db
      .update(dataSources)
      .set({
        ...(typeof changes.name === "string" && changes.name.trim()
          ? { name: changes.name.trim().slice(0, 160) }
          : {}),
        ...(typeof changes.category === "string" &&
        VALID_CATEGORIES.has(changes.category)
          ? { category: changes.category }
          : {}),
        ...(typeof changes.providerType === "string" &&
        VALID_PROVIDER_TYPES.has(changes.providerType)
          ? { providerType: changes.providerType }
          : {}),
        ...(typeof changes.endpointUrl === "string"
          ? { endpointUrl: validatePublicHttpsEndpointUrl(changes.endpointUrl) }
          : {}),
        ...(typeof changes.regionLabel === "string"
          ? { regionLabel: changes.regionLabel.trim().slice(0, 160) }
          : {}),
        bboxWest: Math.min(nextWest, nextEast),
        bboxEast: Math.max(nextWest, nextEast),
        bboxSouth: Math.min(nextSouth, nextNorth),
        bboxNorth: Math.max(nextSouth, nextNorth),
        ...(typeof changes.depthUnit === "string" &&
        VALID_DEPTH_UNITS.has(changes.depthUnit)
          ? { depthUnit: changes.depthUnit }
          : {}),
        ...(changes.minField !== undefined
          ? { minField: sanitizeFieldIdentifier(changes.minField) }
          : {}),
        ...(changes.maxField !== undefined
          ? { maxField: sanitizeFieldIdentifier(changes.maxField) }
          : {}),
        ...(changes.priority !== undefined
          ? {
              priority: Math.round(
                clampCoord(changes.priority, 0, 1000, current.priority),
              ),
            }
          : {}),
        ...(typeof changes.enabled === "boolean"
          ? { enabled: changes.enabled }
          : {}),
        ...(typeof changes.notes === "string"
          ? { notes: changes.notes.trim().slice(0, 1000) }
          : {}),
        ...(typeof changes.isLocked === "boolean"
          ? { isLocked: changes.isLocked }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(dataSources.id, id))
      .returning();
    return rows[0]!;
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError ||
      error instanceof ValidationEntityError
    ) {
      throw error;
    }
    console.error("[db/dataSources] updateDataSource failed:", error);
    throw new Error("Failed to update data source.");
  }
}

export async function deleteDataSource(id: string, confirmLocked = false) {
  await ensureCatalogSeeded();
  try {
    const existing = await db
      .select()
      .from(dataSources)
      .where(eq(dataSources.id, id));
    const current = existing[0];
    if (!current) throw new NotFoundEntityError("Data source not found.");
    if (current.isLocked && !confirmLocked) {
      throw new LockedEntityError(
        `"${current.name}" is locked. Confirm before deleting.`,
        [id],
      );
    }
    await db.delete(dataSources).where(eq(dataSources.id, id));
    return { deletedId: id };
  } catch (error) {
    if (
      error instanceof LockedEntityError ||
      error instanceof NotFoundEntityError
    ) {
      throw error;
    }
    console.error("[db/dataSources] deleteDataSource failed:", error);
    throw new Error("Failed to delete data source.");
  }
}

export async function bulkDataSourcesAction(
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
) {
  await ensureCatalogSeeded();
  if (ids.length === 0) return { affected: 0 };
  try {
    const rows = await db
      .select()
      .from(dataSources)
      .where(inArray(dataSources.id, ids));
    const lockedRows = rows.filter((r) => r.isLocked);
    if (
      (action === "delete" || action === "unlock") &&
      lockedRows.length > 0 &&
      !confirmLocked
    ) {
      throw new LockedEntityError(
        `${lockedRows.length} selected data source(s) are locked. Confirm to proceed.`,
        lockedRows.map((r) => r.id),
      );
    }
    if (action === "delete") {
      await db.delete(dataSources).where(inArray(dataSources.id, ids));
    } else {
      await db
        .update(dataSources)
        .set({ isLocked: action === "lock", updatedAt: new Date() })
        .where(inArray(dataSources.id, ids));
    }
    return { affected: rows.length };
  } catch (error) {
    if (error instanceof LockedEntityError) throw error;
    console.error("[db/dataSources] bulkDataSourcesAction failed:", error);
    throw new Error("Bulk data source update failed.");
  }
}

