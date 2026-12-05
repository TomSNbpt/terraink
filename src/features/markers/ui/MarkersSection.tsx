import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type maplibregl from "maplibre-gl";
import { usePosterContext } from "@/features/poster/ui/PosterContext";
import { useCatalog } from "@/features/db/ui/CatalogContext";
import { useAuth } from "@/features/auth/ui/AuthContext";
import ConfirmModal from "@/shared/ui/ConfirmModal";
import type {
  MarkerDefaults,
  MarkerItem,
} from "@/features/markers/domain/types";
import MarkerPicker from "./MarkerPicker";
import {
  createMarkerItem,
  createUploadedMarkerIcon,
  getUploadLabel,
} from "@/features/markers/infrastructure/helpers";
import { findMarkerIcon } from "@/features/markers/infrastructure/iconRegistry";
import {
  DEFAULT_MARKER_SIZE,
  MAX_MARKER_SIZE,
  MIN_MARKER_SIZE,
} from "@/features/markers/domain/constants";
import MarkerVisual from "./MarkerVisual";
import {
  CheckIcon,
  CloseIcon,
  EditIcon,
  GearIcon,
  InfoIcon,
  RotateLeftIcon,
  TrashIcon,
} from "@/shared/ui/Icons";
import ColorPicker from "@/features/theme/ui/ColorPicker";
import { buildDynamicColorChoices } from "@/features/theme/domain/colorSuggestions";
import {
  DISPLAY_PALETTE_KEYS,
  type ThemeColorKey,
} from "@/features/theme/domain/types";
import { getThemeColorByPath } from "@/features/theme/domain/colorPaths";
import { normalizeHexColor } from "@/shared/utils/color";

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read marker upload."));
    reader.readAsDataURL(file);
  });
}

function isSvgFile(file: File) {
  return (
    file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")
  );
}

function formatCoordinate(value: number) {
  return Number(value).toFixed(6);
}

function getVisibleMapCenter(
  map: maplibregl.Map | null,
  fallbackLat: number,
  fallbackLon: number,
): { lat: number; lon: number } {
  if (!map) {
    return { lat: fallbackLat, lon: fallbackLon };
  }

  try {
    const mapContainer = map.getContainer();
    const viewport = mapContainer.closest(".poster-viewport");
    const mapRect = mapContainer.getBoundingClientRect();
    const mapLayoutWidth = mapContainer.clientWidth;
    const mapLayoutHeight = mapContainer.clientHeight;

    if (
      viewport &&
      mapRect.width > 0 &&
      mapRect.height > 0 &&
      mapLayoutWidth > 0 &&
      mapLayoutHeight > 0
    ) {
      const vpRect = viewport.getBoundingClientRect();
      const visLeft = Math.max(vpRect.left, mapRect.left);
      const visRight = Math.min(vpRect.right, mapRect.right);
      const visTop = Math.max(vpRect.top, mapRect.top);
      const visBottom = Math.min(vpRect.bottom, mapRect.bottom);

      if (visRight > visLeft && visBottom > visTop) {
        const targetClientX = (visLeft + visRight) / 2;
        const targetClientY = (visTop + visBottom) / 2;
        const mapPointX =
          ((targetClientX - mapRect.left) / mapRect.width) * mapLayoutWidth;
        const mapPointY =
          ((targetClientY - mapRect.top) / mapRect.height) * mapLayoutHeight;
        const unprojected = map.unproject([mapPointX, mapPointY]);
        if (
          Number.isFinite(unprojected.lat) &&
          Number.isFinite(unprojected.lng)
        ) {
          return { lat: unprojected.lat, lon: unprojected.lng };
        }
      }
    }
  } catch {
    // Fall back to map.getCenter() below if DOM or projection fails.
  }

  const center = map.getCenter();
  return {
    lat: center?.lat ?? fallbackLat,
    lon: center?.lng ?? fallbackLon,
  };
}

