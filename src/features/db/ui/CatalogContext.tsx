import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useAuth } from "@/features/auth/ui/AuthContext";
import {
  syncThemesFromDatabase,
  upsertThemeInRepository,
} from "@/features/theme/infrastructure/themeRepository";
import { syncLayoutsFromDatabase } from "@/features/layout/infrastructure/layoutRepository";
import {
  registerRuntimeGpxFile,
  unregisterRuntimeGpxFile,
} from "@/features/routes/infrastructure/gpxLibrary";
import { bumpPapercutBathySourceVersion } from "@/features/map/infrastructure/papercutTerrain";
import type {
  DbDataSourceRecord,
  DbEntityKind,
  DbGpxRouteRecord,
  DbLayoutRecord,
  DbProductRecord,
  DbSettingsRecord,
  DbThemeRecord,
  DbUploadedMarkerRecord,
} from "../domain/types";
import {
  DbApiError,
  type DbDataSourceInput,
  bulkDataSourcesInDbApi,
  bulkGpxInDbApi,
  bulkLayoutsInDbApi,
  bulkMarkersInDbApi,
  bulkProductsInDbApi,
  bulkThemesInDbApi,
  deleteDataSourceInDbApi,
  deleteGpxInDbApi,
  deleteLayoutInDbApi,
  deleteMarkerInDbApi,
  deleteProductInDbApi,
  deleteThemeInDbApi,
  fetchBootstrapCatalog,
  fetchGpxXmlFromDb,
  patchDataSourceInDb,
  patchGpxInDb,
  patchLayoutInDb,
  patchMarkerInDb,
  patchProductInDb,
  patchThemeInDb,
  postDataSourceInDb,
  postGpxInDb,
  postLayoutInDb,
  postMarkerInDb,
  postProductInDb,
  postThemeInDb,
  putSettingsInDb,
} from "../infrastructure/dbClient";

