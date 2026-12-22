import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { createPortal } from "react-dom";
import { useCatalog } from "./CatalogContext";
import { useAuth } from "@/features/auth/ui/AuthContext";
import { usePosterContext } from "@/features/poster/ui/PosterContext";
import { useFormHandlers } from "@/features/poster/application/useFormHandlers";
import { useGpxUpload } from "@/features/routes/application/useGpxUpload";
import ConfirmModal from "@/shared/ui/ConfirmModal";
import {
  AddIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DatabaseIcon,
  DownloadIcon,
  EditIcon,
  LayersIcon,
  LayoutIcon,
  LockIcon,
  MarkersIcon,
  PresetsIcon,
  RouteIcon,
  SearchIcon,
  ThemeIcon,
  TrashIcon,
  UnlockIcon,
  UploadIcon,
} from "@/shared/ui/Icons";
import {
  DISPLAY_PALETTE_KEYS,
  type ThemeColors,
} from "@/features/theme/domain/types";
import { getThemeColorByPath } from "@/features/theme/domain/colorPaths";
import {
  DEFAULT_PRESET_ID,
  type PresetSnapshot,
} from "@/features/presets/domain/types";
import {
  createPresetId,
  resolveSnapshotLayoutName,
  resolveSnapshotPalette,
} from "@/features/presets/application/presetHelpers";
import { prepareSnapshotForDb } from "@/features/presets/infrastructure/presetsStorage";
import {
  sortProductsByRecentLoad,
  useRecentProductTimestamps,
} from "@/features/presets/infrastructure/recentProductsStorage";
import {
  createMarkerItem,
  createUploadedMarkerIcon,
  getUploadLabel,
} from "@/features/markers/infrastructure/helpers";
import {
  getGpxUploadLabel,
  readFileAsText,
} from "@/features/routes/infrastructure/helpers";
import { normalizeGpxFilename } from "@/features/routes/infrastructure/gpxLibrary";
import type {
  DbDataSourceCategory,
  DbDataSourceDepthUnit,
  DbDataSourceProviderType,
  DbDataSourceRecord,
  DbEntityKind,
  DbGpxRouteRecord,
  DbLayoutRecord,
  DbProductRecord,
  DbThemeRecord,
  DbUploadedMarkerRecord,
} from "../domain/types";
import type { DbDataSourceInput } from "../infrastructure/dbClient";

interface DatabaseManagerViewProps {
  onClose: () => void;
}

type LockFilter = "all" | "locked" | "unlocked";

interface TextPromptState {
  mode: "rename" | "duplicate";
  kind: DbEntityKind;
  id: string;
  title: string;
  initialName: string;
  initialDescription?: string;
  showDescription: boolean;
  isLocked: boolean;
}

interface PendingConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  destructive: boolean;
  onConfirm: () => Promise<void>;
}

interface DataSourceModalState {
  mode: "create" | "edit";
  source?: DbDataSourceRecord;
}

const TABS: {
  id: DbEntityKind;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "products", label: "Products", Icon: PresetsIcon },
  { id: "themes", label: "Themes", Icon: ThemeIcon },
  { id: "layouts", label: "Layouts", Icon: LayoutIcon },
  { id: "gpxRoutes", label: "GPX Routes", Icon: RouteIcon },
  { id: "markers", label: "Uploaded Markers", Icon: MarkersIcon },
  { id: "dataSources", label: "Data Sources", Icon: LayersIcon },
];

const PROVIDER_TYPE_LABELS: Record<DbDataSourceProviderType, string> = {
  arcgis_polygons: "ArcGIS Polygons",
  arcgis_image: "ArcGIS Image",
  xyz_terrarium: "XYZ Terrarium",
  reference: "Reference Only",
};

function formatBboxSummary(src: DbDataSourceRecord): string {
  if (
    src.bboxWest !== null &&
    src.bboxSouth !== null &&
    src.bboxEast !== null &&
    src.bboxNorth !== null
  ) {
    return `${src.bboxWest.toFixed(2)}, ${src.bboxSouth.toFixed(2)} → ${src.bboxEast.toFixed(2)}, ${src.bboxNorth.toFixed(2)}`;
  }
  return "Global coverage";
}

function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return "—";
  const km = meters / 1000;
  const mi = meters / 1609.344;
  return `${km < 10 ? km.toFixed(2) : km.toFixed(1)} km · ${
    mi < 10 ? mi.toFixed(2) : mi.toFixed(1)
  } mi`;
}

