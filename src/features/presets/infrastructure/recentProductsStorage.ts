import { useSyncExternalStore } from "react";
import { DEFAULT_PRESET_ID } from "../domain/types";

const STORAGE_KEY = "terraink:recent-products:v1";

type RecentProductTimestamps = Readonly<Record<string, number>>;

const listeners = new Set<() => void>();
let cachedTimestamps: RecentProductTimestamps | null = null;
let storageListenerAttached = false;

function isLocalStorageAvailable(): boolean {
  try {
    return typeof window !== "undefined" && Boolean(window.localStorage);
  } catch {
    return false;
  }
}

function readTimestampsFromStorage(): RecentProductTimestamps {
  if (!isLocalStorageAvailable()) return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const cleaned: Record<string, number> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof key === "string" && key.trim() && typeof val === "number" && Number.isFinite(val) && val > 0) {
        cleaned[key] = val;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function getCachedTimestamps(): RecentProductTimestamps {
  if (cachedTimestamps === null) {
    cachedTimestamps = readTimestampsFromStorage();
  }
  return cachedTimestamps;
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === "undefined") return;
  storageListenerAttached = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    cachedTimestamps = readTimestampsFromStorage();
    notifyListeners();
  });
}

function subscribe(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function loadRecentProductTimestamps(): RecentProductTimestamps {
  return getCachedTimestamps();
}

export function recordProductLoaded(presetId: string): RecentProductTimestamps {
  const trimmed = presetId.trim();
  if (!trimmed || trimmed === DEFAULT_PRESET_ID) {
    return getCachedTimestamps();
  }
  const current = getCachedTimestamps();
  const now = Date.now();
  const prevMax = Object.values(current).reduce(
    (max, ts) => (ts > max ? ts : max),
    0,
  );
  // Guarantee strictly increasing timestamp even if two loads happen within the same millisecond.
  const nextTs = now > prevMax ? now : prevMax + 1;
  const next: Record<string, number> = {
    ...current,
    [trimmed]: nextTs,
  };
  cachedTimestamps = next;
  if (isLocalStorageAvailable()) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota or privacy-mode errors.
    }
  }
  notifyListeners();
  return next;
}

export function useRecentProductTimestamps(): RecentProductTimestamps {
  return useSyncExternalStore(
    subscribe,
    getCachedTimestamps,
    getCachedTimestamps,
  );
}

export function sortProductsByRecentLoad<T extends { id: string }>(
  items: readonly T[],
  recentMap: RecentProductTimestamps,
): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const aIsDefault = a.item.id === DEFAULT_PRESET_ID;
      const bIsDefault = b.item.id === DEFAULT_PRESET_ID;
      if (aIsDefault !== bIsDefault) {
        return aIsDefault ? -1 : 1;
      }
      const aTs = recentMap[a.item.id] ?? 0;
      const bTs = recentMap[b.item.id] ?? 0;
      if (aTs !== bTs) {
        return bTs - aTs;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}
