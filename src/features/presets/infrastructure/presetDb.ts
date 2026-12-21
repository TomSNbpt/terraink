import type { Coordinate } from "@/shared/geo/types";
import type { UserPreset } from "../domain/types";
import { normalizeGpxFilename } from "@/features/routes/infrastructure/gpxLibrary";
import {
  LEGACY_PRESETS_DB_NAME,
  openExistingIndexedDb,
} from "@/core/cache/storageMigration";

const DB_NAME = "tommap-storage";
const DB_VERSION = 1;
const PRESETS_STORE = "presets";
const TRACKS_STORE = "route-tracks";
const PRESETS_RECORD_KEY = "all-presets";
const MIGRATION_FLAG = "tommap:idb-presets-migrated-v1";

let migrationPromise: Promise<void> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PRESETS_STORE)) {
        db.createObjectStore(PRESETS_STORE);
      }
      if (!db.objectStoreNames.contains(TRACKS_STORE)) {
        db.createObjectStore(TRACKS_STORE);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

async function ensureMigrated(): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  try {
    if (
      typeof window !== "undefined" &&
      window.localStorage?.getItem(MIGRATION_FLAG)
    ) {
      return;
    }
  } catch {
    // Continue and attempt migration once per session.
  }

  if (migrationPromise) return migrationPromise;

  migrationPromise = (async () => {
    try {
      const legacyDb = await openExistingIndexedDb(LEGACY_PRESETS_DB_NAME);
      if (!legacyDb) {
        try {
          window.localStorage?.setItem(MIGRATION_FLAG, "1");
        } catch {
          // Ignore storage errors.
        }
        return;
      }

      let legacyPresets: unknown[] | null = null;
      const legacyTracks = new Map<string, Coordinate[][]>();

      try {
        if (legacyDb.objectStoreNames.contains(PRESETS_STORE)) {
          legacyPresets = await new Promise<unknown[] | null>((resolve) => {
            const tx = legacyDb.transaction(PRESETS_STORE, "readonly");
            const req = tx.objectStore(PRESETS_STORE).get(PRESETS_RECORD_KEY);
            req.onsuccess = () =>
              resolve(Array.isArray(req.result) ? (req.result as unknown[]) : null);
            req.onerror = () => resolve(null);
          });
        }

        if (legacyDb.objectStoreNames.contains(TRACKS_STORE)) {
          await new Promise<void>((resolve) => {
            const tx = legacyDb.transaction(TRACKS_STORE, "readonly");
            const req = tx.objectStore(TRACKS_STORE).openCursor();
            req.onsuccess = () => {
              const cursor = req.result;
              if (cursor) {
                if (typeof cursor.key === "string" && Array.isArray(cursor.value)) {
                  legacyTracks.set(cursor.key, cursor.value as Coordinate[][]);
                }
                cursor.continue();
              } else {
                resolve();
              }
            };
            req.onerror = () => resolve();
          });
        }
      } finally {
        legacyDb.close();
      }

      if (legacyPresets || legacyTracks.size > 0) {
        const db = await openDatabase();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([PRESETS_STORE, TRACKS_STORE], "readwrite");
          const presetsStore = tx.objectStore(PRESETS_STORE);
          const tracksStore = tx.objectStore(TRACKS_STORE);

          if (legacyPresets) {
            const existingReq = presetsStore.get(PRESETS_RECORD_KEY);
            existingReq.onsuccess = () => {
              if (!Array.isArray(existingReq.result) || existingReq.result.length === 0) {
                presetsStore.put(legacyPresets, PRESETS_RECORD_KEY);
              }
            };
          }

          for (const [key, segs] of legacyTracks.entries()) {
            tracksStore.put(segs, key);
          }

          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        });
      }

      try {
        window.localStorage?.setItem(MIGRATION_FLAG, "1");
      } catch {
        // Ignore storage errors.
      }
    } catch {
      // Never block app startup on migration errors.
    }
  })();

  return migrationPromise;
}

function cloneSegments(segments: Coordinate[][]): Coordinate[][] {
  return segments.map((seg) => seg.map((pt) => ({ lat: pt.lat, lon: pt.lon })));
}

export async function savePresetsToDb(presets: UserPreset[]): Promise<void> {
  if (!isIndexedDbAvailable()) return;

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([PRESETS_STORE, TRACKS_STORE], "readwrite");
    const presetsStore = tx.objectStore(PRESETS_STORE);
    const tracksStore = tx.objectStore(TRACKS_STORE);

    // Store full presets (including all inline route segments and styling)
    presetsStore.put(JSON.parse(JSON.stringify(presets)), PRESETS_RECORD_KEY);

    // Also index every route's segments by route id and normalized gpx filename
    // so routes can always be re-hydrated even after config.json reloads.
    for (const preset of presets) {
      for (const route of preset.snapshot.routes) {
        if (!Array.isArray(route.segments) || route.segments.length === 0) {
          continue;
        }
        const safeSegments = cloneSegments(route.segments);
        if (route.id) {
          tracksStore.put(safeSegments, `id:${route.id}`);
        }
        const rawFilename = route.gpxFile ?? route.sourceFilename;
        if (rawFilename) {
          const normalized = normalizeGpxFilename(
            rawFilename,
            route.label,
          ).toLowerCase();
          tracksStore.put(safeSegments, `file:${normalized}`);
          tracksStore.put(safeSegments, `file:${rawFilename.trim().toLowerCase()}`);
        }
      }
    }

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export async function loadPresetsFromDb(): Promise<unknown[] | null> {
  if (!isIndexedDbAvailable()) return null;
  await ensureMigrated();

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PRESETS_STORE, "readonly");
    const store = tx.objectStore(PRESETS_STORE);
    const request = store.get(PRESETS_RECORD_KEY);

    request.onsuccess = () => {
      db.close();
      resolve(Array.isArray(request.result) ? (request.result as unknown[]) : null);
    };
    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}

export async function loadRouteTracksFromDb(): Promise<Map<string, Coordinate[][]>> {
  const tracks = new Map<string, Coordinate[][]>();
  if (!isIndexedDbAvailable()) return tracks;
  await ensureMigrated();

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(TRACKS_STORE, "readonly");
    const store = tx.objectStore(TRACKS_STORE);
    const request = store.openCursor();

    request.onsuccess = () => {
      const cursor = request.result;
      if (cursor) {
        if (typeof cursor.key === "string" && Array.isArray(cursor.value)) {
          tracks.set(cursor.key, cursor.value as Coordinate[][]);
        }
        cursor.continue();
      } else {
        db.close();
        resolve(tracks);
      }
    };
    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}
