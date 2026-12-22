import type {
  DbBootstrapPayload,
  DbDataSourceCategory,
  DbDataSourceDepthUnit,
  DbDataSourceProviderType,
  DbDataSourceRecord,
  DbGpxRouteRecord,
  DbLayoutRecord,
  DbProductRecord,
  DbSettingsRecord,
  DbThemeRecord,
  DbUploadedMarkerRecord,
} from "../domain/types";

export class DbApiError extends Error {
  readonly status: number;
  readonly locked: boolean;
  readonly lockedIds: string[];

  constructor(
    message: string,
    status: number,
    options?: { locked?: boolean; lockedIds?: string[] },
  ) {
    super(message);
    this.name = "DbApiError";
    this.status = status;
    this.locked = Boolean(options?.locked);
    this.lockedIds = options?.lockedIds ?? [];
  }
}

async function requestJson<T>(
  url: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers,
    ...(options.body !== undefined
      ? { body: JSON.stringify(options.body) }
      : {}),
  });

  if (!response.ok) {
    let message = "Database request failed.";
    let locked = false;
    let lockedIds: string[] = [];
    try {
      const payload = (await response.json()) as {
        error?: unknown;
        locked?: unknown;
        lockedIds?: unknown;
      };
      if (typeof payload.error === "string" && payload.error.trim()) {
        message = payload.error.trim();
      }
      if (payload.locked === true) {
        locked = true;
      }
      if (Array.isArray(payload.lockedIds)) {
        lockedIds = payload.lockedIds.filter(
          (item): item is string => typeof item === "string",
        );
      }
    } catch {
      // Ignore parse failures.
    }
    throw new DbApiError(message, response.status, { locked, lockedIds });
  }

  return (await response.json()) as T;
}

export function fetchBootstrapCatalog(): Promise<DbBootstrapPayload> {
  return requestJson<DbBootstrapPayload>("/api/db/bootstrap");
}

export async function fetchGpxXmlFromDb(lookup: string): Promise<string | null> {
  const response = await fetch(`/api/db/gpx/${encodeURIComponent(lookup)}`);
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new DbApiError("Failed to download GPX file.", response.status);
  }
  return response.text();
}

export function putSettingsInDb(
  token: string,
  patch: Partial<DbSettingsRecord>,
): Promise<{ settings: DbSettingsRecord }> {
  return requestJson("/api/db/settings", { method: "PUT", token, body: patch });
}

/* Themes */
export function postThemeInDb(
  token: string,
  body: {
    id: string;
    name: string;
    description?: string;
    colors: unknown;
    isLocked?: boolean;
  },
): Promise<{ theme: DbThemeRecord }> {
  return requestJson("/api/db/themes", { method: "POST", token, body });
}

export function patchThemeInDb(
  token: string,
  id: string,
  body: {
    name?: string;
    description?: string;
    colors?: unknown;
    isLocked?: boolean;
    confirmLocked?: boolean;
  },
): Promise<{ theme: DbThemeRecord }> {
  return requestJson(`/api/db/themes/${encodeURIComponent(id)}`, {
    method: "PATCH",
    token,
    body,
  });
}

export function deleteThemeInDbApi(
  token: string,
  id: string,
  confirmLocked = false,
): Promise<{ deletedId: string }> {
  return requestJson(`/api/db/themes/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
    body: { confirmLocked },
  });
}

export function bulkThemesInDbApi(
  token: string,
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
): Promise<{ affected: number }> {
  return requestJson("/api/db/themes/bulk", {
    method: "POST",
    token,
    body: { action, ids, confirmLocked },
  });
}

/* Layouts */
export function postLayoutInDb(
  token: string,
  body: {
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
  },
): Promise<{ layout: DbLayoutRecord }> {
  return requestJson("/api/db/layouts", { method: "POST", token, body });
}

export function patchLayoutInDb(
  token: string,
  id: string,
  body: {
    name?: string;
    description?: string;
    categoryId?: string;
    categoryName?: string;
    isLocked?: boolean;
    confirmLocked?: boolean;
  },
): Promise<{ layout: DbLayoutRecord }> {
  return requestJson(`/api/db/layouts/${encodeURIComponent(id)}`, {
    method: "PATCH",
    token,
    body,
  });
}

export function deleteLayoutInDbApi(
  token: string,
  id: string,
  confirmLocked = false,
): Promise<{ deletedId: string }> {
  return requestJson(`/api/db/layouts/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
    body: { confirmLocked },
  });
}

export function bulkLayoutsInDbApi(
  token: string,
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
): Promise<{ affected: number }> {
  return requestJson("/api/db/layouts/bulk", {
    method: "POST",
    token,
    body: { action, ids, confirmLocked },
  });
}

/* GPX Routes */
export function postGpxInDb(
  token: string,
  body:
    | {
        id?: string;
        filename: string;
        name?: string;
        xml: string;
        isLocked?: boolean;
      }
    | { duplicateFromId: string; name?: string },
): Promise<{ gpxRoute: DbGpxRouteRecord }> {
  return requestJson("/api/db/gpx", { method: "POST", token, body });
}

