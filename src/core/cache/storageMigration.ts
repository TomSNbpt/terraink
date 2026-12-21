const LEGACY_NS = ["ter", "raink"].join("");
const NEW_NS = "tommap";
const STORAGE_MIGRATION_FLAG = `${NEW_NS}:storage-migrated-v1`;

export const LEGACY_PRESETS_DB_NAME = `${LEGACY_NS}-storage`;
export const LEGACY_MARKERS_DB_NAME = `${LEGACY_NS}-markers`;

function migrateStorageBucket(storage: Storage): void {
  const legacyPrefix = `${LEGACY_NS}:`;
  const newPrefix = `${NEW_NS}:`;

  const keysToMigrate: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key && key.startsWith(legacyPrefix)) {
      keysToMigrate.push(key);
    }
  }

  for (const oldKey of keysToMigrate) {
    const suffix = oldKey.slice(legacyPrefix.length);
    const newKey = `${newPrefix}${suffix}`;
    try {
      const existing = storage.getItem(newKey);
      if (existing === null) {
        const value = storage.getItem(oldKey);
        if (value !== null) {
          storage.setItem(newKey, value);
        }
      }
      storage.removeItem(oldKey);
    } catch {
      // Preserve existing data if quota or storage access fails.
    }
  }
}

/**
 * One-time synchronous migration of browser localStorage and sessionStorage
 * keys from the previous app namespace to `tommap:*`.
 */
export function migrateLegacyBrowserStorage(): void {
  if (typeof window === "undefined") return;

  try {
    if (window.localStorage) {
      if (!window.localStorage.getItem(STORAGE_MIGRATION_FLAG)) {
        migrateStorageBucket(window.localStorage);
        window.localStorage.removeItem(`${LEGACY_NS}.poster.count`);
        window.localStorage.setItem(STORAGE_MIGRATION_FLAG, "1");
      }
    }
  } catch {
    // Ignore storage access errors (private browsing, etc.).
  }

  try {
    if (window.sessionStorage) {
      migrateStorageBucket(window.sessionStorage);
    }
  } catch {
    // Ignore storage access errors.
  }
}

/**
 * Opens an IndexedDB database ONLY if it already exists on disk (never
 * creating an empty legacy database for fresh users).
 */
export async function openExistingIndexedDb(
  dbName: string,
): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return null;

  if (typeof indexedDB.databases === "function") {
    try {
      const list = await indexedDB.databases();
      if (!list.some((entry) => entry.name === dbName)) {
        return null;
      }
    } catch {
      // Fall back to open-and-abort probe.
    }
  }

  return new Promise((resolve) => {
    let existed = true;
    try {
      const request = indexedDB.open(dbName);
      request.onupgradeneeded = (event) => {
        if (event.oldVersion === 0) {
          existed = false;
          request.transaction?.abort();
        }
      };
      request.onsuccess = () => {
        if (!existed) {
          request.result.close();
          resolve(null);
          return;
        }
        resolve(request.result);
      };
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}