interface CatalogContextValue {
  isCatalogLoading: boolean;
  catalogLoaded: boolean;
  catalogError: string | null;
  catalogRevision: number;
  dbThemes: DbThemeRecord[];
  dbLayouts: DbLayoutRecord[];
  dbGpxRoutes: DbGpxRouteRecord[];
  dbMarkers: DbUploadedMarkerRecord[];
  dbProducts: DbProductRecord[];
  dbDataSources: DbDataSourceRecord[];
  dbSettings: DbSettingsRecord;
  isItemLocked: (kind: DbEntityKind, id: string) => boolean;
  refreshCatalog: () => Promise<void>;
  ensureToken: () => Promise<string>;
  // Themes
  saveThemeToDb: (input: {
    id: string;
    name: string;
    description?: string;
    colors: unknown;
    isLocked?: boolean;
  }) => Promise<DbThemeRecord>;
  updateThemeInDb: (
    id: string,
    changes: {
      name?: string;
      description?: string;
      colors?: unknown;
      isLocked?: boolean;
    },
    confirmLocked?: boolean,
  ) => Promise<DbThemeRecord>;
  deleteThemeFromDb: (id: string, confirmLocked?: boolean) => Promise<void>;
  bulkThemesInDb: (
    action: "delete" | "lock" | "unlock",
    ids: string[],
    confirmLocked?: boolean,
  ) => Promise<void>;
  // Layouts
  saveLayoutToDb: (input: {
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
  }) => Promise<DbLayoutRecord>;
  updateLayoutInDb: (
    id: string,
    changes: {
      name?: string;
      description?: string;
      categoryId?: string;
      categoryName?: string;
      isLocked?: boolean;
    },
    confirmLocked?: boolean,
  ) => Promise<DbLayoutRecord>;
  deleteLayoutFromDb: (id: string, confirmLocked?: boolean) => Promise<void>;
  bulkLayoutsInDb: (
    action: "delete" | "lock" | "unlock",
    ids: string[],
    confirmLocked?: boolean,
  ) => Promise<void>;
  // GPX Routes
  uploadGpxToDb: (input: {
    id?: string;
    filename: string;
    name?: string;
    xml: string;
    isLocked?: boolean;
  }) => Promise<DbGpxRouteRecord>;
  duplicateGpxInDb: (
    sourceId: string,
    newName: string,
  ) => Promise<DbGpxRouteRecord>;
  updateGpxInDb: (
    id: string,
    changes: { name?: string; isLocked?: boolean },
    confirmLocked?: boolean,
  ) => Promise<DbGpxRouteRecord>;
  deleteGpxFromDb: (id: string, confirmLocked?: boolean) => Promise<void>;
  bulkGpxInDb: (
    action: "delete" | "lock" | "unlock",
    ids: string[],
    confirmLocked?: boolean,
  ) => Promise<void>;
  loadGpxXmlFromDb: (lookup: string) => Promise<string | null>;
  // Uploaded Markers
  saveMarkerToDb: (input: {
    id: string;
    label: string;
    svgDataUrl: string;
    isLocked?: boolean;
  }) => Promise<DbUploadedMarkerRecord>;
  updateMarkerInDb: (
    id: string,
    changes: { label?: string; isLocked?: boolean },
    confirmLocked?: boolean,
  ) => Promise<DbUploadedMarkerRecord>;
  deleteMarkerFromDb: (id: string, confirmLocked?: boolean) => Promise<void>;
  bulkMarkersInDb: (
    action: "delete" | "lock" | "unlock",
    ids: string[],
    confirmLocked?: boolean,
  ) => Promise<void>;
  // Products
  saveProductToDb: (input: {
    id: string;
    name: string;
    snapshot: unknown;
    gpxAttachments?: Array<{ filename: string; name?: string; xml: string }>;
    isLocked?: boolean;
  }) => Promise<DbProductRecord>;
  updateProductInDb: (
    id: string,
    changes: {
      name?: string;
      snapshot?: unknown;
      gpxAttachments?: Array<{ filename: string; name?: string; xml: string }>;
      isLocked?: boolean;
    },
    confirmLocked?: boolean,
  ) => Promise<DbProductRecord>;
  deleteProductFromDb: (id: string, confirmLocked?: boolean) => Promise<void>;
  bulkProductsInDb: (
    action: "delete" | "lock" | "unlock",
    ids: string[],
    confirmLocked?: boolean,
  ) => Promise<void>;
  // Data Sources
  saveDataSourceToDb: (
    input: DbDataSourceInput,
  ) => Promise<DbDataSourceRecord>;
  updateDataSourceInDb: (
    id: string,
    changes: Partial<Omit<DbDataSourceInput, "id">>,
    confirmLocked?: boolean,
  ) => Promise<DbDataSourceRecord>;
  deleteDataSourceFromDb: (
    id: string,
    confirmLocked?: boolean,
  ) => Promise<void>;
  bulkDataSourcesInDb: (
    action: "delete" | "lock" | "unlock",
    ids: string[],
    confirmLocked?: boolean,
  ) => Promise<void>;
  // Settings
  saveSettingsToDb: (patch: Partial<DbSettingsRecord>) => Promise<DbSettingsRecord>;
}

const CatalogContext = createContext<CatalogContextValue | null>(null);

