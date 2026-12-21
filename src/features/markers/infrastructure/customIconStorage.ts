import type { MarkerIconDefinition } from "@/features/markers/domain/types";
import {
  LEGACY_MARKERS_DB_NAME,
  openExistingIndexedDb,
} from "@/core/cache/storageMigration";

const DB_NAME = "tommap-markers";
const STORE_NAME = "custom-icons";
const DB_VERSION = 1;
const STORAGE_KEY = "icons";
const MIGRATION_FLAG = "tommap:idb-markers-migrated-v1";

let migrationPromise: Promise<void> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function toStoredIcons(icons: MarkerIconDefinition[]) {
  return icons.map((icon) => ({
    id: icon.id,
    label: icon.label,
    source: icon.source,
    kind: icon.kind,
    dataUrl: icon.dataUrl,
    tintWithMarkerColor: Boolean(icon.tintWithMarkerColor),
  }));
}

async function ensureMigrated(): Promise<void> {
  if (typeof indexedDB === "undefined") return;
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
      const legacyDb = await openExistingIndexedDb(LEGACY_MARKERS_DB_NAME);
      if (!legacyDb) {
        try {
          window.localStorage?.setItem(MIGRATION_FLAG, "1");
        } catch {
          // Ignore storage errors.
        }
        return;
      }

      let legacyIcons: MarkerIconDefinition[] | null = null;
      try {
        if (legacyDb.objectStoreNames.contains(STORE_NAME)) {
          legacyIcons = await new Promise<MarkerIconDefinition[] | null>((resolve) => {
            const tx = legacyDb.transaction(STORE_NAME, "readonly");
            const req = tx.objectStore(STORE_NAME).get(STORAGE_KEY);
            req.onsuccess = () =>
              resolve(
                Array.isArray(req.result)
                  ? (req.result as MarkerIconDefinition[])
                  : null,
              );
            req.onerror = () => resolve(null);
          });
        }
      } finally {
        legacyDb.close();
      }

      if (legacyIcons && legacyIcons.length > 0) {
        const db = await openDatabase();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, "readwrite");
          const store = tx.objectStore(STORE_NAME);
          const existingReq = store.get(STORAGE_KEY);
          existingReq.onsuccess = () => {
            if (!Array.isArray(existingReq.result) || existingReq.result.length === 0) {
              store.put(toStoredIcons(legacyIcons!), STORAGE_KEY);
            }
          };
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
      // Never block startup on migration errors.
    }
  })();

  return migrationPromise;
}

export async function loadCustomMarkerIcons(): Promise<MarkerIconDefinition[]> {
  if (typeof indexedDB === "undefined") {
    return [];
  }
  await ensureMigrated();

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readonly");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.get(STORAGE_KEY);

    request.onsuccess = () => {
      db.close();
      const value = request.result;
      resolve(Array.isArray(value) ? (value as MarkerIconDefinition[]) : []);
    };
    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}

export async function saveCustomMarkerIcons(
  icons: MarkerIconDefinition[],
): Promise<void> {
  if (typeof indexedDB === "undefined") {
    return;
  }

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.put(toStoredIcons(icons), STORAGE_KEY);

    request.onsuccess = () => {
      db.close();
      resolve();
    };
    request.onerror = () => {
      db.close();
      reject(request.error);
    };
  });
}