export function patchGpxInDb(
  token: string,
  id: string,
  body: { name?: string; isLocked?: boolean; confirmLocked?: boolean },
): Promise<{ gpxRoute: DbGpxRouteRecord }> {
  return requestJson(`/api/db/gpx/${encodeURIComponent(id)}`, {
    method: "PATCH",
    token,
    body,
  });
}

export function deleteGpxInDbApi(
  token: string,
  id: string,
  confirmLocked = false,
): Promise<{ deletedId: string }> {
  return requestJson(`/api/db/gpx/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
    body: { confirmLocked },
  });
}

export function bulkGpxInDbApi(
  token: string,
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
): Promise<{ affected: number }> {
  return requestJson("/api/db/gpx/bulk", {
    method: "POST",
    token,
    body: { action, ids, confirmLocked },
  });
}

/* Uploaded Markers */
export function postMarkerInDb(
  token: string,
  body: { id: string; label: string; svgDataUrl: string; isLocked?: boolean },
): Promise<{ marker: DbUploadedMarkerRecord }> {
  return requestJson("/api/db/markers", { method: "POST", token, body });
}

export function patchMarkerInDb(
  token: string,
  id: string,
  body: { label?: string; isLocked?: boolean; confirmLocked?: boolean },
): Promise<{ marker: DbUploadedMarkerRecord }> {
  return requestJson(`/api/db/markers/${encodeURIComponent(id)}`, {
    method: "PATCH",
    token,
    body,
  });
}

export function deleteMarkerInDbApi(
  token: string,
  id: string,
  confirmLocked = false,
): Promise<{ deletedId: string }> {
  return requestJson(`/api/db/markers/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
    body: { confirmLocked },
  });
}

export function bulkMarkersInDbApi(
  token: string,
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
): Promise<{ affected: number }> {
  return requestJson("/api/db/markers/bulk", {
    method: "POST",
    token,
    body: { action, ids, confirmLocked },
  });
}

/* Products */
export function postProductInDb(
  token: string,
  body: {
    id: string;
    name: string;
    snapshot: unknown;
    gpxAttachments?: Array<{ filename: string; name?: string; xml: string }>;
    isLocked?: boolean;
  },
): Promise<{ product: DbProductRecord }> {
  return requestJson("/api/db/products", { method: "POST", token, body });
}

export function patchProductInDb(
  token: string,
  id: string,
  body: {
    name?: string;
    snapshot?: unknown;
    gpxAttachments?: Array<{ filename: string; name?: string; xml: string }>;
    isLocked?: boolean;
    confirmLocked?: boolean;
  },
): Promise<{ product: DbProductRecord }> {
  return requestJson(`/api/db/products/${encodeURIComponent(id)}`, {
    method: "PATCH",
    token,
    body,
  });
}

export function deleteProductInDbApi(
  token: string,
  id: string,
  confirmLocked = false,
): Promise<{ deletedId: string }> {
  return requestJson(`/api/db/products/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
    body: { confirmLocked },
  });
}

export function bulkProductsInDbApi(
  token: string,
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
): Promise<{ affected: number }> {
  return requestJson("/api/db/products/bulk", {
    method: "POST",
    token,
    body: { action, ids, confirmLocked },
  });
}

/* Data Sources */
export interface DbDataSourceInput {
  id: string;
  name: string;
  category?: DbDataSourceCategory;
  providerType?: DbDataSourceProviderType;
  endpointUrl: string;
  regionLabel?: string;
  bboxWest?: number;
  bboxSouth?: number;
  bboxEast?: number;
  bboxNorth?: number;
  depthUnit?: DbDataSourceDepthUnit;
  minField?: string;
  maxField?: string;
  priority?: number;
  enabled?: boolean;
  notes?: string;
  isLocked?: boolean;
}

export function postDataSourceInDb(
  token: string,
  body: DbDataSourceInput,
): Promise<{ dataSource: DbDataSourceRecord }> {
  return requestJson("/api/db/data-sources", { method: "POST", token, body });
}

export function patchDataSourceInDb(
  token: string,
  id: string,
  body: Partial<Omit<DbDataSourceInput, "id">> & { confirmLocked?: boolean },
): Promise<{ dataSource: DbDataSourceRecord }> {
  return requestJson(`/api/db/data-sources/${encodeURIComponent(id)}`, {
    method: "PATCH",
    token,
    body,
  });
}

export function deleteDataSourceInDbApi(
  token: string,
  id: string,
  confirmLocked = false,
): Promise<{ deletedId: string }> {
  return requestJson(`/api/db/data-sources/${encodeURIComponent(id)}`, {
    method: "DELETE",
    token,
    body: { confirmLocked },
  });
}

export function bulkDataSourcesInDbApi(
  token: string,
  action: "delete" | "lock" | "unlock",
  ids: string[],
  confirmLocked = false,
): Promise<{ affected: number }> {
  return requestJson("/api/db/data-sources/bulk", {
    method: "POST",
    token,
    body: { action, ids, confirmLocked },
  });
}