function formatDateShort(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function getThemePalette(colors: ThemeColors): string[] {
  return DISPLAY_PALETTE_KEYS.map(
    (key) => getThemeColorByPath(colors, key) || "#1a2634",
  );
}

function slugifyId(prefix: string, name: string, existingIds: Set<string>): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  const candidate = base || `${prefix}_${Date.now()}`;
  if (!existingIds.has(candidate)) return candidate;
  let counter = 2;
  while (existingIds.has(`${candidate}_${counter}`)) {
    counter += 1;
  }
  return `${candidate}_${counter}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

function TextPromptModal({
  state,
  onSubmit,
  onCancel,
}: {
  state: TextPromptState;
  onSubmit: (name: string, description: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(state.initialName);
  const [description, setDescription] = useState(
    state.initialDescription ?? "",
  );
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  const trimmed = name.trim();

  return createPortal(
    <div
      className="picker-modal-backdrop"
      role="presentation"
      onClick={onCancel}
    >
      <div
        className="picker-modal confirm-modal db-prompt-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="db-prompt-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="picker-modal-header">
          <h3 id="db-prompt-title">{state.title}</h3>
          <button
            type="button"
            className="picker-modal-close"
            onClick={onCancel}
            aria-label="Cancel"
          >
            <CloseIcon />
          </button>
        </div>

        <form
          className="db-prompt-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!trimmed) return;
            onSubmit(trimmed, description.trim());
          }}
        >
          <label className="db-prompt-field">
            <span>Name</span>
            <input
              ref={inputRef}
              type="text"
              className="db-prompt-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              required
            />
          </label>

          {state.showDescription ? (
            <label className="db-prompt-field">
              <span>Description</span>
              <input
                type="text"
                className="db-prompt-input"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={240}
                placeholder="Optional description"
              />
            </label>
          ) : null}

          <div className="confirm-modal-actions">
            <button
              type="button"
              className="save-theme-cancel"
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="save-theme-confirm"
              disabled={!trimmed}
            >
              {state.mode === "rename" ? "Save Name" : "Create Duplicate"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

function DataSourceFormModal({
  state,
  onSubmit,
  onCancel,
}: {
  state: DataSourceModalState;
  onSubmit: (values: Omit<DbDataSourceInput, "id">) => void;
  onCancel: () => void;
}) {
  const initial = state.source;
  const [name, setName] = useState(initial?.name ?? "");
  const [category, setCategory] = useState<DbDataSourceCategory>(
    initial?.category ?? "bathymetry",
  );
  const [providerType, setProviderType] = useState<DbDataSourceProviderType>(
    initial?.providerType ?? "arcgis_polygons",
  );
  const [endpointUrl, setEndpointUrl] = useState(initial?.endpointUrl ?? "");
  const [regionLabel, setRegionLabel] = useState(initial?.regionLabel ?? "");
  const [bboxWest, setBboxWest] = useState(
    initial?.bboxWest !== null && initial?.bboxWest !== undefined
      ? String(initial.bboxWest)
      : "",
  );
  const [bboxSouth, setBboxSouth] = useState(
    initial?.bboxSouth !== null && initial?.bboxSouth !== undefined
      ? String(initial.bboxSouth)
      : "",
  );
  const [bboxEast, setBboxEast] = useState(
    initial?.bboxEast !== null && initial?.bboxEast !== undefined
      ? String(initial.bboxEast)
      : "",
  );
  const [bboxNorth, setBboxNorth] = useState(
    initial?.bboxNorth !== null && initial?.bboxNorth !== undefined
      ? String(initial.bboxNorth)
      : "",
  );
  const [depthUnit, setDepthUnit] = useState<DbDataSourceDepthUnit>(
    initial?.depthUnit ?? "feet",
  );
  const [minField, setMinField] = useState(initial?.minField ?? "DEPTHMIN");
  const [maxField, setMaxField] = useState(initial?.maxField ?? "DEPTHMAX");
  const [priority, setPriority] = useState(
    initial ? String(initial.priority) : "100",
  );
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [formError, setFormError] = useState<string | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    nameInputRef.current?.focus();
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onCancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel]);

  function handleFormSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedUrl = endpointUrl.trim();
    if (!trimmedName) {
      setFormError("Please enter a source name.");
      return;
    }
    if (!trimmedUrl.toLowerCase().startsWith("https://")) {
      setFormError("Endpoint URL must start with https://.");
      return;
    }

    const rawBbox = [bboxWest.trim(), bboxSouth.trim(), bboxEast.trim(), bboxNorth.trim()];
    const hasAnyBbox = rawBbox.some((v) => v.length > 0);
    let parsedWest: number | null = null;
    let parsedSouth: number | null = null;
    let parsedEast: number | null = null;
    let parsedNorth: number | null = null;

    if (hasAnyBbox) {
      if (rawBbox.some((v) => v.length === 0)) {
        setFormError(
          "Provide all four bounding box coordinates (West, South, East, North) or leave all four blank for global coverage.",
        );
        return;
      }
      parsedWest = Number(rawBbox[0]);
      parsedSouth = Number(rawBbox[1]);
      parsedEast = Number(rawBbox[2]);
      parsedNorth = Number(rawBbox[3]);
      if (
        !Number.isFinite(parsedWest) ||
        !Number.isFinite(parsedSouth) ||
        !Number.isFinite(parsedEast) ||
        !Number.isFinite(parsedNorth)
      ) {
        setFormError("Bounding box coordinates must be valid numbers.");
        return;
      }
      if (parsedWest >= parsedEast || parsedSouth >= parsedNorth) {
        setFormError("Bounding box requires West < East and South < North.");
        return;
      }
    }

    const parsedPriority = Number(priority);
    if (!Number.isFinite(parsedPriority)) {
      setFormError("Priority must be a valid number.");
      return;
    }

    setFormError(null);
    onSubmit({
      name: trimmedName,
      category,
      providerType,
      endpointUrl: trimmedUrl,
      regionLabel: regionLabel.trim() || "Global",
      bboxWest: parsedWest,
      bboxSouth: parsedSouth,
      bboxEast: parsedEast,
      bboxNorth: parsedNorth,
      depthUnit,
      minField: providerType === "arcgis_polygons" ? minField.trim() : "",
      maxField: providerType === "arcgis_polygons" ? maxField.trim() : "",
      priority: Math.round(parsedPriority),
      enabled,
      notes: notes.trim(),
    });
  }

  return createPortal(
    <div
      className="picker-modal-backdrop"
      role="presentation"
      onClick={onCancel}
    >
      <div
        className="picker-modal confirm-modal db-prompt-modal db-source-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="db-source-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="picker-modal-header">
          <h3 id="db-source-modal-title">
            {state.mode === "create"
              ? "Add Elevation / Bathymetry Source"
              : `Edit "${state.source?.name ?? "Data Source"}"`}
          </h3>
          <button
            type="button"
            className="picker-modal-close"
            onClick={onCancel}
            aria-label="Cancel"
          >
            <CloseIcon />
          </button>
        </div>

        <form className="db-prompt-form" onSubmit={handleFormSubmit}>
          {formError ? (
            <p className="db-prompt-error" role="alert">
              {formError}
            </p>
          ) : null}

          <label className="db-prompt-field">
            <span>Name</span>
            <input
              ref={nameInputRef}
              type="text"
              className="db-prompt-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Maine Lake Bathymetry"
              maxLength={120}
              required
            />
          </label>

          <div className="db-prompt-row">
            <label className="db-prompt-field">
              <span>Category</span>
              <select
                className="db-prompt-input"
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as DbDataSourceCategory)
                }
              >
                <option value="bathymetry">Bathymetry (Depth)</option>
                <option value="elevation">Elevation (Land)</option>
              </select>
            </label>

            <label className="db-prompt-field">
              <span>Provider Type</span>
              <select
                className="db-prompt-input"
                value={providerType}
                onChange={(e) =>
                  setProviderType(e.target.value as DbDataSourceProviderType)
                }
              >
                <option value="arcgis_polygons">
                  ArcGIS REST Polygons (Layer)
                </option>
                <option value="arcgis_image">
                  ArcGIS ImageServer (Raster)
                </option>
                <option value="xyz_terrarium">XYZ Terrarium Tiles</option>
                <option value="reference">Reference / Catalog Only</option>
              </select>
            </label>
          </div>

          <label className="db-prompt-field">
            <span>Endpoint URL (HTTPS)</span>
            <input
              type="url"
              className="db-prompt-input"
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://example.gov/arcgis/rest/services/.../MapServer/1"
              maxLength={500}
              required
            />
          </label>

          <div className="db-prompt-row">
            <label className="db-prompt-field">
              <span>Region Label</span>
              <input
                type="text"
                className="db-prompt-input"
                value={regionLabel}
                onChange={(e) => setRegionLabel(e.target.value)}
                placeholder="e.g. New Hampshire, USA"
                maxLength={120}
              />
            </label>

            <label className="db-prompt-field">
              <span>Priority (higher overrides lower)</span>
              <input
                type="number"
                className="db-prompt-input"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                min={0}
                max={1000}
                step={1}
              />
            </label>
          </div>

          <div className="db-prompt-field">
            <span>Coverage Bounding Box (WGS84 — leave blank for Global)</span>
            <div className="db-prompt-row db-prompt-row--4">
              <input
                type="number"
                step="any"
                className="db-prompt-input"
                value={bboxWest}
                onChange={(e) => setBboxWest(e.target.value)}
                placeholder="West lon"
                aria-label="West longitude"
              />
              <input
                type="number"
                step="any"
                className="db-prompt-input"
                value={bboxSouth}
                onChange={(e) => setBboxSouth(e.target.value)}
                placeholder="South lat"
                aria-label="South latitude"
              />
              <input
                type="number"
                step="any"
                className="db-prompt-input"
                value={bboxEast}
                onChange={(e) => setBboxEast(e.target.value)}
                placeholder="East lon"
                aria-label="East longitude"
              />
              <input
                type="number"
                step="any"
                className="db-prompt-input"
                value={bboxNorth}
                onChange={(e) => setBboxNorth(e.target.value)}
                placeholder="North lat"
                aria-label="North latitude"
              />
            </div>
          </div>

          {category === "bathymetry" || providerType === "arcgis_polygons" ? (
            <div className="db-prompt-row">
              <label className="db-prompt-field">
                <span>Depth / Elevation Unit</span>
                <select
                  className="db-prompt-input"
                  value={depthUnit}
                  onChange={(e) =>
                    setDepthUnit(e.target.value as DbDataSourceDepthUnit)
                  }
                >
                  <option value="feet">Feet (ft)</option>
                  <option value="meters">Meters (m)</option>
                </select>
              </label>

              {providerType === "arcgis_polygons" ? (
                <div className="db-prompt-row">
                  <label className="db-prompt-field">
                    <span>Min Depth Field</span>
                    <input
                      type="text"
                      className="db-prompt-input"
                      value={minField}
                      onChange={(e) => setMinField(e.target.value)}
                      placeholder="DEPTHMIN"
                      maxLength={64}
                    />
                  </label>
                  <label className="db-prompt-field">
                    <span>Max Depth Field</span>
                    <input
                      type="text"
                      className="db-prompt-input"
                      value={maxField}
                      onChange={(e) => setMaxField(e.target.value)}
                      placeholder="DEPTHMAX"
                      maxLength={64}
                    />
                  </label>
                </div>
              ) : (
                <div />
              )}
            </div>
          ) : null}

          <label className="db-prompt-field">
            <span>Notes</span>
            <textarea
              className="db-prompt-textarea"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Agency attribution, schema notes, or limitations"
              maxLength={800}
              rows={2}
            />
          </label>

          <label className="db-prompt-checkbox">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>Enable this source for live map rendering</span>
          </label>

          <div className="confirm-modal-actions">
            <button
              type="button"
              className="save-theme-cancel"
              onClick={onCancel}
            >
              Cancel
            </button>
            <button type="submit" className="save-theme-confirm">
              {state.mode === "create" ? "Add Source" : "Save Changes"}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

export default function DatabaseManagerView({
  onClose,
}: DatabaseManagerViewProps) {
  const {
    isCatalogLoading,
    catalogError,
    dbProducts,
    dbThemes,
    dbLayouts,
    dbGpxRoutes,
    dbMarkers,
    dbDataSources,
    refreshCatalog,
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
  } = useCatalog();
  const { user, isAuthLoading, signInWithGoogle, signOutUser } = useAuth();
  const { state, dispatch, mapRef } = usePosterContext();
  const { handleThemeChange, handleLayoutChange } = useFormHandlers();
  const { addDbGpxFile, confirmReplaceRoutes } = useGpxUpload();

  const [activeTab, setActiveTab] = useState<DbEntityKind>("products");
  const [searchQuery, setSearchQuery] = useState("");
  const [lockFilter, setLockFilter] = useState<LockFilter>("all");
  const [layoutCategoryFilter, setLayoutCategoryFilter] = useState("all");
  const [dataSourceCategoryFilter, setDataSourceCategoryFilter] = useState<
    "all" | DbDataSourceCategory
  >("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [textPrompt, setTextPrompt] = useState<TextPromptState | null>(null);
  const [dataSourceModal, setDataSourceModal] =
    useState<DataSourceModalState | null>(null);
  const [pendingConfirm, setPendingConfirm] =
    useState<PendingConfirmState | null>(null);
  const [authPromptMessage, setAuthPromptMessage] = useState<string | null>(
    null,
  );
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [isMutating, setIsMutating] = useState(false);

  const gpxUploadInputRef = useRef<HTMLInputElement | null>(null);
  const markerUploadInputRef = useRef<HTMLInputElement | null>(null);

  // Clear selection & transient notices on tab change
  const switchTab = useCallback((nextTab: DbEntityKind) => {
    setActiveTab(nextTab);
    setSelectedIds(new Set());
    setSearchQuery("");
    setLockFilter("all");
    setLayoutCategoryFilter("all");
    setDataSourceCategoryFilter("all");
    setBannerError(null);
    setBannerNotice(null);
  }, []);

  // Escape closes the DB manager when no child modal is open
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (textPrompt || dataSourceModal || pendingConfirm || authPromptMessage)
        return;
      onClose();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [authPromptMessage, dataSourceModal, onClose, pendingConfirm, textPrompt]);

  const counts = useMemo<Record<DbEntityKind, number>>(
    () => ({
      products: dbProducts.length,
      themes: dbThemes.length,
      layouts: dbLayouts.length,
      gpxRoutes: dbGpxRoutes.length,
      markers: dbMarkers.length,
      dataSources: dbDataSources.length,
    }),
    [
      dbProducts.length,
      dbThemes.length,
      dbLayouts.length,
      dbGpxRoutes.length,
      dbMarkers.length,
      dbDataSources.length,
    ],
  );

  const layoutCategories = useMemo(() => {
    const map = new Map<string, string>();
    for (const l of dbLayouts) {
      if (!map.has(l.categoryId)) {
        map.set(l.categoryId, l.categoryName || l.categoryId);
      }
    }
    return Array.from(map.entries());
  }, [dbLayouts]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesLockFilter = useCallback(
    (isLocked: boolean) => {
      if (lockFilter === "locked") return isLocked;
      if (lockFilter === "unlocked") return !isLocked;
      return true;
    },
    [lockFilter],
  );

  const recentProductTimestamps = useRecentProductTimestamps();

  const filteredProducts = useMemo(() => {
    const matching = dbProducts.filter((item) => {
      if (!matchesLockFilter(item.isLocked)) return false;
      if (!normalizedQuery) return true;
      const layoutName = resolveSnapshotLayoutName(
        item.snapshot,
        state.customTemplates,
      );
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.id.toLowerCase().includes(normalizedQuery) ||
        layoutName.toLowerCase().includes(normalizedQuery) ||
        (item.snapshot?.form?.displayCity ?? "")
          .toLowerCase()
          .includes(normalizedQuery)
      );
    });
    return sortProductsByRecentLoad(matching, recentProductTimestamps);
  }, [
    dbProducts,
    matchesLockFilter,
    normalizedQuery,
    recentProductTimestamps,
    state.customTemplates,
  ]);

  const filteredThemes = useMemo(() => {
    return dbThemes.filter((item) => {
      if (!matchesLockFilter(item.isLocked)) return false;
      if (!normalizedQuery) return true;
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.id.toLowerCase().includes(normalizedQuery) ||
        (item.description || "").toLowerCase().includes(normalizedQuery)
      );
    });
  }, [dbThemes, matchesLockFilter, normalizedQuery]);

  const filteredLayouts = useMemo(() => {
    return dbLayouts.filter((item) => {
      if (!matchesLockFilter(item.isLocked)) return false;
      if (
        layoutCategoryFilter !== "all" &&
        item.categoryId !== layoutCategoryFilter
      ) {
        return false;
      }
      if (!normalizedQuery) return true;
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.id.toLowerCase().includes(normalizedQuery) ||
        item.categoryName.toLowerCase().includes(normalizedQuery) ||
        (item.description || "").toLowerCase().includes(normalizedQuery)
      );
    });
  }, [dbLayouts, layoutCategoryFilter, matchesLockFilter, normalizedQuery]);

  const filteredGpxRoutes = useMemo(() => {
    return dbGpxRoutes.filter((item) => {
      if (!matchesLockFilter(item.isLocked)) return false;
      if (!normalizedQuery) return true;
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.filename.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [dbGpxRoutes, matchesLockFilter, normalizedQuery]);

  const gpxProductRefsById = useMemo(() => {
    const productsByKey = new Map<string, Set<string>>();
    const addKey = (rawKey: string | undefined, productName: string) => {
      const trimmed = rawKey?.trim().toLowerCase();
      if (!trimmed) return;
      const base = trimmed.includes("/")
        ? trimmed.slice(trimmed.lastIndexOf("/") + 1)
        : trimmed;
      for (const key of [trimmed, base]) {
        if (!key) continue;
        let bucket = productsByKey.get(key);
        if (!bucket) {
          bucket = new Set<string>();
          productsByKey.set(key, bucket);
        }
        bucket.add(productName);
      }
    };

    for (const product of dbProducts) {
      const routes = product.snapshot?.routes;
      if (!Array.isArray(routes)) continue;
      for (const route of routes) {
        if (!route || typeof route !== "object") continue;
        const rawGpx = route.gpxFile ?? route.sourceFilename;
        if (typeof route.gpxFile === "string") {
          addKey(route.gpxFile, product.name);
        }
        if (typeof route.sourceFilename === "string") {
          addKey(route.sourceFilename, product.name);
        }
        if (typeof rawGpx === "string" && rawGpx.trim()) {
          addKey(normalizeGpxFilename(rawGpx, route.label), product.name);
        }
      }
    }

    const result = new Map<string, string[]>();
    for (const gpx of dbGpxRoutes) {
      const matches = new Set<string>();
      const candidateKeys = [
        gpx.filename.trim().toLowerCase(),
        normalizeGpxFilename(gpx.filename, gpx.name).toLowerCase(),
        gpx.id.trim().toLowerCase(),
      ];
      for (const key of candidateKeys) {
        const names = productsByKey.get(key);
        if (names) {
          for (const name of names) matches.add(name);
        }
      }
      result.set(gpx.id, Array.from(matches));
    }
    return result;
  }, [dbGpxRoutes, dbProducts]);

  const filteredMarkers = useMemo(() => {
    return dbMarkers.filter((item) => {
      if (!matchesLockFilter(item.isLocked)) return false;
      if (!normalizedQuery) return true;
      return (
        item.label.toLowerCase().includes(normalizedQuery) ||
        item.id.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [dbMarkers, matchesLockFilter, normalizedQuery]);

  const filteredDataSources = useMemo(() => {
    return dbDataSources.filter((item) => {
      if (!matchesLockFilter(item.isLocked)) return false;
      if (
        dataSourceCategoryFilter !== "all" &&
        item.category !== dataSourceCategoryFilter
      ) {
        return false;
      }
      if (!normalizedQuery) return true;
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.id.toLowerCase().includes(normalizedQuery) ||
        item.regionLabel.toLowerCase().includes(normalizedQuery) ||
        item.endpointUrl.toLowerCase().includes(normalizedQuery) ||
        item.category.toLowerCase().includes(normalizedQuery) ||
        item.providerType.toLowerCase().includes(normalizedQuery) ||
        (item.notes || "").toLowerCase().includes(normalizedQuery)
      );
    });
  }, [
    dbDataSources,
    dataSourceCategoryFilter,
    matchesLockFilter,
    normalizedQuery,
  ]);

  const visibleIds = useMemo(() => {
    switch (activeTab) {
      case "products":
        return filteredProducts.map((item) => item.id);
      case "themes":
        return filteredThemes.map((item) => item.id);
      case "layouts":
        return filteredLayouts.map((item) => item.id);
      case "gpxRoutes":
        return filteredGpxRoutes.map((item) => item.id);
      case "markers":
        return filteredMarkers.map((item) => item.id);
      case "dataSources":
        return filteredDataSources.map((item) => item.id);
    }
  }, [
    activeTab,
    filteredDataSources,
    filteredGpxRoutes,
    filteredLayouts,
    filteredMarkers,
    filteredProducts,
    filteredThemes,
  ]);

  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  function requireEditAuth(actionDescription: string): boolean {
    if (user) return true;
    setAuthPromptMessage(
      `Sign in with Google to ${actionDescription} in PostgreSQL.`,
    );
    return false;
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function toggleSelectAllVisible() {
    setSelectedIds((prev) => {
      if (allVisibleSelected) {
        const next = new Set(prev);
        for (const id of visibleIds) next.delete(id);
        return next;
      }
      return new Set([...prev, ...visibleIds]);
    });
  }

  async function runMutation(fn: () => Promise<void>, successMessage?: string) {
    setIsMutating(true);
    setBannerError(null);
    setBannerNotice(null);
    try {
      await fn();
      if (successMessage) setBannerNotice(successMessage);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : "Database operation failed.",
      );
    } finally {
      setIsMutating(false);
    }
  }

  /* ─── Load onto map canvas ─── */
  function handleLoadProduct(product: DbProductRecord) {
    dispatch({ type: "APPLY_PRESET", presetId: product.id });
    onClose();
  }

  function handleLoadTheme(theme: DbThemeRecord) {
    handleThemeChange(theme.id);
    onClose();
  }

  function handleLoadLayout(layout: DbLayoutRecord) {
    handleLayoutChange(layout.id);
    onClose();
  }

  async function handleLoadGpxRoute(gpx: DbGpxRouteRecord) {
    setBannerError(null);
    setIsMutating(true);
    try {
      const result = await addDbGpxFile(gpx.filename, gpx.name);
      if (result.status === "needs-confirmation") {
        confirmReplaceRoutes(result.pendingRoute, result.newBounds);
      }
      if (!state.form.showRoutes) {
        dispatch({ type: "SET_FIELD", name: "showRoutes", value: true });
      }
      onClose();
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : "Could not load GPX route.",
      );
    } finally {
      setIsMutating(false);
    }
  }

  function handleLoadMarker(marker: DbUploadedMarkerRecord) {
    const center = mapRef.current?.getCenter();
    const lat = center?.lat ?? (Number(state.form.latitude) || 0);
    const lon = center?.lng ?? (Number(state.form.longitude) || 0);
    const created = createMarkerItem({
      lat,
      lon,
      iconId: marker.id,
      defaults: state.markerDefaults,
    });
    dispatch({ type: "ADD_MARKER", marker: created });
    if (!state.form.showCustomMarkers) {
      dispatch({ type: "SET_FIELD", name: "showCustomMarkers", value: true });
    }
    onClose();
  }

  async function handleDownloadGpx(gpx: DbGpxRouteRecord) {
    setBannerError(null);
    try {
      const xml = await loadGpxXmlFromDb(gpx.filename);
      if (!xml) {
        setBannerError(`Could not download "${gpx.filename}".`);
        return;
      }
      const blob = new Blob([xml], { type: "application/gpx+xml" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = gpx.filename;
      anchor.rel = "noopener";
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      window.setTimeout(() => {
        anchor.remove();
      }, 1_000);
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 10_000);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : "Could not download GPX file.",
      );
    }
  }

  /* ─── Lock / Unlock ─── */
  function handleToggleLock(
    kind: DbEntityKind,
    id: string,
    label: string,
    currentlyLocked: boolean,
  ) {
    if (!requireEditAuth(currentlyLocked ? "unlock items" : "lock items")) {
      return;
    }

    const executeToggle = async (confirmLocked: boolean) => {
      const nextLocked = !currentlyLocked;
      await runMutation(async () => {
        if (kind === "products") {
          await updateProductInDb(id, { isLocked: nextLocked }, confirmLocked);
        } else if (kind === "themes") {
          await updateThemeInDb(id, { isLocked: nextLocked }, confirmLocked);
        } else if (kind === "layouts") {
          await updateLayoutInDb(id, { isLocked: nextLocked }, confirmLocked);
        } else if (kind === "gpxRoutes") {
          await updateGpxInDb(id, { isLocked: nextLocked }, confirmLocked);
        } else if (kind === "markers") {
          await updateMarkerInDb(id, { isLocked: nextLocked }, confirmLocked);
        } else if (kind === "dataSources") {
          await updateDataSourceInDb(
            id,
            { isLocked: nextLocked },
            confirmLocked,
          );
        }
      });
    };

    if (currentlyLocked) {
      setPendingConfirm({
        title: "Unlock Protected Item",
        message: `"${label}" is currently LOCKED to prevent accidental edits or deletion.\n\nConfirm that you want to unlock it?`,
        confirmLabel: "Unlock Item",
        destructive: true,
        onConfirm: () => executeToggle(true),
      });
      return;
    }

    void executeToggle(false);
  }

  /* ─── Rename & Duplicate ─── */
  function openRenameModal(
    kind: DbEntityKind,
    id: string,
    currentName: string,
    isLocked: boolean,
    currentDescription?: string,
  ) {
    if (!requireEditAuth("rename items")) return;
    setTextPrompt({
      mode: "rename",
      kind,
      id,
      title: `Rename "${currentName}"`,
      initialName: currentName,
      initialDescription: currentDescription,
      showDescription: kind === "themes" || kind === "layouts",
      isLocked,
    });
  }

  function openDuplicateModal(
    kind: DbEntityKind,
    id: string,
    currentName: string,
    currentDescription?: string,
  ) {
    if (!requireEditAuth("duplicate items")) return;
    setTextPrompt({
      mode: "duplicate",
      kind,
      id,
      title: `Duplicate "${currentName}"`,
      initialName: `${currentName} Copy`,
      initialDescription: currentDescription,
      showDescription: kind === "themes" || kind === "layouts",
      isLocked: false,
    });
  }

  function handleTextPromptSubmit(newName: string, newDescription: string) {
    if (!textPrompt) return;
    const prompt = textPrompt;
    setTextPrompt(null);

    if (prompt.mode === "rename") {
      const executeRename = async (confirmLocked: boolean) => {
        await runMutation(async () => {
          if (prompt.kind === "products") {
            await updateProductInDb(
              prompt.id,
              { name: newName },
              confirmLocked,
            );
            dispatch({
              type: "RENAME_PRESET",
              presetId: prompt.id,
              name: newName,
            });
          } else if (prompt.kind === "themes") {
            await updateThemeInDb(
              prompt.id,
              { name: newName, description: newDescription },
              confirmLocked,
            );
          } else if (prompt.kind === "layouts") {
            await updateLayoutInDb(
              prompt.id,
              { name: newName, description: newDescription },
              confirmLocked,
            );
          } else if (prompt.kind === "gpxRoutes") {
            await updateGpxInDb(prompt.id, { name: newName }, confirmLocked);
          } else if (prompt.kind === "markers") {
            await updateMarkerInDb(
              prompt.id,
              { label: newName },
              confirmLocked,
            );
          }
        }, `Renamed to "${newName}".`);
      };

      if (prompt.isLocked) {
        setPendingConfirm({
          title: "Locked Item — Confirm Rename",
          message: `"${prompt.initialName}" is LOCKED to protect against accidental edits.\n\nConfirm renaming it to "${newName}"?`,
          confirmLabel: "Rename Locked Item",
          destructive: true,
          onConfirm: () => executeRename(true),
        });
        return;
      }

      void executeRename(false);
      return;
    }

    // Duplicate mode
    void runMutation(async () => {
      if (prompt.kind === "products") {
        const source = dbProducts.find((p) => p.id === prompt.id);
        if (!source) return;
        const hydrated = state.presets.find((p) => p.id === prompt.id);
        const newId = createPresetId();
        if (hydrated) {
          const prepared = prepareSnapshotForDb(hydrated.snapshot);
          await saveProductToDb({
            id: newId,
            name: newName,
            snapshot: prepared.snapshot,
            gpxAttachments: prepared.gpxAttachments,
          });
        } else {
          await saveProductToDb({
            id: newId,
            name: newName,
            snapshot: JSON.parse(
              JSON.stringify(source.snapshot),
            ) as PresetSnapshot,
          });
        }
      } else if (prompt.kind === "themes") {
        const source = dbThemes.find((t) => t.id === prompt.id);
        if (!source) return;
        const newId = slugifyId(
          "theme",
          newName,
          new Set(dbThemes.map((t) => t.id)),
        );
        await saveThemeToDb({
          id: newId,
          name: newName,
          description: newDescription,
          colors: JSON.parse(JSON.stringify(source.colors)) as ThemeColors,
        });
      } else if (prompt.kind === "layouts") {
        const source = dbLayouts.find((l) => l.id === prompt.id);
        if (!source) return;
        const newId = slugifyId(
          "layout",
          newName,
          new Set(dbLayouts.map((l) => l.id)),
        );
        await saveLayoutToDb({
          id: newId,
          categoryId: source.categoryId,
          categoryName: source.categoryName,
          name: newName,
          description: newDescription,
          width: source.width,
          height: source.height,
          unit: source.unit,
          posterWidthCm: source.posterWidthCm,
          posterHeightCm: source.posterHeightCm,
          guides: source.guides ?? null,
        });
      } else if (prompt.kind === "gpxRoutes") {
        await duplicateGpxInDb(prompt.id, newName);
      } else if (prompt.kind === "markers") {
        const source = dbMarkers.find((m) => m.id === prompt.id);
        if (!source) return;
        const newId = slugifyId(
          "marker",
          newName,
          new Set(dbMarkers.map((m) => m.id)),
        );
        await saveMarkerToDb({
          id: newId,
          label: newName,
          svgDataUrl: source.svgDataUrl,
        });
      } else if (prompt.kind === "dataSources") {
        const source = dbDataSources.find((s) => s.id === prompt.id);
        if (!source) return;
        const newId = slugifyId(
          "source",
          newName,
          new Set(dbDataSources.map((s) => s.id)),
        );
        await saveDataSourceToDb({
          id: newId,
          name: newName,
          category: source.category,
          providerType: source.providerType,
          endpointUrl: source.endpointUrl,
          regionLabel: source.regionLabel,
          bboxWest: source.bboxWest,
          bboxSouth: source.bboxSouth,
          bboxEast: source.bboxEast,
          bboxNorth: source.bboxNorth,
          depthUnit: source.depthUnit,
          minField: source.minField,
          maxField: source.maxField,
          priority: source.priority,
          enabled: source.enabled,
          notes: source.notes,
        });
      }
    }, `Created "${newName}".`);
  }

  /* ─── Data Source Create / Edit / Toggle ─── */
  function openCreateDataSourceModal() {
    if (!requireEditAuth("add data sources")) return;
    setDataSourceModal({ mode: "create" });
  }

  function openEditDataSourceModal(source: DbDataSourceRecord) {
    if (!requireEditAuth("edit data sources")) return;
    setDataSourceModal({ mode: "edit", source });
  }

  function handleToggleDataSourceEnabled(source: DbDataSourceRecord) {
    if (!requireEditAuth("toggle data sources")) return;
    const nextEnabled = !source.enabled;
    const executeToggle = async (confirmLocked: boolean) => {
      await runMutation(
        async () => {
          await updateDataSourceInDb(
            source.id,
            { enabled: nextEnabled },
            confirmLocked,
          );
        },
        `${nextEnabled ? "Enabled" : "Disabled"} "${source.name}".`,
      );
    };

    if (source.isLocked) {
      setPendingConfirm({
        title: "Locked Data Source — Confirm Change",
        message: `"${source.name}" is LOCKED.\n\nConfirm ${nextEnabled ? "enabling" : "disabling"} it?`,
        confirmLabel: nextEnabled ? "Enable Locked Source" : "Disable Locked Source",
        destructive: true,
        onConfirm: () => executeToggle(true),
      });
      return;
    }

    void executeToggle(false);
  }

  function handleDataSourceModalSubmit(
    values: Omit<DbDataSourceInput, "id">,
  ) {
    if (!dataSourceModal) return;
    const modal = dataSourceModal;
    setDataSourceModal(null);

    if (modal.mode === "create") {
      const newId = slugifyId(
        "source",
        values.name,
        new Set(dbDataSources.map((s) => s.id)),
      );
      void runMutation(async () => {
        await saveDataSourceToDb({
          id: newId,
          ...values,
        });
      }, `Added "${values.name}".`);
      return;
    }

    const existing = modal.source;
    if (!existing) return;

    const executeUpdate = async (confirmLocked: boolean) => {
      await runMutation(async () => {
        await updateDataSourceInDb(existing.id, values, confirmLocked);
      }, `Updated "${values.name}".`);
    };

    if (existing.isLocked) {
      setPendingConfirm({
        title: "Locked Data Source — Confirm Edit",
        message: `"${existing.name}" is LOCKED to protect against accidental edits.\n\nConfirm saving your changes?`,
        confirmLabel: "Save Changes",
        destructive: true,
        onConfirm: () => executeUpdate(true),
      });
      return;
    }

    void executeUpdate(false);
  }

  /* ─── Single Delete ─── */
  function requestDeleteItem(
    kind: DbEntityKind,
    id: string,
    label: string,
    isLocked: boolean,
  ) {
    if (!requireEditAuth("delete items")) return;
    if (kind === "products" && id === DEFAULT_PRESET_ID) return;

    setPendingConfirm({
      title: isLocked ? "Locked Item — Confirm Deletion" : "Delete Item",
      message: isLocked
        ? `"${label}" is LOCKED to protect against accidental deletion.\n\nAre you sure you want to permanently delete it from the database?`
        : `Permanently delete "${label}" from the database? This cannot be undone.`,
      confirmLabel: isLocked ? "Delete Locked Item" : "Delete",
      destructive: true,
      onConfirm: async () => {
        await runMutation(async () => {
          if (kind === "products") {
            await deleteProductFromDb(id, isLocked);
            dispatch({ type: "REMOVE_PRESET", presetId: id });
          } else if (kind === "themes") {
            if (state.form.theme === id) {
              const fallback = dbThemes.find((t) => t.id !== id);
              if (fallback) handleThemeChange(fallback.id);
            }
            await deleteThemeFromDb(id, isLocked);
          } else if (kind === "layouts") {
            if (state.form.layout === id) {
              const fallback = dbLayouts.find((l) => l.id !== id);
              if (fallback) handleLayoutChange(fallback.id);
            }
            await deleteLayoutFromDb(id, isLocked);
          } else if (kind === "gpxRoutes") {
            await deleteGpxFromDb(id, isLocked);
          } else if (kind === "markers") {
            await deleteMarkerFromDb(id, isLocked);
          } else if (kind === "dataSources") {
            await deleteDataSourceFromDb(id, isLocked);
          }
          setSelectedIds((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        }, `Deleted "${label}".`);
      },
    });
  }

  /* ─── Bulk Actions ─── */
  function getSelectedLockedCount(): number {
    if (activeTab === "products") {
      return dbProducts.filter((p) => selectedIds.has(p.id) && p.isLocked)
        .length;
    }
    if (activeTab === "themes") {
      return dbThemes.filter((t) => selectedIds.has(t.id) && t.isLocked).length;
    }
    if (activeTab === "layouts") {
      return dbLayouts.filter((l) => selectedIds.has(l.id) && l.isLocked)
        .length;
    }
    if (activeTab === "gpxRoutes") {
      return dbGpxRoutes.filter((g) => selectedIds.has(g.id) && g.isLocked)
        .length;
    }
    if (activeTab === "dataSources") {
      return dbDataSources.filter((s) => selectedIds.has(s.id) && s.isLocked)
        .length;
    }
    return dbMarkers.filter((m) => selectedIds.has(m.id) && m.isLocked).length;
  }

  function requestBulkAction(action: "lock" | "unlock" | "delete") {
    const rawIds = Array.from(selectedIds);
    const ids =
      activeTab === "products" && action === "delete"
        ? rawIds.filter((id) => id !== DEFAULT_PRESET_ID)
        : rawIds;
    if (ids.length === 0) return;

    if (!requireEditAuth(`${action} selected items`)) return;

    const executeBulk = async (confirmLocked: boolean) => {
      await runMutation(async () => {
        if (activeTab === "products") {
          await bulkProductsInDb(action, ids, confirmLocked);
          if (action === "delete") {
            for (const id of ids) {
              dispatch({ type: "REMOVE_PRESET", presetId: id });
            }
          }
        } else if (activeTab === "themes") {
          await bulkThemesInDb(action, ids, confirmLocked);
        } else if (activeTab === "layouts") {
          await bulkLayoutsInDb(action, ids, confirmLocked);
        } else if (activeTab === "gpxRoutes") {
          await bulkGpxInDb(action, ids, confirmLocked);
        } else if (activeTab === "markers") {
          await bulkMarkersInDb(action, ids, confirmLocked);
        } else if (activeTab === "dataSources") {
          await bulkDataSourcesInDb(action, ids, confirmLocked);
        }
        setSelectedIds(new Set());
      }, `${action === "delete" ? "Deleted" : action === "lock" ? "Locked" : "Unlocked"} ${ids.length} item${ids.length === 1 ? "" : "s"}.`);
    };

    if (action === "lock") {
      void executeBulk(false);
      return;
    }

    const lockedCount = getSelectedLockedCount();

    if (action === "unlock") {
      if (lockedCount === 0) {
        void executeBulk(false);
        return;
      }
      setPendingConfirm({
        title: "Unlock Selected Items",
        message: `${lockedCount} selected item${lockedCount === 1 ? " is" : "s are"} currently LOCKED.\n\nConfirm unlocking ${lockedCount === 1 ? "this item" : `these ${lockedCount} items`}?`,
        confirmLabel: "Unlock Selected",
        destructive: true,
        onConfirm: () => executeBulk(true),
      });
      return;
    }

    // Bulk delete
    setPendingConfirm({
      title:
        lockedCount > 0
          ? "Locked Items Selected — Confirm Bulk Deletion"
          : `Delete ${ids.length} Item${ids.length === 1 ? "" : "s"}`,
      message:
        lockedCount > 0
          ? `Your selection includes ${lockedCount} LOCKED item${lockedCount === 1 ? "" : "s"}.\n\nConfirm permanently deleting all ${ids.length} selected item${ids.length === 1 ? "" : "s"} from the database? This cannot be undone.`
          : `Permanently delete ${ids.length} selected item${ids.length === 1 ? "" : "s"} from the database? This cannot be undone.`,
      confirmLabel:
        lockedCount > 0
          ? `Delete ${ids.length} (Including Locked)`
          : `Delete ${ids.length}`,
      destructive: true,
      onConfirm: () => executeBulk(lockedCount > 0),
    });
  }

  /* ─── Direct Uploads inside DB Manager ─── */
  async function handleGpxFilesUpload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    if (!requireEditAuth("upload GPX routes")) return;

    await runMutation(async () => {
      let uploaded = 0;
      for (const file of files) {
        if (!file.name.toLowerCase().endsWith(".gpx")) continue;
        const xml = await readFileAsText(file);
        await uploadGpxToDb({
          filename: file.name,
          name: getGpxUploadLabel(file.name),
          xml,
        });
        uploaded += 1;
      }
      if (uploaded === 0) {
        throw new Error("Please select one or more .gpx files.");
      }
    }, `Uploaded ${files.length} GPX file${files.length === 1 ? "" : "s"}.`);
  }

  async function handleMarkerFilesUpload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;
    if (!requireEditAuth("upload marker icons")) return;

    await runMutation(async () => {
      for (const file of files) {
        const dataUrl = await readFileAsDataUrl(file);
        const icon = createUploadedMarkerIcon({
          label: getUploadLabel(file.name),
          dataUrl,
          tintWithMarkerColor:
            file.type === "image/svg+xml" ||
            file.name.toLowerCase().endsWith(".svg"),
        });
        await saveMarkerToDb({
          id: icon.id,
          label: icon.label,
          svgDataUrl: icon.dataUrl ?? dataUrl,
        });
      }
    }, `Uploaded ${files.length} marker icon${files.length === 1 ? "" : "s"}.`);
  }

  return (
    <div
      className="db-manager-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Catalog Database Manager"
    >
      <div className="db-manager-shell">
        {/* ── Header ── */}
        <header className="db-manager-header">
          <div className="db-manager-brand">
            <DatabaseIcon className="db-manager-brand-icon" />
            <div className="db-manager-brand-text">
              <h1>Database</h1>
              <span className="db-manager-subtitle">
                {counts.products} products &middot; {counts.themes} themes
                &middot; {counts.layouts} layouts &middot; {counts.gpxRoutes}{" "}
                GPX &middot; {counts.markers} markers &middot;{" "}
                {counts.dataSources} sources
              </span>
            </div>
          </div>

          <div className="db-manager-header-actions">
            {isAuthLoading ? null : user ? (
              <div className="db-manager-account">
                <span className="db-manager-account-email" title={user.email ?? ""}>
                  {user.email ?? user.displayName ?? "Signed in"}
                </span>
                <button
                  type="button"
                  className="db-btn db-btn--subtle"
                  onClick={() => void signOutUser()}
                >
                  Sign out
                </button>
              </div>
            ) : (
              <div className="db-manager-account">
                <span className="db-manager-readonly-note">
                  Read-only · sign in to edit
                </span>
                <button
                  type="button"
                  className="db-btn db-btn--primary"
                  onClick={() => void signInWithGoogle()}
                >
                  Sign in with Google
                </button>
              </div>
            )}

            <button
              type="button"
              className="db-btn db-btn--close"
              onClick={onClose}
              aria-label="Close database manager"
              title="Close (Esc)"
            >
              <CloseIcon />
              <span>Close</span>
            </button>
          </div>
        </header>

        {/* ── Tab Strip ── */}
        <nav className="db-manager-tabs" aria-label="Database collections">
          {TABS.map(({ id, label, Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                className={`db-tab-btn${isActive ? " is-active" : ""}`}
                onClick={() => switchTab(id)}
                aria-current={isActive ? "page" : undefined}
              >
                <Icon className="db-tab-icon" />
                <span>{label}</span>
                <span className="db-tab-count">{counts[id]}</span>
              </button>
            );
          })}
        </nav>

        {/* ── Toolbar (Search, Filters, Upload, Bulk Selection) ── */}
        <div className="db-manager-toolbar">
          <div className="db-toolbar-left">
            <label className="db-search-box">
              <SearchIcon className="db-search-icon" />
              <input
                type="search"
                className="db-search-input"
                placeholder={`Search ${TABS.find((t) => t.id === activeTab)?.label.toLowerCase()}…`}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
              {searchQuery ? (
                <button
                  type="button"
                  className="db-search-clear"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                >
                  <CloseIcon />
                </button>
              ) : null}
            </label>

            <div className="db-filter-group" role="group" aria-label="Lock filter">
              {(["all", "locked", "unlocked"] as LockFilter[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`db-filter-btn${lockFilter === mode ? " is-active" : ""}`}
                  onClick={() => setLockFilter(mode)}
                >
                  {mode === "all"
                    ? "All"
                    : mode === "locked"
                      ? "Locked"
                      : "Unlocked"}
                </button>
              ))}
            </div>

            {activeTab === "layouts" && layoutCategories.length > 1 ? (
              <select
                className="db-category-select"
                aria-label="Filter by layout category"
                value={layoutCategoryFilter}
                onChange={(e) => setLayoutCategoryFilter(e.target.value)}
              >
                <option value="all">All categories</option>
                {layoutCategories.map(([catId, catName]) => (
                  <option key={catId} value={catId}>
                    {catName}
                  </option>
                ))}
              </select>
            ) : null}

            {activeTab === "dataSources" ? (
              <select
                className="db-category-select"
                aria-label="Filter by data source category"
                value={dataSourceCategoryFilter}
                onChange={(e) =>
                  setDataSourceCategoryFilter(
                    e.target.value as "all" | DbDataSourceCategory,
                  )
                }
              >
                <option value="all">All types</option>
                <option value="bathymetry">Bathymetry</option>
                <option value="elevation">Elevation</option>
              </select>
            ) : null}
          </div>

          <div className="db-toolbar-right">
            {visibleIds.length > 0 ? (
              <label className="db-select-all-toggle">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                />
                <span>Select all ({visibleIds.length})</span>
              </label>
            ) : null}

            {activeTab === "gpxRoutes" ? (
              <>
                <input
                  ref={gpxUploadInputRef}
                  type="file"
                  accept=".gpx,application/gpx+xml,application/xml,text/xml"
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => void handleGpxFilesUpload(e)}
                />
                <button
                  type="button"
                  className="db-btn db-btn--primary"
                  disabled={isMutating}
                  onClick={() => {
                    if (!requireEditAuth("upload GPX routes")) return;
                    gpxUploadInputRef.current?.click();
                  }}
                >
                  <UploadIcon />
                  <span>Upload GPX</span>
                </button>
              </>
            ) : null}

            {activeTab === "markers" ? (
              <>
                <input
                  ref={markerUploadInputRef}
                  type="file"
                  accept=".svg,.png,.jpg,.jpeg,.webp,image/*"
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => void handleMarkerFilesUpload(e)}
                />
                <button
                  type="button"
                  className="db-btn db-btn--primary"
                  disabled={isMutating}
                  onClick={() => {
                    if (!requireEditAuth("upload marker icons")) return;
                    markerUploadInputRef.current?.click();
                  }}
                >
                  <UploadIcon />
                  <span>Upload Marker</span>
                </button>
              </>
            ) : null}

            {activeTab === "dataSources" ? (
              <button
                type="button"
                className="db-btn db-btn--primary"
                disabled={isMutating}
                onClick={openCreateDataSourceModal}
              >
                <AddIcon />
                <span>Add Data Source</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* ── Bulk Action Bar ── */}
        {selectedIds.size > 0 ? (
          <div className="db-bulk-bar" role="region" aria-label="Bulk actions">
            <span className="db-bulk-count">
              {selectedIds.size} selected
            </span>
            <div className="db-bulk-actions">
              <button
                type="button"
                className="db-btn db-btn--subtle"
                disabled={isMutating}
                onClick={() => requestBulkAction("lock")}
              >
                <LockIcon />
                <span>Lock</span>
              </button>
              <button
                type="button"
                className="db-btn db-btn--subtle"
                disabled={isMutating}
                onClick={() => requestBulkAction("unlock")}
              >
                <UnlockIcon />
                <span>Unlock</span>
              </button>
              <button
                type="button"
                className="db-btn db-btn--danger"
                disabled={isMutating}
                onClick={() => requestBulkAction("delete")}
              >
                <TrashIcon />
                <span>Delete</span>
              </button>
              <button
                type="button"
                className="db-btn db-btn--ghost"
                onClick={() => setSelectedIds(new Set())}
              >
                Clear
              </button>
            </div>
          </div>
        ) : null}

        {/* ── Feedback Banners ── */}
        {catalogError || bannerError ? (
          <div className="db-banner db-banner--error" role="alert">
            <span>{bannerError || catalogError}</span>
            {catalogError ? (
              <button
                type="button"
                className="db-btn db-btn--subtle"
                onClick={() => void refreshCatalog()}
              >
                Retry
              </button>
            ) : (
              <button
                type="button"
                className="db-banner-dismiss"
                onClick={() => setBannerError(null)}
                aria-label="Dismiss error"
              >
                <CloseIcon />
              </button>
            )}
          </div>
        ) : null}

        {bannerNotice ? (
          <div className="db-banner db-banner--notice" role="status">
            <span>{bannerNotice}</span>
            <button
              type="button"
              className="db-banner-dismiss"
              onClick={() => setBannerNotice(null)}
              aria-label="Dismiss notice"
            >
              <CloseIcon />
            </button>
          </div>
        ) : null}

        {/* ── Scrollable Body ── */}
        <main className="db-manager-body">
          {isCatalogLoading &&
          dbProducts.length === 0 &&
          dbThemes.length === 0 ? (
            <div className="db-empty-state">
              <p>Loading catalog…</p>
            </div>
          ) : null}

          {/* 1. PRODUCTS TAB */}
          {activeTab === "products" ? (
            filteredProducts.length === 0 ? (
              <div className="db-empty-state">
                <p>No products match your current search or filter.</p>
              </div>
            ) : (
              <div className="db-grid db-grid--products">
                {filteredProducts.map((product) => {
                  const isDefault = product.id === DEFAULT_PRESET_ID;
                  const isLoaded = product.id === state.activePresetId;
                  const isChecked = selectedIds.has(product.id);
                  const palette = resolveSnapshotPalette(
                    product.snapshot,
                    state.savedThemes,
                  );
                  const layoutName = resolveSnapshotLayoutName(
                    product.snapshot,
                    state.customTemplates,
                  );
                  const routeCount = Array.isArray(product.snapshot?.routes)
                    ? product.snapshot.routes.length
                    : 0;
                  const updatedLabel = formatDateShort(product.updatedAt);

                  return (
                    <article
                      key={product.id}
                      className={`db-card${isChecked ? " is-checked" : ""}${
                        product.isLocked ? " is-locked" : ""
                      }${isLoaded ? " is-active-on-map" : ""}`}
                    >
                      <div
                        className="db-card-palette"
                        onClick={() => handleLoadProduct(product)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleLoadProduct(product);
                          }
                        }}
                        title={`Load "${product.name}" onto map`}
                      >
                        {palette.map((color, idx) => (
                          <span
                            key={`${product.id}-c-${idx}`}
                            className="db-card-palette-chip"
                            style={{ backgroundColor: color }}
                          />
                        ))}
                      </div>

                      <div className="db-card-content">
                        <div className="db-card-top">
                          <label className="db-checkbox-wrap">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelect(product.id)}
                              aria-label={`Select ${product.name}`}
                            />
                          </label>

                          <button
                            type="button"
                            className="db-card-title-btn"
                            onClick={() => handleLoadProduct(product)}
                            title={`Load "${product.name}" onto map`}
                          >
                            <span className="db-card-title">{product.name}</span>
                            {product.isLocked ? (
                              <LockIcon
                                className="db-lock-icon"
                                aria-label="Locked"
                              />
                            ) : null}
                          </button>
                        </div>

                        <p className="db-card-meta">
                          {isDefault ? "Startup · " : ""}
                          {isLoaded ? "Active · " : ""}
                          {layoutName}
                          {routeCount > 0
                            ? ` · ${routeCount} route${routeCount === 1 ? "" : "s"}`
                            : ""}
                          {updatedLabel ? ` · ${updatedLabel}` : ""}
                        </p>

                        <div className="db-card-actions">
                          <button
                            type="button"
                            className="db-action-btn db-action-btn--load"
                            onClick={() => handleLoadProduct(product)}
                          >
                            <CheckIcon />
                            <span>Load</span>
                          </button>

                          {!isDefault ? (
                            <button
                              type="button"
                              className="db-action-btn"
                              disabled={isMutating}
                              onClick={() =>
                                openRenameModal(
                                  "products",
                                  product.id,
                                  product.name,
                                  product.isLocked,
                                )
                              }
                              title="Rename"
                            >
                              <EditIcon />
                              <span>Rename</span>
                            </button>
                          ) : null}

                          <button
                            type="button"
                            className="db-action-btn"
                            disabled={isMutating}
                            onClick={() =>
                              openDuplicateModal(
                                "products",
                                product.id,
                                product.name,
                              )
                            }
                            title="Duplicate"
                          >
                            <CopyIcon />
                            <span>Duplicate</span>
                          </button>

                          <button
                            type="button"
                            className={`db-action-btn${
                              product.isLocked ? " is-locked" : ""
                            }`}
                            disabled={isMutating}
                            onClick={() =>
                              handleToggleLock(
                                "products",
                                product.id,
                                product.name,
                                product.isLocked,
                              )
                            }
                            title={product.isLocked ? "Unlock" : "Lock"}
                          >
                            {product.isLocked ? <LockIcon /> : <UnlockIcon />}
                            <span>{product.isLocked ? "Locked" : "Lock"}</span>
                          </button>

                          {!isDefault ? (
                            <button
                              type="button"
                              className="db-action-btn db-action-btn--danger"
                              disabled={isMutating}
                              onClick={() =>
                                requestDeleteItem(
                                  "products",
                                  product.id,
                                  product.name,
                                  product.isLocked,
                                )
                              }
                              title="Delete"
                              aria-label={`Delete ${product.name}`}
                            >
                              <TrashIcon />
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : null}

          {/* 2. THEMES TAB */}
          {activeTab === "themes" ? (
            filteredThemes.length === 0 ? (
              <div className="db-empty-state">
                <p>No themes match your current search or filter.</p>
              </div>
            ) : (
              <div className="db-grid db-grid--themes">
                {filteredThemes.map((theme) => {
                  const isActive = state.form.theme === theme.id;
                  const isChecked = selectedIds.has(theme.id);
                  const palette = getThemePalette(theme.colors);
                  const canDelete = dbThemes.length > 1;

                  return (
                    <article
                      key={theme.id}
                      className={`db-card db-card--theme${
                        isChecked ? " is-checked" : ""
                      }${theme.isLocked ? " is-locked" : ""}${
                        isActive ? " is-active-on-map" : ""
                      }`}
                    >
                      <div
                        className="db-theme-swatch-bar"
                        onClick={() => handleLoadTheme(theme)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleLoadTheme(theme);
                          }
                        }}
                        title={`Apply "${theme.name}" onto map`}
                      >
                        {palette.map((color, idx) => (
                          <span
                            key={`${theme.id}-s-${idx}`}
                            className="db-theme-swatch-slice"
                            style={{ backgroundColor: color }}
                            title={color}
                          />
                        ))}
                      </div>

                      <div className="db-card-content">
                        <div className="db-card-top">
                          <label className="db-checkbox-wrap">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelect(theme.id)}
                              aria-label={`Select ${theme.name}`}
                            />
                          </label>

                          <button
                            type="button"
                            className="db-card-title-btn"
                            onClick={() => handleLoadTheme(theme)}
                            title={`Apply "${theme.name}" onto map`}
                          >
                            <span className="db-card-title">{theme.name}</span>
                            {theme.isLocked ? (
                              <LockIcon
                                className="db-lock-icon"
                                aria-label="Locked"
                              />
                            ) : null}
                          </button>
                        </div>

                        <p className="db-card-description">
                          {isActive ? "Active on map · " : ""}
                          {theme.description || theme.id}
                        </p>

                        <div className="db-card-actions">
                          <button
                            type="button"
                            className="db-action-btn db-action-btn--load"
                            onClick={() => handleLoadTheme(theme)}
                          >
                            <CheckIcon />
                            <span>Apply</span>
                          </button>

                          <button
                            type="button"
                            className="db-action-btn"
                            disabled={isMutating}
                            onClick={() =>
                              openRenameModal(
                                "themes",
                                theme.id,
                                theme.name,
                                theme.isLocked,
                                theme.description,
                              )
                            }
                            title="Rename"
                          >
                            <EditIcon />
                            <span>Rename</span>
                          </button>

                          <button
                            type="button"
                            className="db-action-btn"
                            disabled={isMutating}
                            onClick={() =>
                              openDuplicateModal(
                                "themes",
                                theme.id,
                                theme.name,
                                theme.description,
                              )
                            }
                            title="Duplicate"
                          >
                            <CopyIcon />
                            <span>Duplicate</span>
                          </button>

                          <button
                            type="button"
                            className={`db-action-btn${
                              theme.isLocked ? " is-locked" : ""
                            }`}
                            disabled={isMutating}
                            onClick={() =>
                              handleToggleLock(
                                "themes",
                                theme.id,
                                theme.name,
                                theme.isLocked,
                              )
                            }
                            title={theme.isLocked ? "Unlock" : "Lock"}
                          >
                            {theme.isLocked ? <LockIcon /> : <UnlockIcon />}
                            <span>{theme.isLocked ? "Locked" : "Lock"}</span>
                          </button>

                          {canDelete ? (
                            <button
                              type="button"
                              className="db-action-btn db-action-btn--danger"
                              disabled={isMutating}
                              onClick={() =>
                                requestDeleteItem(
                                  "themes",
                                  theme.id,
                                  theme.name,
                                  theme.isLocked,
                                )
                              }
                              title="Delete"
                              aria-label={`Delete ${theme.name}`}
                            >
                              <TrashIcon />
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : null}

          {/* 3. LAYOUTS TAB */}
          {activeTab === "layouts" ? (
            filteredLayouts.length === 0 ? (
              <div className="db-empty-state">
                <p>No layouts match your current search or filter.</p>
              </div>
            ) : (
              <div className="db-grid db-grid--layouts">
                {filteredLayouts.map((layout) => {
                  const isActive = state.form.layout === layout.id;
                  const isChecked = selectedIds.has(layout.id);
                  const ratio =
                    layout.posterHeightCm > 0
                      ? layout.posterWidthCm / layout.posterHeightCm
                      : 0.75;
                  const previewW = ratio >= 1 ? 44 : Math.max(20, Math.round(44 * ratio));
                  const previewH = ratio >= 1 ? Math.max(20, Math.round(44 / ratio)) : 44;
                  const canDelete = dbLayouts.length > 1;

                  return (
                    <article
                      key={layout.id}
                      className={`db-card db-card--layout${
                        isChecked ? " is-checked" : ""
                      }${layout.isLocked ? " is-locked" : ""}${
                        isActive ? " is-active-on-map" : ""
                      }`}
                    >
                      <div className="db-card-content">
                        <div className="db-layout-header-row">
                          <label className="db-checkbox-wrap">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelect(layout.id)}
                              aria-label={`Select ${layout.name}`}
                            />
                          </label>

                          <button
                            type="button"
                            className="db-layout-wireframe-btn"
                            onClick={() => handleLoadLayout(layout)}
                            title={`Apply "${layout.name}"`}
                          >
                            <span
                              className="db-layout-wireframe"
                              style={{
                                width: `${previewW}px`,
                                height: `${previewH}px`,
                              }}
                              aria-hidden="true"
                            />
                          </button>

                          <div className="db-layout-info">
                            <button
                              type="button"
                              className="db-card-title-btn"
                              onClick={() => handleLoadLayout(layout)}
                            >
                              <span className="db-card-title">{layout.name}</span>
                              {layout.isLocked ? (
                                <LockIcon
                                  className="db-lock-icon"
                                  aria-label="Locked"
                                />
                              ) : null}
                            </button>
                            <p className="db-card-meta">
                              {isActive ? "Active · " : ""}
                              {layout.categoryName} &middot; {layout.width}
                              &times;{layout.height} {layout.unit} &middot;{" "}
                              {layout.posterWidthCm}&times;{layout.posterHeightCm}{" "}
                              cm
                            </p>
                            {layout.description ? (
                              <p className="db-card-description">
                                {layout.description}
                              </p>
                            ) : null}
                          </div>
                        </div>

                        <div className="db-card-actions">
                          <button
                            type="button"
                            className="db-action-btn db-action-btn--load"
                            onClick={() => handleLoadLayout(layout)}
                          >
                            <CheckIcon />
                            <span>Apply</span>
                          </button>

                          <button
                            type="button"
                            className="db-action-btn"
                            disabled={isMutating}
                            onClick={() =>
                              openRenameModal(
                                "layouts",
                                layout.id,
                                layout.name,
                                layout.isLocked,
                                layout.description,
                              )
                            }
                          >
                            <EditIcon />
                            <span>Rename</span>
                          </button>

                          <button
                            type="button"
                            className="db-action-btn"
                            disabled={isMutating}
                            onClick={() =>
                              openDuplicateModal(
                                "layouts",
                                layout.id,
                                layout.name,
                                layout.description,
                              )
                            }
                          >
                            <CopyIcon />
                            <span>Duplicate</span>
                          </button>

                          <button
                            type="button"
                            className={`db-action-btn${
                              layout.isLocked ? " is-locked" : ""
                            }`}
                            disabled={isMutating}
                            onClick={() =>
                              handleToggleLock(
                                "layouts",
                                layout.id,
                                layout.name,
                                layout.isLocked,
                              )
                            }
                          >
                            {layout.isLocked ? <LockIcon /> : <UnlockIcon />}
                            <span>{layout.isLocked ? "Locked" : "Lock"}</span>
                          </button>

                          {canDelete ? (
                            <button
                              type="button"
                              className="db-action-btn db-action-btn--danger"
                              disabled={isMutating}
                              onClick={() =>
                                requestDeleteItem(
                                  "layouts",
                                  layout.id,
                                  layout.name,
                                  layout.isLocked,
                                )
                              }
                              aria-label={`Delete ${layout.name}`}
                            >
                              <TrashIcon />
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : null}

          {/* 4. GPX ROUTES TAB */}
          {activeTab === "gpxRoutes" ? (
            filteredGpxRoutes.length === 0 ? (
              <div className="db-empty-state">
                <p>
                  {dbGpxRoutes.length === 0
                    ? "No GPX routes stored yet. Use Upload GPX above to add a route."
                    : "No GPX routes match your current search or filter."}
                </p>
              </div>
            ) : (
              <div className="db-list">
                {filteredGpxRoutes.map((gpx) => {
                  const isChecked = selectedIds.has(gpx.id);
                  const referencingProducts =
                    gpxProductRefsById.get(gpx.id) ?? [];
                  const isUnused = referencingProducts.length === 0;
                  const usageTooltip = isUnused
                    ? `Not referenced in any product — click to load "${gpx.name}" onto map`
                    : `Used in ${referencingProducts.length} product${
                        referencingProducts.length === 1 ? "" : "s"
                      }: ${referencingProducts.join(", ")}\nClick to load "${gpx.name}" onto map`;
                  return (
                    <article
                      key={gpx.id}
                      className={`db-row${isChecked ? " is-checked" : ""}${
                        gpx.isLocked ? " is-locked" : ""
                      }`}
                    >
                      <div className="db-row-main">
                        <label className="db-checkbox-wrap">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelect(gpx.id)}
                            aria-label={`Select ${gpx.name}`}
                          />
                        </label>

                        <button
                          type="button"
                          className="db-row-info-btn"
                          onClick={() => void handleLoadGpxRoute(gpx)}
                          title={usageTooltip}
                        >
                          <span className="db-row-title-line">
                            <span
                              className={`db-card-title${
                                isUnused ? " is-unused" : ""
                              }`}
                            >
                              {gpx.name}
                            </span>
                            {gpx.isLocked ? (
                              <LockIcon
                                className="db-lock-icon"
                                aria-label="Locked"
                              />
                            ) : null}
                          </span>
                          <span className="db-card-meta">
                            {gpx.filename} &middot;{" "}
                            {formatDistance(gpx.distanceMeters)} &middot;{" "}
                            {gpx.pointCount.toLocaleString()} pts
                          </span>
                        </button>
                      </div>

                      <div className="db-row-actions">
                        <button
                          type="button"
                          className="db-action-btn db-action-btn--load"
                          disabled={isMutating}
                          onClick={() => void handleLoadGpxRoute(gpx)}
                        >
                          <CheckIcon />
                          <span>Load</span>
                        </button>

                        <button
                          type="button"
                          className="db-action-btn"
                          onClick={() => void handleDownloadGpx(gpx)}
                          title="Download GPX file"
                        >
                          <DownloadIcon />
                          <span>GPX</span>
                        </button>

                        <button
                          type="button"
                          className="db-action-btn"
                          disabled={isMutating}
                          onClick={() =>
                            openRenameModal(
                              "gpxRoutes",
                              gpx.id,
                              gpx.name,
                              gpx.isLocked,
                            )
                          }
                        >
                          <EditIcon />
                          <span>Rename</span>
                        </button>

                        <button
                          type="button"
                          className="db-action-btn"
                          disabled={isMutating}
                          onClick={() =>
                            openDuplicateModal("gpxRoutes", gpx.id, gpx.name)
                          }
                        >
                          <CopyIcon />
                          <span>Duplicate</span>
                        </button>

                        <button
                          type="button"
                          className={`db-action-btn${
                            gpx.isLocked ? " is-locked" : ""
                          }`}
                          disabled={isMutating}
                          onClick={() =>
                            handleToggleLock(
                              "gpxRoutes",
                              gpx.id,
                              gpx.name,
                              gpx.isLocked,
                            )
                          }
                        >
                          {gpx.isLocked ? <LockIcon /> : <UnlockIcon />}
                          <span>{gpx.isLocked ? "Locked" : "Lock"}</span>
                        </button>

                        <button
                          type="button"
                          className="db-action-btn db-action-btn--danger"
                          disabled={isMutating}
                          onClick={() =>
                            requestDeleteItem(
                              "gpxRoutes",
                              gpx.id,
                              gpx.name,
                              gpx.isLocked,
                            )
                          }
                          aria-label={`Delete ${gpx.name}`}
                        >
                          <TrashIcon />
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : null}

          {/* 5. UPLOADED MARKERS TAB */}
          {activeTab === "markers" ? (
            filteredMarkers.length === 0 ? (
              <div className="db-empty-state">
                <p>
                  {dbMarkers.length === 0
                    ? "No uploaded marker icons stored yet. Click Upload Marker above to add an SVG or image."
                    : "No marker icons match your current search or filter."}
                </p>
              </div>
            ) : (
              <div className="db-grid db-grid--markers">
                {filteredMarkers.map((marker) => {
                  const isChecked = selectedIds.has(marker.id);
                  return (
                    <article
                      key={marker.id}
                      className={`db-card db-card--marker${
                        isChecked ? " is-checked" : ""
                      }${marker.isLocked ? " is-locked" : ""}`}
                    >
                      <div className="db-card-content">
                        <div className="db-marker-top">
                          <label className="db-checkbox-wrap">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelect(marker.id)}
                              aria-label={`Select ${marker.label}`}
                            />
                          </label>

                          <button
                            type="button"
                            className="db-marker-thumb-btn"
                            onClick={() => handleLoadMarker(marker)}
                            title={`Place "${marker.label}" on map`}
                          >
                            <img
                              src={marker.svgDataUrl}
                              alt={marker.label}
                              className="db-marker-thumb"
                            />
                          </button>

                          <div className="db-marker-info">
                            <button
                              type="button"
                              className="db-card-title-btn"
                              onClick={() => handleLoadMarker(marker)}
                            >
                              <span className="db-card-title">
                                {marker.label}
                              </span>
                              {marker.isLocked ? (
                                <LockIcon
                                  className="db-lock-icon"
                                  aria-label="Locked"
                                />
                              ) : null}
                            </button>
                            <p className="db-card-meta">
                              {formatDateShort(marker.updatedAt)}
                            </p>
                          </div>
                        </div>

                        <div className="db-card-actions">
                          <button
                            type="button"
                            className="db-action-btn db-action-btn--load"
                            onClick={() => handleLoadMarker(marker)}
                          >
                            <CheckIcon />
                            <span>Place</span>
                          </button>

                          <button
                            type="button"
                            className="db-action-btn"
                            disabled={isMutating}
                            onClick={() =>
                              openRenameModal(
                                "markers",
                                marker.id,
                                marker.label,
                                marker.isLocked,
                              )
                            }
                          >
                            <EditIcon />
                            <span>Rename</span>
                          </button>

                          <button
                            type="button"
                            className="db-action-btn"
                            disabled={isMutating}
                            onClick={() =>
                              openDuplicateModal(
                                "markers",
                                marker.id,
                                marker.label,
                              )
                            }
                          >
                            <CopyIcon />
                            <span>Duplicate</span>
                          </button>

                          <button
                            type="button"
                            className={`db-action-btn${
                              marker.isLocked ? " is-locked" : ""
                            }`}
                            disabled={isMutating}
                            onClick={() =>
                              handleToggleLock(
                                "markers",
                                marker.id,
                                marker.label,
                                marker.isLocked,
                              )
                            }
                          >
                            {marker.isLocked ? <LockIcon /> : <UnlockIcon />}
                            <span>{marker.isLocked ? "Locked" : "Lock"}</span>
                          </button>

                          <button
                            type="button"
                            className="db-action-btn db-action-btn--danger"
                            disabled={isMutating}
                            onClick={() =>
                              requestDeleteItem(
                                "markers",
                                marker.id,
                                marker.label,
                                marker.isLocked,
                              )
                            }
                            aria-label={`Delete ${marker.label}`}
                          >
                            <TrashIcon />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : null}

          {/* 6. DATA SOURCES TAB */}
          {activeTab === "dataSources" ? (
            filteredDataSources.length === 0 ? (
              <div className="db-empty-state">
                <p>
                  {dbDataSources.length === 0
                    ? "No elevation or bathymetry data sources configured yet. Click Add Data Source above."
                    : "No data sources match your current search or filter."}
                </p>
              </div>
            ) : (
              <div className="db-grid db-grid--sources">
                {filteredDataSources.map((src) => {
                  const isChecked = selectedIds.has(src.id);
                  const isLiveProvider = src.providerType !== "reference";
                  return (
                    <article
                      key={src.id}
                      className={`db-card db-card--source${
                        isChecked ? " is-checked" : ""
                      }${src.isLocked ? " is-locked" : ""}${
                        src.enabled ? " is-active-on-map" : " is-disabled"
                      }`}
                    >
                      <div className="db-card-content">
                        <div className="db-source-header">
                          <div className="db-card-top">
                            <label className="db-checkbox-wrap">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleSelect(src.id)}
                                aria-label={`Select ${src.name}`}
                              />
                            </label>

                            <button
                              type="button"
                              className="db-card-title-btn"
                              onClick={() => openEditDataSourceModal(src)}
                              title={`Edit "${src.name}"`}
                            >
                              <span className="db-card-title">{src.name}</span>
                              {src.isLocked ? (
                                <LockIcon
                                  className="db-lock-icon"
                                  aria-label="Locked"
                                />
                              ) : null}
                            </button>
                          </div>

                          <button
                            type="button"
                            className={`db-source-status-btn${
                              src.enabled ? " is-enabled" : ""
                            }`}
                            disabled={isMutating}
                            onClick={() => handleToggleDataSourceEnabled(src)}
                            title={
                              src.enabled
                                ? "Click to disable this source"
                                : "Click to enable this source"
                            }
                          >
                            <span className="db-source-status-dot" />
                            <span>
                              {src.enabled
                                ? isLiveProvider
                                  ? "Active"
                                  : "Saved"
                                : "Off"}
                            </span>
                          </button>
                        </div>

                        <div className="db-source-badges">
                          <span
                            className={`db-source-badge db-source-badge--${src.category}`}
                          >
                            {src.category === "bathymetry"
                              ? "Bathymetry"
                              : "Elevation"}
                          </span>
                          <span className="db-source-badge">
                            {PROVIDER_TYPE_LABELS[src.providerType]}
                          </span>
                          <span className="db-source-badge">
                            Priority {src.priority}
                          </span>
                          {src.isBuiltin ? (
                            <span className="db-source-badge">Built-in</span>
                          ) : null}
                        </div>

                        <p className="db-card-meta">
                          {src.regionLabel || "Global"} &middot;{" "}
                          {formatBboxSummary(src)}
                          {src.providerType === "arcgis_polygons" &&
                          (src.minField || src.maxField)
                            ? ` · ${src.minField}/${src.maxField} (${src.depthUnit})`
                            : src.category === "bathymetry"
                              ? ` · ${src.depthUnit}`
                              : ""}
                        </p>

                        <p className="db-source-url" title={src.endpointUrl}>
                          {src.endpointUrl}
                        </p>

                        {src.notes ? (
                          <p className="db-card-description">{src.notes}</p>
                        ) : null}

                        <div className="db-card-actions">
                          <button
                            type="button"
                            className="db-action-btn db-action-btn--load"
                            disabled={isMutating}
                            onClick={() => openEditDataSourceModal(src)}
                          >
                            <EditIcon />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            className="db-action-btn"
                            disabled={isMutating}
                            onClick={() =>
                              openDuplicateModal("dataSources", src.id, src.name)
                            }
                          >
                            <CopyIcon />
                            <span>Duplicate</span>
                          </button>

                          <button
                            type="button"
                            className={`db-action-btn${
                              src.isLocked ? " is-locked" : ""
                            }`}
                            disabled={isMutating}
                            onClick={() =>
                              handleToggleLock(
                                "dataSources",
                                src.id,
                                src.name,
                                src.isLocked,
                              )
                            }
                          >
                            {src.isLocked ? <LockIcon /> : <UnlockIcon />}
                            <span>{src.isLocked ? "Locked" : "Lock"}</span>
                          </button>

                          <button
                            type="button"
                            className="db-action-btn db-action-btn--danger"
                            disabled={isMutating}
                            onClick={() =>
                              requestDeleteItem(
                                "dataSources",
                                src.id,
                                src.name,
                                src.isLocked,
                              )
                            }
                            aria-label={`Delete ${src.name}`}
                          >
                            <TrashIcon />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : null}
        </main>
      </div>

      {/* ── Modals ── */}
      {textPrompt ? (
        <TextPromptModal
          state={textPrompt}
          onSubmit={handleTextPromptSubmit}
          onCancel={() => setTextPrompt(null)}
        />
      ) : null}

      {dataSourceModal ? (
        <DataSourceFormModal
          state={dataSourceModal}
          onSubmit={handleDataSourceModalSubmit}
          onCancel={() => setDataSourceModal(null)}
        />
      ) : null}

      {pendingConfirm ? (
        <ConfirmModal
          title={pendingConfirm.title}
          message={pendingConfirm.message}
          confirmLabel={pendingConfirm.confirmLabel}
          cancelLabel="Cancel"
          destructive={pendingConfirm.destructive}
          onConfirm={() => {
            const action = pendingConfirm.onConfirm;
            setPendingConfirm(null);
            void action();
          }}
          onCancel={() => setPendingConfirm(null)}
        />
      ) : null}

      {authPromptMessage ? (
        <ConfirmModal
          title="Sign in required"
          message={authPromptMessage}
          confirmLabel="Sign in with Google"
          cancelLabel="Cancel"
          onConfirm={() => {
            setAuthPromptMessage(null);
            void signInWithGoogle();
          }}
          onCancel={() => setAuthPromptMessage(null)}
        />
      ) : null}
    </div>
  );
}