export function CatalogProvider({ children }: { children: ReactNode }) {
  const { getIdToken } = useAuth();

  const [isCatalogLoading, setIsCatalogLoading] = useState(true);
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [catalogRevision, setCatalogRevision] = useState(0);

  const [dbThemes, setDbThemes] = useState<DbThemeRecord[]>([]);
  const [dbLayouts, setDbLayouts] = useState<DbLayoutRecord[]>([]);
  const [dbGpxRoutes, setDbGpxRoutes] = useState<DbGpxRouteRecord[]>([]);
  const [dbMarkers, setDbMarkers] = useState<DbUploadedMarkerRecord[]>([]);
  const [dbProducts, setDbProducts] = useState<DbProductRecord[]>([]);
  const [dbDataSources, setDbDataSources] = useState<DbDataSourceRecord[]>([]);
  const [dbSettings, setDbSettings] = useState<DbSettingsRecord>({
    bleedInches: 0.125,
    defaultLayoutId: "18x24",
  });

  const applyRepositories = useCallback(
    (
      nextThemes: DbThemeRecord[],
      nextLayouts: DbLayoutRecord[],
      defaultLayoutId?: string,
    ) => {
      syncThemesFromDatabase(nextThemes);
      syncLayoutsFromDatabase(nextLayouts, defaultLayoutId);
      setCatalogRevision((rev) => rev + 1);
    },
    [],
  );

  const refreshCatalog = useCallback(async () => {
    setIsCatalogLoading(true);
    setCatalogError(null);
    try {
      const data = await fetchBootstrapCatalog();
      setDbThemes(data.themes);
      setDbLayouts(data.layouts);
      setDbGpxRoutes(data.gpxRoutes);
      setDbMarkers(data.uploadedMarkers);
      setDbProducts(data.products);
      setDbDataSources(data.dataSources ?? []);
      setDbSettings(data.settings);
      applyRepositories(
        data.themes,
        data.layouts,
        data.settings.defaultLayoutId,
      );
      setCatalogLoaded(true);
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unable to load catalog from PostgreSQL.";
      setCatalogError(message);
    } finally {
      setIsCatalogLoading(false);
    }
  }, [applyRepositories]);

  useEffect(() => {
    void refreshCatalog();
  }, [refreshCatalog]);

  const ensureToken = useCallback(async (): Promise<string> => {
    const token = await getIdToken();
    if (!token) {
      throw new DbApiError("Please sign in with Google to save changes.", 401);
    }
    return token;
  }, [getIdToken]);

  const lockedSets = useMemo(() => {
    return {
      themes: new Set(dbThemes.filter((t) => t.isLocked).map((t) => t.id)),
      layouts: new Set(dbLayouts.filter((l) => l.isLocked).map((l) => l.id)),
      gpxRoutes: new Set(
        dbGpxRoutes.filter((g) => g.isLocked).map((g) => g.id),
      ),
      markers: new Set(dbMarkers.filter((m) => m.isLocked).map((m) => m.id)),
      products: new Set(dbProducts.filter((p) => p.isLocked).map((p) => p.id)),
      dataSources: new Set(
        dbDataSources.filter((s) => s.isLocked).map((s) => s.id),
      ),
    };
  }, [dbThemes, dbLayouts, dbGpxRoutes, dbMarkers, dbProducts, dbDataSources]);

  const isItemLocked = useCallback(
    (kind: DbEntityKind, id: string) => lockedSets[kind].has(id),
    [lockedSets],
  );

  /* ─── Themes ─── */
  const saveThemeToDb = useCallback(
    async (input: {
      id: string;
      name: string;
      description?: string;
      colors: unknown;
      isLocked?: boolean;
    }) => {
      const token = await ensureToken();
      const { theme } = await postThemeInDb(token, input);
      upsertThemeInRepository(theme);
      setDbThemes((prev) => {
        const idx = prev.findIndex((t) => t.id === theme.id);
        const next =
          idx >= 0
            ? prev.map((t) => (t.id === theme.id ? theme : t))
            : [...prev, theme];
        syncThemesFromDatabase(next);
        return next;
      });
      setCatalogRevision((r) => r + 1);
      return theme;
    },
    [ensureToken],
  );

  const updateThemeInDb = useCallback(
    async (
      id: string,
      changes: {
        name?: string;
        description?: string;
        colors?: unknown;
        isLocked?: boolean;
      },
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      const { theme } = await patchThemeInDb(token, id, {
        ...changes,
        confirmLocked,
      });
      upsertThemeInRepository(theme);
      setDbThemes((prev) => {
        const next = prev.map((t) => (t.id === theme.id ? theme : t));
        syncThemesFromDatabase(next);
        return next;
      });
      setCatalogRevision((r) => r + 1);
      return theme;
    },
    [ensureToken],
  );

  const deleteThemeFromDb = useCallback(
    async (id: string, confirmLocked = false) => {
      const token = await ensureToken();
      await deleteThemeInDbApi(token, id, confirmLocked);
      setDbThemes((prev) => {
        const next = prev.filter((t) => t.id !== id);
        syncThemesFromDatabase(next);
        return next;
      });
      setCatalogRevision((r) => r + 1);
    },
    [ensureToken],
  );

  const bulkThemesInDb = useCallback(
    async (
      action: "delete" | "lock" | "unlock",
      ids: string[],
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      await bulkThemesInDbApi(token, action, ids, confirmLocked);
      const idSet = new Set(ids);
      setDbThemes((prev) => {
        const next =
          action === "delete"
            ? prev.filter((t) => !idSet.has(t.id))
            : prev.map((t) =>
                idSet.has(t.id) ? { ...t, isLocked: action === "lock" } : t,
              );
        syncThemesFromDatabase(next);
        return next;
      });
      setCatalogRevision((r) => r + 1);
    },
    [ensureToken],
  );

  /* ─── Layouts ─── */
  const saveLayoutToDb = useCallback(
    async (input: {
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
    }) => {
      const token = await ensureToken();
      const { layout } = await postLayoutInDb(token, input);
      setDbLayouts((prev) => {
        const idx = prev.findIndex((l) => l.id === layout.id);
        const next =
          idx >= 0
            ? prev.map((l) => (l.id === layout.id ? layout : l))
            : [...prev, layout];
        syncLayoutsFromDatabase(next, dbSettings.defaultLayoutId);
        return next;
      });
      setCatalogRevision((r) => r + 1);
      return layout;
    },
    [dbSettings.defaultLayoutId, ensureToken],
  );

  const updateLayoutInDb = useCallback(
    async (
      id: string,
      changes: {
        name?: string;
        description?: string;
        categoryId?: string;
        categoryName?: string;
        isLocked?: boolean;
      },
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      const { layout } = await patchLayoutInDb(token, id, {
        ...changes,
        confirmLocked,
      });
      setDbLayouts((prev) => {
        const next = prev.map((l) => (l.id === layout.id ? layout : l));
        syncLayoutsFromDatabase(next, dbSettings.defaultLayoutId);
        return next;
      });
      setCatalogRevision((r) => r + 1);
      return layout;
    },
    [dbSettings.defaultLayoutId, ensureToken],
  );

  const deleteLayoutFromDb = useCallback(
    async (id: string, confirmLocked = false) => {
      const token = await ensureToken();
      await deleteLayoutInDbApi(token, id, confirmLocked);
      setDbLayouts((prev) => {
        const next = prev.filter((l) => l.id !== id);
        syncLayoutsFromDatabase(next, dbSettings.defaultLayoutId);
        return next;
      });
      setCatalogRevision((r) => r + 1);
    },
    [dbSettings.defaultLayoutId, ensureToken],
  );

  const bulkLayoutsInDb = useCallback(
    async (
      action: "delete" | "lock" | "unlock",
      ids: string[],
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      await bulkLayoutsInDbApi(token, action, ids, confirmLocked);
      const idSet = new Set(ids);
      setDbLayouts((prev) => {
        const next =
          action === "delete"
            ? prev.filter((l) => !idSet.has(l.id))
            : prev.map((l) =>
                idSet.has(l.id) ? { ...l, isLocked: action === "lock" } : l,
              );
        syncLayoutsFromDatabase(next, dbSettings.defaultLayoutId);
        return next;
      });
      setCatalogRevision((r) => r + 1);
    },
    [dbSettings.defaultLayoutId, ensureToken],
  );

  /* ─── GPX Routes ─── */
  const uploadGpxToDb = useCallback(
    async (input: {
      id?: string;
      filename: string;
      name?: string;
      xml: string;
      isLocked?: boolean;
    }) => {
      const token = await ensureToken();
      const { gpxRoute } = await postGpxInDb(token, input);
      registerRuntimeGpxFile(gpxRoute.filename, input.xml);
      setDbGpxRoutes((prev) => {
        const idx = prev.findIndex((g) => g.id === gpxRoute.id);
        return idx >= 0
          ? prev.map((g) => (g.id === gpxRoute.id ? gpxRoute : g))
          : [...prev, gpxRoute];
      });
      setCatalogRevision((r) => r + 1);
      return gpxRoute;
    },
    [ensureToken],
  );

  const duplicateGpxInDb = useCallback(
    async (sourceId: string, newName: string) => {
      const token = await ensureToken();
      const { gpxRoute } = await postGpxInDb(token, {
        duplicateFromId: sourceId,
        name: newName,
      });
      setDbGpxRoutes((prev) => [...prev, gpxRoute]);
      setCatalogRevision((r) => r + 1);
      return gpxRoute;
    },
    [ensureToken],
  );

  const updateGpxInDb = useCallback(
    async (
      id: string,
      changes: { name?: string; isLocked?: boolean },
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      const { gpxRoute } = await patchGpxInDb(token, id, {
        ...changes,
        confirmLocked,
      });
      setDbGpxRoutes((prev) =>
        prev.map((g) => (g.id === gpxRoute.id ? gpxRoute : g)),
      );
      setCatalogRevision((r) => r + 1);
      return gpxRoute;
    },
    [ensureToken],
  );

  const deleteGpxFromDb = useCallback(
    async (id: string, confirmLocked = false) => {
      const token = await ensureToken();
      const target = dbGpxRoutes.find((g) => g.id === id);
      await deleteGpxInDbApi(token, id, confirmLocked);
      if (target) {
        unregisterRuntimeGpxFile(target.filename);
      }
      setDbGpxRoutes((prev) => prev.filter((g) => g.id !== id));
      setCatalogRevision((r) => r + 1);
    },
    [dbGpxRoutes, ensureToken],
  );

  const bulkGpxInDb = useCallback(
    async (
      action: "delete" | "lock" | "unlock",
      ids: string[],
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      await bulkGpxInDbApi(token, action, ids, confirmLocked);
      const idSet = new Set(ids);
      if (action === "delete") {
        for (const item of dbGpxRoutes) {
          if (idSet.has(item.id)) unregisterRuntimeGpxFile(item.filename);
        }
      }
      setDbGpxRoutes((prev) =>
        action === "delete"
          ? prev.filter((g) => !idSet.has(g.id))
          : prev.map((g) =>
              idSet.has(g.id) ? { ...g, isLocked: action === "lock" } : g,
            ),
      );
      setCatalogRevision((r) => r + 1);
    },
    [dbGpxRoutes, ensureToken],
  );

  const loadGpxXmlFromDb = useCallback(async (lookup: string) => {
    const xml = await fetchGpxXmlFromDb(lookup);
    if (xml) {
      registerRuntimeGpxFile(lookup, xml);
    }
    return xml;
  }, []);

  /* ─── Uploaded Markers ─── */
  const saveMarkerToDb = useCallback(
    async (input: {
      id: string;
      label: string;
      svgDataUrl: string;
      isLocked?: boolean;
    }) => {
      const token = await ensureToken();
      const { marker } = await postMarkerInDb(token, input);
      setDbMarkers((prev) => {
        const idx = prev.findIndex((m) => m.id === marker.id);
        return idx >= 0
          ? prev.map((m) => (m.id === marker.id ? marker : m))
          : [...prev, marker];
      });
      setCatalogRevision((r) => r + 1);
      return marker;
    },
    [ensureToken],
  );

  const updateMarkerInDb = useCallback(
    async (
      id: string,
      changes: { label?: string; isLocked?: boolean },
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      const { marker } = await patchMarkerInDb(token, id, {
        ...changes,
        confirmLocked,
      });
      setDbMarkers((prev) =>
        prev.map((m) => (m.id === marker.id ? marker : m)),
      );
      setCatalogRevision((r) => r + 1);
      return marker;
    },
    [ensureToken],
  );

  const deleteMarkerFromDb = useCallback(
    async (id: string, confirmLocked = false) => {
      const token = await ensureToken();
      await deleteMarkerInDbApi(token, id, confirmLocked);
      setDbMarkers((prev) => prev.filter((m) => m.id !== id));
      setCatalogRevision((r) => r + 1);
    },
    [ensureToken],
  );

  const bulkMarkersInDb = useCallback(
    async (
      action: "delete" | "lock" | "unlock",
      ids: string[],
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      await bulkMarkersInDbApi(token, action, ids, confirmLocked);
      const idSet = new Set(ids);
      setDbMarkers((prev) =>
        action === "delete"
          ? prev.filter((m) => !idSet.has(m.id))
          : prev.map((m) =>
              idSet.has(m.id) ? { ...m, isLocked: action === "lock" } : m,
            ),
      );
      setCatalogRevision((r) => r + 1);
    },
    [ensureToken],
  );

  /* ─── Products ─── */
  const saveProductToDb = useCallback(
    async (input: {
      id: string;
      name: string;
      snapshot: unknown;
      gpxAttachments?: Array<{ filename: string; name?: string; xml: string }>;
      isLocked?: boolean;
    }) => {
      const token = await ensureToken();
      const { product } = await postProductInDb(token, input);
      for (const att of input.gpxAttachments ?? []) {
        registerRuntimeGpxFile(att.filename, att.xml);
      }
      setDbProducts((prev) => {
        const idx = prev.findIndex((p) => p.id === product.id);
        return idx >= 0
          ? prev.map((p) => (p.id === product.id ? product : p))
          : [...prev, product];
      });
      if ((input.gpxAttachments ?? []).length > 0) {
        // Refresh GPX list metadata quietly
        void fetchBootstrapCatalog()
          .then((data) => setDbGpxRoutes(data.gpxRoutes))
          .catch(() => {});
      }
      setCatalogRevision((r) => r + 1);
      return product;
    },
    [ensureToken],
  );

  const updateProductInDb = useCallback(
    async (
      id: string,
      changes: {
        name?: string;
        snapshot?: unknown;
        gpxAttachments?: Array<{ filename: string; name?: string; xml: string }>;
        isLocked?: boolean;
      },
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      const { product } = await patchProductInDb(token, id, {
        ...changes,
        confirmLocked,
      });
      for (const att of changes.gpxAttachments ?? []) {
        registerRuntimeGpxFile(att.filename, att.xml);
      }
      setDbProducts((prev) =>
        prev.map((p) => (p.id === product.id ? product : p)),
      );
      if ((changes.gpxAttachments ?? []).length > 0) {
        void fetchBootstrapCatalog()
          .then((data) => setDbGpxRoutes(data.gpxRoutes))
          .catch(() => {});
      }
      setCatalogRevision((r) => r + 1);
      return product;
    },
    [ensureToken],
  );

  const deleteProductFromDb = useCallback(
    async (id: string, confirmLocked = false) => {
      const token = await ensureToken();
      await deleteProductInDbApi(token, id, confirmLocked);
      setDbProducts((prev) => prev.filter((p) => p.id !== id));
      setCatalogRevision((r) => r + 1);
    },
    [ensureToken],
  );

  const bulkProductsInDb = useCallback(
    async (
      action: "delete" | "lock" | "unlock",
      ids: string[],
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      await bulkProductsInDbApi(token, action, ids, confirmLocked);
      const idSet = new Set(
        action === "delete" ? ids.filter((id) => id !== "default") : ids,
      );
      setDbProducts((prev) =>
        action === "delete"
          ? prev.filter((p) => !idSet.has(p.id))
          : prev.map((p) =>
              idSet.has(p.id) ? { ...p, isLocked: action === "lock" } : p,
            ),
      );
      setCatalogRevision((r) => r + 1);
    },
    [ensureToken],
  );

  /* ─── Data Sources ─── */
  const saveDataSourceToDb = useCallback(
    async (input: DbDataSourceInput) => {
      const token = await ensureToken();
      const { dataSource } = await postDataSourceInDb(token, input);
      bumpPapercutBathySourceVersion();
      setDbDataSources((prev) => {
        const idx = prev.findIndex((s) => s.id === dataSource.id);
        const next =
          idx >= 0
            ? prev.map((s) => (s.id === dataSource.id ? dataSource : s))
            : [...prev, dataSource];
        return next.sort(
          (a, b) => b.priority - a.priority || a.name.localeCompare(b.name),
        );
      });
      setCatalogRevision((r) => r + 1);
      return dataSource;
    },
    [ensureToken],
  );

  const updateDataSourceInDb = useCallback(
    async (
      id: string,
      changes: Partial<Omit<DbDataSourceInput, "id">>,
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      const { dataSource } = await patchDataSourceInDb(token, id, {
        ...changes,
        confirmLocked,
      });
      bumpPapercutBathySourceVersion();
      setDbDataSources((prev) =>
        prev
          .map((s) => (s.id === dataSource.id ? dataSource : s))
          .sort(
            (a, b) => b.priority - a.priority || a.name.localeCompare(b.name),
          ),
      );
      setCatalogRevision((r) => r + 1);
      return dataSource;
    },
    [ensureToken],
  );

  const deleteDataSourceFromDb = useCallback(
    async (id: string, confirmLocked = false) => {
      const token = await ensureToken();
      await deleteDataSourceInDbApi(token, id, confirmLocked);
      bumpPapercutBathySourceVersion();
      setDbDataSources((prev) => prev.filter((s) => s.id !== id));
      setCatalogRevision((r) => r + 1);
    },
    [ensureToken],
  );

  const bulkDataSourcesInDb = useCallback(
    async (
      action: "delete" | "lock" | "unlock",
      ids: string[],
      confirmLocked = false,
    ) => {
      const token = await ensureToken();
      await bulkDataSourcesInDbApi(token, action, ids, confirmLocked);
      bumpPapercutBathySourceVersion();
      const idSet = new Set(ids);
      setDbDataSources((prev) =>
        action === "delete"
          ? prev.filter((s) => !idSet.has(s.id))
          : prev.map((s) =>
              idSet.has(s.id) ? { ...s, isLocked: action === "lock" } : s,
            ),
      );
      setCatalogRevision((r) => r + 1);
    },
    [ensureToken],
  );

  /* ─── Settings ─── */
  const saveSettingsToDb = useCallback(
    async (patch: Partial<DbSettingsRecord>) => {
      const token = await ensureToken();
      const { settings } = await putSettingsInDb(token, patch);
      setDbSettings(settings);
      setCatalogRevision((r) => r + 1);
      return settings;
    },
    [ensureToken],
  );

  const value = useMemo<CatalogContextValue>(
    () => ({
      isCatalogLoading,
      catalogLoaded,
      catalogError,
      catalogRevision,
      dbThemes,
      dbLayouts,
      dbGpxRoutes,
      dbMarkers,
      dbProducts,
      dbDataSources,
      dbSettings,
      isItemLocked,
      refreshCatalog,
      ensureToken,
      saveThemeToDb,
      updateThemeInDb,
      deleteThemeFromDb,
      bulkThemesInDb,
      saveLayoutToDb,
      updateLayoutInDb,
      deleteLayoutFromDb,
      bulkLayoutsInDb,
      uploadGpxToDb,
      duplicateGpxInDb,
      updateGpxInDb,
      deleteGpxFromDb,
      bulkGpxInDb,
      loadGpxXmlFromDb,
      saveMarkerToDb,
      updateMarkerInDb,
      deleteMarkerFromDb,
      bulkMarkersInDb,
      saveProductToDb,
      updateProductInDb,
      deleteProductFromDb,
      bulkProductsInDb,
      saveDataSourceToDb,
      updateDataSourceInDb,
      deleteDataSourceFromDb,
      bulkDataSourcesInDb,
      saveSettingsToDb,
    }),
    [
      isCatalogLoading,
      catalogLoaded,
      catalogError,
      catalogRevision,
      dbThemes,
      dbLayouts,
      dbGpxRoutes,
      dbMarkers,
      dbProducts,
      dbDataSources,
      dbSettings,
      isItemLocked,
      refreshCatalog,
      ensureToken,
      saveThemeToDb,
      updateThemeInDb,
      deleteThemeFromDb,
      bulkThemesInDb,
      saveLayoutToDb,
      updateLayoutInDb,
      deleteLayoutFromDb,
      bulkLayoutsInDb,
      uploadGpxToDb,
      duplicateGpxInDb,
      updateGpxInDb,
      deleteGpxFromDb,
      bulkGpxInDb,
      loadGpxXmlFromDb,
      saveMarkerToDb,
      updateMarkerInDb,
      deleteMarkerFromDb,
      bulkMarkersInDb,
      saveProductToDb,
      updateProductInDb,
      deleteProductFromDb,
      bulkProductsInDb,
      saveDataSourceToDb,
      updateDataSourceInDb,
      deleteDataSourceFromDb,
      bulkDataSourcesInDb,
      saveSettingsToDb,
    ],
  );

  return (
    <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>
  );
}

export function useCatalog(): CatalogContextValue {
  const ctx = useContext(CatalogContext);
  if (!ctx) {
    throw new Error("useCatalog must be used within a CatalogProvider");
  }
  return ctx;
}