function DeleteAllMarkersModal({
  markerCount,
  onCancel,
  onConfirm,
}: {
  markerCount: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return createPortal(
    <div
      className="picker-modal-backdrop"
      role="presentation"
      onClick={onCancel}
    >
      <div
        className="picker-modal marker-delete-confirm-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="marker-delete-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="marker-delete-modal__body">
          <p
            className="marker-delete-modal__headline"
            id="marker-delete-modal-title"
          >
            Delete all markers?
          </p>
          <p className="marker-delete-modal__text">
            This will remove {markerCount} marker{markerCount === 1 ? "" : "s"}{" "}
            from the map.
          </p>
          <div className="marker-delete-modal__actions">
            <button
              type="button"
              className="marker-delete-modal__cancel"
              onClick={onCancel}
            >
              Keep markers
            </button>
            <button
              type="button"
              className="marker-delete-modal__confirm"
              onClick={onConfirm}
            >
              <TrashIcon />
              Delete all markers
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function MarkersSection() {
  const { state, dispatch, mapRef, effectiveTheme } = usePosterContext();
  const {
    isItemLocked,
    saveMarkerToDb,
    deleteMarkerFromDb,
    bulkMarkersInDb,
  } = useCatalog();
  const { user, signInWithGoogle } = useAuth();
  const {
    form,
    markers,
    customMarkerIcons,
    markerDefaults,
    isMarkerEditorActive,
    activeMarkerId,
  } = state;
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDefaultColorPickerOpen, setIsDefaultColorPickerOpen] =
    useState(false);
  const [openMarkerColorPickerId, setOpenMarkerColorPickerId] = useState<
    string | null
  >(null);
  const [expandedMarkerId, setExpandedMarkerId] = useState<string | null>(null);
  const [isDeleteAllModalOpen, setIsDeleteAllModalOpen] = useState(false);
  const [pendingDeleteIconId, setPendingDeleteIconId] = useState<string | null>(
    null,
  );
  const [pendingClearIcons, setPendingClearIcons] = useState(false);
  const [authPromptMessage, setAuthPromptMessage] = useState<string | null>(
    null,
  );
  const [markerDbError, setMarkerDbError] = useState<string | null>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const lastAddedMarkerRef = useRef<{
    iconId: string;
    markerId: string;
    addedAt: number;
  } | null>(null);
  const markerThemeColor = effectiveTheme.ui.text;
  const hasMarkers = markers.length > 0;
  const isColorPickerFocused =
    isMarkerEditorActive &&
    expandedMarkerId !== null &&
    openMarkerColorPickerId === expandedMarkerId;

  const toggleMarkerEditor = useCallback((markerId: string) => {
    setExpandedMarkerId((current) => {
      const next = current === markerId ? null : markerId;
      dispatch({ type: "SET_ACTIVE_MARKER", markerId: next });
      return next;
    });
    setOpenMarkerColorPickerId((current) =>
      current === markerId ? null : current,
    );
  }, [dispatch]);

  const openMarkerEditor = useCallback(
    (markerId: string) => {
      setExpandedMarkerId(markerId);
      setOpenMarkerColorPickerId(null);
      dispatch({ type: "SET_ACTIVE_MARKER", markerId });
    },
    [dispatch],
  );

  const removeMarker = useCallback(
    (markerId: string) => {
      dispatch({ type: "REMOVE_MARKER", markerId });
      if (activeMarkerId === markerId) {
        dispatch({ type: "SET_ACTIVE_MARKER", markerId: null });
        setExpandedMarkerId(null);
        setOpenMarkerColorPickerId(null);
      }
    },
    [activeMarkerId, dispatch],
  );

  const updateMarker = useCallback(
    (markerId: string, changes: Partial<MarkerItem>) => {
      dispatch({ type: "UPDATE_MARKER", markerId, changes });
    },
    [dispatch],
  );

  const applyMarkerDefaults = useCallback(
    (defaults: Partial<MarkerDefaults>) => {
      dispatch({
        type: "SET_MARKER_DEFAULTS",
        defaults,
        applyToMarkers: true,
      });
    },
    [dispatch],
  );

  const addMarker = useCallback(
    (iconId: string) => {
      const fallbackLat = Number(form.latitude) || 0;
      const fallbackLon = Number(form.longitude) || 0;
      const { lat, lon } = getVisibleMapCenter(
        mapRef.current,
        fallbackLat,
        fallbackLon,
      );
      const marker = createMarkerItem({
        lat,
        lon,
        iconId,
        defaults: markerDefaults,
      });

      dispatch({
        type: "ADD_MARKER",
        marker,
      });

      lastAddedMarkerRef.current = {
        iconId,
        markerId: marker.id,
        addedAt: Date.now(),
      };

      return marker.id;
    },
    [dispatch, form.latitude, form.longitude, mapRef, markerDefaults],
  );

  const handleIconDoubleClick = useCallback(
    (iconId: string) => {
      const recent = lastAddedMarkerRef.current;
      const markerId =
        recent &&
        recent.iconId === iconId &&
        Date.now() - recent.addedAt < 650
          ? recent.markerId
          : addMarker(iconId);
      lastAddedMarkerRef.current = null;
      setIsSettingsOpen(false);
      setIsDefaultColorPickerOpen(false);
      setExpandedMarkerId(markerId);
      setOpenMarkerColorPickerId(null);
      dispatch({ type: "SET_ACTIVE_MARKER", markerId });
      dispatch({ type: "SET_MARKER_EDITOR_ACTIVE", active: true });
    },
    [addMarker, dispatch],
  );

  const toggleShowCustomMarkers = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      dispatch({
        type: "SET_FIELD",
        name: "showCustomMarkers",
        value: event.target.checked,
      });
    },
    [dispatch],
  );

  const handleUploadIcon = useCallback(
    async (file: File) => {
      setMarkerDbError(null);
      const dataUrl = await readFileAsDataUrl(file);
      const icon = createUploadedMarkerIcon({
        label: getUploadLabel(file.name),
        dataUrl,
        tintWithMarkerColor: isSvgFile(file),
      });

      if (user) {
        try {
          await saveMarkerToDb({
            id: icon.id,
            label: icon.label,
            svgDataUrl: icon.dataUrl ?? dataUrl,
          });
        } catch (err) {
          setMarkerDbError(
            err instanceof Error
              ? err.message
              : "Could not save marker icon to database.",
          );
        }
      }

      dispatch({ type: "ADD_CUSTOM_MARKER_ICON", icon });
      addMarker(icon.id);
    },
    [addMarker, dispatch, saveMarkerToDb, user],
  );

  const handleRequestRemoveUploadedIcon = useCallback(
    (iconId: string) => {
      setMarkerDbError(null);
      if (!user) {
        setAuthPromptMessage(
          "Sign in with Google to delete uploaded marker icons from the database.",
        );
        return;
      }
      if (isItemLocked("markers", iconId)) {
        setPendingDeleteIconId(iconId);
        return;
      }
      void deleteMarkerFromDb(iconId, false)
        .then(() => {
          dispatch({ type: "REMOVE_CUSTOM_MARKER_ICON", iconId });
        })
        .catch((err) => {
          setMarkerDbError(
            err instanceof Error
              ? err.message
              : "Could not delete marker icon.",
          );
        });
    },
    [deleteMarkerFromDb, dispatch, isItemLocked, user],
  );

  const handleRequestClearUploadedIcons = useCallback(() => {
    setMarkerDbError(null);
    if (customMarkerIcons.length === 0) return;
    if (!user) {
      setAuthPromptMessage(
        "Sign in with Google to delete uploaded marker icons from the database.",
      );
      return;
    }
    setPendingClearIcons(true);
  }, [customMarkerIcons.length, user]);

  const markerRows = useMemo(
    () => {
      const iconCounts = new Map<string, number>();
      return markers.map((marker, index) => {
        const icon = findMarkerIcon(marker.iconId, customMarkerIcons);
        const iconLabel = String(icon?.label ?? "Marker").trim() || "Marker";
        const nextCount = (iconCounts.get(iconLabel) ?? 0) + 1;
        iconCounts.set(iconLabel, nextCount);
        return {
          marker,
          index,
          icon,
          markerLabel: `${iconLabel} ${nextCount}`,
          isExpanded: expandedMarkerId === marker.id,
        };
      });
    },
    [customMarkerIcons, expandedMarkerId, markers],
  );

  const markerColorPalette = useMemo(
    () =>
      DISPLAY_PALETTE_KEYS.map((key) =>
        getThemeColorByPath(effectiveTheme, key as ThemeColorKey),
      ).filter(Boolean),
    [effectiveTheme],
  );

  const defaultColorChoices = useMemo(
    () => buildDynamicColorChoices(markerDefaults.color, markerColorPalette),
    [markerDefaults.color, markerColorPalette],
  );

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const mediaQuery = window.matchMedia(
      "(max-width: 768px), (hover: none) and (pointer: coarse)",
    );
    const syncViewport = () => setIsMobileViewport(mediaQuery.matches);
    syncViewport();
    mediaQuery.addEventListener("change", syncViewport);
    return () => mediaQuery.removeEventListener("change", syncViewport);
  }, []);

  useEffect(() => {
    if (isMarkerEditorActive) {
      return;
    }
    setExpandedMarkerId(null);
    setOpenMarkerColorPickerId(null);
    setIsDefaultColorPickerOpen(false);
  }, [isMarkerEditorActive]);

  useEffect(() => {
    if (!isMarkerEditorActive) {
      return;
    }

    if (!activeMarkerId) {
      return;
    }

    const activeMarkerStillExists = markers.some(
      (marker) => marker.id === activeMarkerId,
    );
    if (!activeMarkerStillExists) {
      setExpandedMarkerId(null);
      setOpenMarkerColorPickerId(null);
      return;
    }

    setExpandedMarkerId(activeMarkerId);
  }, [activeMarkerId, isMarkerEditorActive, markers]);

  const toggleMarkerSettings = useCallback(() => {
    setIsSettingsOpen((current) => {
      const next = !current;
      if (!next) {
        setIsDefaultColorPickerOpen(false);
      }
      return next;
    });
  }, []);

  const toggleDefaultColorPicker = useCallback(() => {
    setIsDefaultColorPickerOpen((current) => !current);
  }, []);

  const handleResetMarkers = useCallback(() => {
    dispatch({
      type: "SET_MARKER_DEFAULTS",
      defaults: { size: DEFAULT_MARKER_SIZE, color: markerThemeColor },
      applyToMarkers: true,
    });
  }, [dispatch, markerThemeColor]);

  const handleDeleteAllMarkers = useCallback(() => {
    if (markers.length > 0) {
      setIsDeleteAllModalOpen(true);
    }
  }, [markers.length]);

  const toggleMarkerEditMode = useCallback(() => {
    const next = !isMarkerEditorActive;
    if (next) {
      setIsSettingsOpen(false);
      setIsDefaultColorPickerOpen(false);
    }
    dispatch({ type: "SET_MARKER_EDITOR_ACTIVE", active: next });
    if (!next) {
      dispatch({ type: "SET_ACTIVE_MARKER", markerId: null });
      setExpandedMarkerId(null);
      setOpenMarkerColorPickerId(null);
    }
  }, [dispatch, isMarkerEditorActive]);

  const visibleMarkerRows =
    isMarkerEditorActive && expandedMarkerId
      ? markerRows.filter(({ marker }) => marker.id === expandedMarkerId)
      : markerRows;
  const activeColorPickerMarker =
    expandedMarkerId && openMarkerColorPickerId === expandedMarkerId
      ? markerRows.find(({ marker }) => marker.id === expandedMarkerId) ?? null
      : null;
  const activeMarkerColorChoices = activeColorPickerMarker
    ? buildDynamicColorChoices(activeColorPickerMarker.marker.color, markerColorPalette)
    : null;
  const markerHelpText = isMobileViewport
    ? "Tap an icon to drop a marker at the center of the current view, or double-tap to immediately enter marker edit mode. In marker edit mode, drag to move markers and use the marker size slider below the location row to resize."
    : "Click an icon to drop a marker at the center of the current view, or double-click an icon (or any marker on the map) to immediately enter marker edit mode. In marker edit mode, drag to move, use the arrow keys for fine nudging, and use the mouse wheel or +/- keys to resize.";

  return (
    <section className="panel-block color-editor-screen marker-settings-screen">
      {isDeleteAllModalOpen ? (
        <DeleteAllMarkersModal
          markerCount={markers.length}
          onCancel={() => setIsDeleteAllModalOpen(false)}
          onConfirm={() => {
            dispatch({ type: "CLEAR_MARKERS" });
            setExpandedMarkerId(null);
            setOpenMarkerColorPickerId(null);
            setIsDeleteAllModalOpen(false);
          }}
        />
      ) : null}

      {pendingDeleteIconId ? (
        <ConfirmModal
          title="Locked Marker Icon — Confirm Deletion"
          message={`"${
            customMarkerIcons.find((i) => i.id === pendingDeleteIconId)?.label ??
            "This marker icon"
          }" is LOCKED to protect against accidental deletion.\n\nConfirm permanently deleting it from the database?`}
          confirmLabel="Delete Locked Marker"
          cancelLabel="Cancel"
          destructive
          onConfirm={() => {
            const targetId = pendingDeleteIconId;
            setPendingDeleteIconId(null);
            void deleteMarkerFromDb(targetId, true)
              .then(() => {
                dispatch({ type: "REMOVE_CUSTOM_MARKER_ICON", iconId: targetId });
              })
              .catch((err) => {
                setMarkerDbError(
                  err instanceof Error
                    ? err.message
                    : "Could not delete marker icon.",
                );
              });
          }}
          onCancel={() => setPendingDeleteIconId(null)}
        />
      ) : null}

      {pendingClearIcons ? (
        <ConfirmModal
          title={
            customMarkerIcons.some((i) => isItemLocked("markers", i.id))
              ? "Locked Markers — Confirm Delete All"
              : "Delete All Uploaded Marker Icons"
          }
          message={
            customMarkerIcons.some((i) => isItemLocked("markers", i.id))
              ? "One or more uploaded marker icons are LOCKED.\n\nConfirm permanently deleting all uploaded marker icons from the database?"
              : "Permanently delete all uploaded marker icons from the database?"
          }
          confirmLabel="Delete All Icons"
          cancelLabel="Cancel"
          destructive
          onConfirm={() => {
            const ids = customMarkerIcons.map((i) => i.id);
            setPendingClearIcons(false);
            void bulkMarkersInDb("delete", ids, true)
              .then(() => {
                dispatch({ type: "CLEAR_CUSTOM_MARKER_ICONS" });
              })
              .catch((err) => {
                setMarkerDbError(
                  err instanceof Error
                    ? err.message
                    : "Could not delete marker icons.",
                );
              });
          }}
          onCancel={() => setPendingClearIcons(false)}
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

      <div className="markers-section-head">
        <p className="section-summary-label">MARKERS</p>
        <div className="markers-section-head-actions">
          {!isMarkerEditorActive ? (
            <button
              type="button"
              className={`marker-row__icon-btn marker-header-action-btn marker-header-settings-btn${isSettingsOpen ? " is-active" : " is-compact"}`}
              onClick={toggleMarkerSettings}
              aria-label={
                isSettingsOpen
                  ? "Done with marker settings"
                  : "Open marker settings"
              }
              title={
                isSettingsOpen
                  ? "Done with marker settings"
                  : "Open marker settings"
              }
            >
              <span className="marker-row__icon-btn-icon" aria-hidden="true">
                {isSettingsOpen ? <CheckIcon /> : <GearIcon />}
              </span>
              {isSettingsOpen ? (
                <span className="marker-row__icon-btn-label">Done</span>
              ) : null}
            </button>
          ) : null}
          {isMarkerEditorActive || !isSettingsOpen ? (
            <button
              type="button"
              className={`marker-row__icon-btn marker-header-action-btn${isMarkerEditorActive ? " is-active" : ""}`}
              onClick={toggleMarkerEditMode}
              aria-label={
                isMarkerEditorActive ? "Done editing markers" : "Edit markers"
              }
              title={
                isMarkerEditorActive ? "Done editing markers" : "Edit markers"
              }
              disabled={!isMarkerEditorActive && !hasMarkers}
            >
              <span className="marker-row__icon-btn-icon" aria-hidden="true">
                {isMarkerEditorActive ? <CheckIcon /> : <EditIcon />}
              </span>
              <span className="marker-row__icon-btn-label">
                {isMarkerEditorActive ? "Done" : "Edit Markers"}
              </span>
            </button>
          ) : null}
          <div className="marker-info-wrap marker-info-wrap--top">
            <button
              type="button"
              className="icon-only-btn marker-info-btn"
              aria-label="Marker picker help"
            >
              <InfoIcon />
            </button>
            <div className="marker-info-popover" role="tooltip">{markerHelpText}</div>
          </div>
        </div>
      </div>

      <div className="markers-section__content">
        {markerDbError ? (
          <p className="routes-section__error" role="alert">
            {markerDbError}
          </p>
        ) : null}

        <label className="toggle-field">
          <span>Show markers</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="showCustomMarkers"
              checked={Boolean(form.showCustomMarkers)}
              onChange={toggleShowCustomMarkers}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        {!isMarkerEditorActive && !isSettingsOpen ? (
          <MarkerPicker
            markerColor={markerDefaults.color}
            customIcons={customMarkerIcons}
            onIconClick={addMarker}
            onIconDoubleClick={handleIconDoubleClick}
            onUploadIcon={handleUploadIcon}
            onRemoveUploadedIcon={handleRequestRemoveUploadedIcon}
            onClearUploadedIcons={handleRequestClearUploadedIcons}
          />
        ) : null}

        {!isMarkerEditorActive && isSettingsOpen ? (
          <div className="marker-settings-card">
            <div className="marker-settings-card__header">
              <h3>Marker Settings</h3>
            </div>
            <p className="marker-settings-card__theme-note">
              Marker settings apply to all markers. Unlock markers to edit each
              marker directly.
            </p>

            <div className="marker-editor-card__stack">
              <label>
                Default Size
                <div className="marker-editor-card__size-row">
                  <input
                    className="marker-editor-card__size-slider"
                    type="range"
                    min={MIN_MARKER_SIZE}
                    max={MAX_MARKER_SIZE}
                    step="1"
                    value={markerDefaults.size}
                    onChange={(event) =>
                      applyMarkerDefaults({
                        size: Number(event.target.value),
                      })
                    }
                  />
                  <input
                    className="form-control-tall marker-editor-card__size-input"
                    type="number"
                    min={MIN_MARKER_SIZE}
                    max={MAX_MARKER_SIZE}
                    step="1"
                    value={markerDefaults.size}
                    onChange={(event) => {
                      const nextValue = Number(event.target.value);
                      if (Number.isFinite(nextValue)) {
                        applyMarkerDefaults({
                          size: Math.max(MIN_MARKER_SIZE, Math.min(MAX_MARKER_SIZE, nextValue)),
                        });
                      }
                    }}
                  />
                </div>
              </label>

              <div className="marker-settings-card__theme-color">
                <span className="marker-settings-card__theme-label">
                  Default Color
                </span>
                <div className="marker-color-control">
                  <button
                    type="button"
                    className="marker-color-display-btn"
                    onClick={toggleDefaultColorPicker}
                  >
                    <span
                      className="marker-editor-card__color-swatch"
                      aria-hidden="true"
                      style={{
                        backgroundColor:
                          normalizeHexColor(markerDefaults.color) || "#000000",
                      }}
                    />
                    <span className="marker-editor-card__color-value">
                      {markerDefaults.color}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {isDefaultColorPickerOpen ? (
              <ColorPicker
                currentColor={markerDefaults.color}
                suggestedColors={defaultColorChoices.suggestedColors}
                moreColors={defaultColorChoices.moreColors}
                onChange={(color) => applyMarkerDefaults({ color })}
                onResetColor={() =>
                  applyMarkerDefaults({ color: markerThemeColor })
                }
              />
            ) : null}
          </div>
        ) : null}

        {isMarkerEditorActive ? (
          <>
            {isColorPickerFocused && activeColorPickerMarker ? (
              <article className="marker-editor-card">
                <div className="marker-settings-card__header">
                  <h3>Edit Marker Color</h3>
                  <button
                    type="button"
                    className="marker-row__icon-btn"
                    onClick={() => setOpenMarkerColorPickerId(null)}
                  >
                    <span className="marker-row__icon-btn-label">Done</span>
                  </button>
                </div>
                <ColorPicker
                  currentColor={activeColorPickerMarker.marker.color}
                  suggestedColors={activeMarkerColorChoices!.suggestedColors}
                  moreColors={activeMarkerColorChoices!.moreColors}
                  onChange={(color) =>
                    updateMarker(activeColorPickerMarker.marker.id, { color })
                  }
                  onResetColor={() =>
                    updateMarker(activeColorPickerMarker.marker.id, {
                      color: markerDefaults.color,
                    })
                  }
                />
              </article>
            ) : (
              <>
                {visibleMarkerRows.length > 0 ? (
                  <>
                    {isMobileViewport && !expandedMarkerId ? (
                      <div className="markers-section__mobile-strip" role="list">
                        {markerRows.map(({ marker, icon, markerLabel }) => {
                          const isSelected = marker.id === activeMarkerId;
                          return (
                            <article
                              key={marker.id}
                              className={`marker-mobile-card${isSelected ? " is-selected" : ""}`}
                              role="listitem"
                            >
                              <button
                                type="button"
                                className="marker-mobile-card__delete"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  removeMarker(marker.id);
                                }}
                                title="Delete marker"
                                aria-label={`Delete ${markerLabel}`}
                              >
                                <CloseIcon />
                              </button>
                              <button
                                type="button"
                                className="marker-mobile-card__select"
                                onClick={() => openMarkerEditor(marker.id)}
                                title={`Edit ${markerLabel}`}
                              >
                                {icon ? (
                                  <MarkerVisual
                                    icon={icon}
                                    size={24}
                                    color={marker.color}
                                  />
                                ) : null}
                                <span className="marker-mobile-card__label">
                                  {markerLabel}
                                </span>
                              </button>
                            </article>
                          );
                        })}
                      </div>
                    ) : !expandedMarkerId ? (
                      <div className="markers-section__marker-grid" role="list">
                        {markerRows.map(({ marker, icon, markerLabel }) => {
                          const isSelected = marker.id === activeMarkerId;
                          return (
                            <article
                              key={marker.id}
                              className={`marker-mobile-card${isSelected ? " is-selected" : ""}`}
                              role="listitem"
                            >
                              <button
                                type="button"
                                className="marker-mobile-card__delete"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  removeMarker(marker.id);
                                }}
                                title="Delete marker"
                                aria-label={`Delete ${markerLabel}`}
                              >
                                <CloseIcon />
                              </button>
                              <button
                                type="button"
                                className="marker-mobile-card__select"
                                onClick={() => openMarkerEditor(marker.id)}
                                title={`Edit ${markerLabel}`}
                              >
                                {icon ? (
                                  <MarkerVisual
                                    icon={icon}
                                    size={24}
                                    color={marker.color}
                                  />
                                ) : null}
                                <span className="marker-mobile-card__label">
                                  {markerLabel}
                                </span>
                              </button>
                            </article>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="markers-section__list">
                        {visibleMarkerRows.map(
                          ({ marker, icon, markerLabel, isExpanded }) => {
                            return (
                              <article key={marker.id} className="marker-editor-card">
                                <div className="marker-row">
                                  <div className="marker-row__summary">
                                    {icon ? (
                                      <MarkerVisual
                                        icon={icon}
                                        size={26}
                                        color={marker.color}
                                      />
                                    ) : null}
                                    <span className="marker-row__title">{markerLabel}</span>
                                  </div>

                                  <div className="marker-row__actions">
                                    <button
                                      type="button"
                                      className="marker-row__icon-btn"
                                      onClick={() => toggleMarkerEditor(marker.id)}
                                      title={
                                        isExpanded
                                          ? "Finish marker editing"
                                          : "Edit marker"
                                      }
                                    >
                                      <span
                                        className="marker-row__icon-btn-icon"
                                        aria-hidden="true"
                                      >
                                        {isExpanded ? <CheckIcon /> : <EditIcon />}
                                      </span>
                                      <span className="marker-row__icon-btn-label">
                                        {isExpanded ? "Done" : "Edit"}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      className="marker-row__icon-btn marker-row__icon-btn--danger"
                                      onClick={() => removeMarker(marker.id)}
                                      title="Delete marker"
                                    >
                                      <TrashIcon />
                                    </button>
                                  </div>
                                </div>

                                {isExpanded ? (
                                  <div className="marker-editor-card__details">
                                    <div className="field-grid keep-two-mobile">
                                      <label>
                                        Latitude
                                        <input
                                          className="form-control-tall"
                                          type="number"
                                          step="0.000001"
                                          min={-90}
                                          max={90}
                                          value={formatCoordinate(marker.lat)}
                                          onChange={(event) => {
                                            const nextValue = Number(event.target.value);
                                            if (Number.isFinite(nextValue)) {
                                              updateMarker(marker.id, {
                                                lat: Math.max(-90, Math.min(90, nextValue)),
                                              });
                                            }
                                          }}
                                        />
                                      </label>
                                      <label>
                                        Longitude
                                        <input
                                          className="form-control-tall"
                                          type="number"
                                          step="0.000001"
                                          min={-180}
                                          max={180}
                                          value={formatCoordinate(marker.lon)}
                                          onChange={(event) => {
                                            const nextValue = Number(event.target.value);
                                            if (Number.isFinite(nextValue)) {
                                              updateMarker(marker.id, {
                                                lon: Math.max(-180, Math.min(180, nextValue)),
                                              });
                                            }
                                          }}
                                        />
                                      </label>
                                    </div>

                                    <div className="marker-editor-card__stack">
                                      <label>
                                        Size
                                        <div className="marker-editor-card__size-row">
                                          <input
                                            className="marker-editor-card__size-slider"
                                            type="range"
                                            min={MIN_MARKER_SIZE}
                                            max={MAX_MARKER_SIZE}
                                            step="1"
                                            value={marker.size}
                                            onChange={(event) =>
                                              updateMarker(marker.id, {
                                                size: Number(event.target.value),
                                              })
                                            }
                                          />
                                          <input
                                            className="form-control-tall marker-editor-card__size-input"
                                            type="number"
                                            min={MIN_MARKER_SIZE}
                                            max={MAX_MARKER_SIZE}
                                            step="1"
                                            value={marker.size}
                                            onChange={(event) => {
                                              const nextValue = Number(event.target.value);
                                              if (Number.isFinite(nextValue)) {
                                                updateMarker(marker.id, {
                                                  size: Math.max(MIN_MARKER_SIZE, Math.min(MAX_MARKER_SIZE, nextValue)),
                                                });
                                              }
                                            }}
                                          />
                                        </div>
                                      </label>
                                      <div>
                                        <span className="marker-settings-card__theme-label">
                                          Color
                                        </span>
                                        <div className="marker-color-control">
                                          <button
                                            type="button"
                                            className="marker-color-display-btn"
                                            onClick={() =>
                                              setOpenMarkerColorPickerId((current) =>
                                                current === marker.id ? null : marker.id,
                                              )
                                            }
                                          >
                                            <span
                                              className="marker-editor-card__color-swatch"
                                              aria-hidden="true"
                                              style={{
                                                backgroundColor:
                                                  normalizeHexColor(marker.color) || "#000000",
                                              }}
                                            />
                                            <span className="marker-editor-card__color-value">
                                              {marker.color}
                                            </span>
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                ) : null}
                              </article>
                            );
                          },
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="marker-settings-card__theme-note">
                    Add at least one marker, then unlock markers to edit.
                  </p>
                )}
                {!expandedMarkerId && hasMarkers ? (
                  <p className="marker-settings-toggle-hint marker-settings-toggle-hint--editor">
                    {isMobileViewport
                      ? "Swipe the marker row to choose one, then tap it to edit. Drag it on the map to move it, and use the marker-size slider below the location row to resize."
                      : "Click a marker card to edit it. Drag the selected marker on the map to move it, use the arrow keys for fine nudging, then adjust size and color in the editor."}
                  </p>
                ) : null}

                {!expandedMarkerId && hasMarkers ? (
                  <div className="markers-section__actions">
                    <button
                      type="button"
                      className="marker-row__icon-btn"
                      onClick={handleResetMarkers}
                      title="Reset all markers"
                    >
                      <RotateLeftIcon />
                      <span className="marker-row__icon-btn-label">Reset Markers</span>
                    </button>
                    <button
                      type="button"
                      className="marker-row__icon-btn marker-row__icon-btn--danger"
                      onClick={handleDeleteAllMarkers}
                      title="Delete all markers"
                    >
                      <TrashIcon />
                      <span className="marker-row__icon-btn-label">
                        Delete All Markers
                      </span>
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </>
        ) : null}
      </div>
    </section>
  );
}
