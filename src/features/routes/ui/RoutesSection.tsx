import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { createPortal } from "react-dom";
import { usePosterContext } from "@/features/poster/ui/PosterContext";
import { useCatalog } from "@/features/db/ui/CatalogContext";
import { useAuth } from "@/features/auth/ui/AuthContext";
import { useGpxUpload } from "@/features/routes/application/useGpxUpload";
import type { Route, RouteBounds } from "@/features/routes/domain/types";
import {
  getGpxUploadLabel,
  METERS_PER_MILE,
  readFileAsText,
  resolveRouteDisplayName,
  resolveRouteOutline,
  resolveRouteOutline2,
  routeLengthMeters,
  type RouteDistanceUnit,
} from "@/features/routes/infrastructure/helpers";
import { listBundledGpxEntries } from "@/features/routes/infrastructure/gpxLibrary";
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  LockIcon,
} from "@/shared/ui/Icons";

type RouteStyleSnapshot = Pick<
  Route,
  | "color"
  | "strokeWidth"
  | "outlineEnabled"
  | "outlineColor"
  | "outlineWidth"
  | "outline2Enabled"
  | "outline2Color"
  | "outline2Width"
  | "opacity"
  | "lineStyle"
  | "showEndpoints"
  | "showMileMarkers"
  | "mileMarkerInterval"
  | "mileMarkerSize"
  | "showMileMarkerNumbers"
  | "separateOverlaps"
  | "overlapSpacing"
  | "startMarker"
  | "finishMarker"
>;

interface CopiedRouteStyle {
  sourceRouteId: string;
  sourceLabel: string;
  style: RouteStyleSnapshot;
}

function extractRouteStyle(route: Route): RouteStyleSnapshot {
  return {
    color: route.color,
    strokeWidth: route.strokeWidth,
    outlineEnabled: route.outlineEnabled,
    outlineColor: route.outlineColor,
    outlineWidth: route.outlineWidth,
    outline2Enabled: route.outline2Enabled,
    outline2Color: route.outline2Color,
    outline2Width: route.outline2Width,
    opacity: route.opacity,
    lineStyle: route.lineStyle,
    showEndpoints: route.showEndpoints,
    showMileMarkers: route.showMileMarkers,
    mileMarkerInterval: route.mileMarkerInterval,
    mileMarkerSize: route.mileMarkerSize,
    showMileMarkerNumbers: route.showMileMarkerNumbers,
    separateOverlaps: route.separateOverlaps,
    overlapSpacing: route.overlapSpacing,
    startMarker: { ...route.startMarker },
    finishMarker: { ...route.finishMarker },
  };
}

function formatRouteDistance(
  meters: number,
  unit: RouteDistanceUnit,
): string {
  if (!Number.isFinite(meters) || meters <= 0) return "—";
  if (unit === "ft") {
    const miles = meters / METERS_PER_MILE;
    return miles < 10 ? `${miles.toFixed(2)} mi` : `${miles.toFixed(1)} mi`;
  }
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  return km < 10 ? `${km.toFixed(2)} km` : `${km.toFixed(1)} km`;
}

interface PendingConfirmation {
  pendingRoute: Route;
  newBounds: RouteBounds;
  replaceOnly?: boolean;
}

function RouteBoundsWarningModal({
  replaceOnly = false,
  onCancel,
  onContinue,
  onReplace,
}: {
  replaceOnly?: boolean;
  onCancel: () => void;
  onContinue: () => void;
  onReplace: () => void;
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
        aria-labelledby="route-bounds-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="marker-delete-modal__body">
          <p
            className="marker-delete-modal__headline"
            id="route-bounds-modal-title"
          >
            This route is far from your current area
          </p>
          <p className="marker-delete-modal__text">
            {replaceOnly
              ? "This route is too far from your existing routes to show together. Replace your existing routes with this one?"
              : "Adding it will zoom the poster out to fit everything. You can also replace your existing routes with this one to keep a tighter view."}
          </p>
          <div className="marker-delete-modal__actions">
            <button
              type="button"
              className="marker-delete-modal__cancel"
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              type="button"
              className={
                replaceOnly
                  ? "marker-delete-modal__confirm"
                  : "marker-delete-modal__cancel"
              }
              onClick={onReplace}
            >
              Replace existing
            </button>
            {!replaceOnly ? (
              <button
                type="button"
                className="marker-delete-modal__confirm"
                onClick={onContinue}
              >
                Add anyway
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function RoutesSection() {
  const { state, dispatch } = usePosterContext();
  const distanceUnit = state.form.elevationProfile.unit;
  const { dbGpxRoutes, catalogLoaded, uploadGpxToDb } = useCatalog();
  const { user } = useAuth();
  const { form, routes } = state;
  const {
    uploadGpxFile,
    addDbGpxFile,
    confirmAddRoute,
    confirmReplaceRoutes,
  } = useGpxUpload();

  const inputRef = useRef<HTMLInputElement | null>(null);
  const appliedTimerRef = useRef<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [pendingConfirmation, setPendingConfirmation] =
    useState<PendingConfirmation | null>(null);
  const [copiedStyle, setCopiedStyle] = useState<CopiedRouteStyle | null>(null);
  const [appliedRouteId, setAppliedRouteId] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (appliedTimerRef.current !== null) {
        window.clearTimeout(appliedTimerRef.current);
      }
    };
  }, []);

  const gpxLibraryEntries = useMemo(() => {
    if (catalogLoaded) {
      return dbGpxRoutes.map((entry) => ({
        id: entry.id,
        filename: entry.filename,
        label: entry.name || entry.filename,
        distanceMeters: entry.distanceMeters,
        pointCount: entry.pointCount,
        isLocked: entry.isLocked,
      }));
    }
    return listBundledGpxEntries().map((entry) => ({
      id: entry.filename,
      filename: entry.filename,
      label: entry.label,
      distanceMeters: entry.distanceMeters,
      pointCount: entry.pointCount,
      isLocked: false,
    }));
  }, [catalogLoaded, dbGpxRoutes]);

  const activeGpxFilenames = useMemo(() => {
    const set = new Set<string>();
    for (const route of routes) {
      const candidate = route.gpxFile ?? route.sourceFilename;
      if (candidate) {
        set.add(candidate.trim().toLowerCase());
      }
    }
    return set;
  }, [routes]);

  const handleUploadClick = useCallback(() => {
    inputRef.current?.click();
  }, []);

  const handleUploadChange = useCallback(
    async (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      if (!file) return;

      setUploadError(null);
      setIsUploading(true);
      try {
        const result = await uploadGpxFile(file);
        if (result.status === "needs-confirmation") {
          setPendingConfirmation({
            pendingRoute: result.pendingRoute,
            newBounds: result.newBounds,
            replaceOnly: result.replaceOnly,
          });
        }
        if (user) {
          const xml = await readFileAsText(file);
          void uploadGpxToDb({
            filename: file.name,
            name: getGpxUploadLabel(file.name),
            xml,
          }).catch(() => {
            // Non-blocking: route is already added to the current map.
          });
        }
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : "Upload failed.");
      } finally {
        setIsUploading(false);
      }
    },
    [uploadGpxFile, uploadGpxToDb, user],
  );

  const handleSelectLibraryGpx = useCallback(
    async (filename: string, label: string) => {
      setUploadError(null);
      try {
        const result = await addDbGpxFile(filename, label);
        if (result.status === "needs-confirmation") {
          setPendingConfirmation({
            pendingRoute: result.pendingRoute,
            newBounds: result.newBounds,
            replaceOnly: result.replaceOnly,
          });
        }
      } catch (err) {
        setUploadError(
          err instanceof Error ? err.message : "Could not load GPX file.",
        );
      }
    },
    [addDbGpxFile],
  );

  const removeRoute = useCallback(
    (routeId: string) => {
      dispatch({ type: "REMOVE_ROUTE", routeId });
    },
    [dispatch],
  );

  const toggleRouteVisibility = useCallback(
    (route: Route) => {
      const nextVisible = !route.visible;
      dispatch({
        type: "UPDATE_ROUTE",
        routeId: route.id,
        changes: { visible: nextVisible },
      });
      if (nextVisible && !form.showRoutes) {
        dispatch({
          type: "SET_FIELD",
          name: "showRoutes",
          value: true,
        });
      }
    },
    [dispatch, form.showRoutes],
  );

  const handleCopyRouteStyle = useCallback(
    (route: Route) => {
      const displayName = resolveRouteDisplayName(route, dbGpxRoutes);
      setCopiedStyle((current) => {
        if (current?.sourceRouteId === route.id) {
          return null;
        }
        return {
          sourceRouteId: route.id,
          sourceLabel: displayName,
          style: extractRouteStyle(route),
        };
      });
    },
    [dbGpxRoutes],
  );

  const handleApplyRouteStyle = useCallback(
    (targetRoute: Route) => {
      if (!copiedStyle) return;
      dispatch({
        type: "UPDATE_ROUTE",
        routeId: targetRoute.id,
        changes: {
          ...copiedStyle.style,
          startMarker: { ...copiedStyle.style.startMarker },
          finishMarker: { ...copiedStyle.style.finishMarker },
        },
      });
      setAppliedRouteId(targetRoute.id);
      if (appliedTimerRef.current !== null) {
        window.clearTimeout(appliedTimerRef.current);
      }
      appliedTimerRef.current = window.setTimeout(() => {
        setAppliedRouteId(null);
        appliedTimerRef.current = null;
      }, 1800);
    },
    [copiedStyle, dispatch],
  );

  const toggleShowAll = useCallback(() => {
    dispatch({
      type: "SET_FIELD",
      name: "showRoutes",
      value: !form.showRoutes,
    });
  }, [dispatch, form.showRoutes]);

  return (
    <section className="panel-block routes-settings-screen">
      {pendingConfirmation ? (
        <RouteBoundsWarningModal
          replaceOnly={pendingConfirmation.replaceOnly}
          onCancel={() => setPendingConfirmation(null)}
          onContinue={() => {
            confirmAddRoute(
              pendingConfirmation.pendingRoute,
              pendingConfirmation.newBounds,
            );
            setPendingConfirmation(null);
          }}
          onReplace={() => {
            confirmReplaceRoutes(
              pendingConfirmation.pendingRoute,
              pendingConfirmation.newBounds,
            );
            setPendingConfirmation(null);
          }}
        />
      ) : null}

      <div className="markers-section-head">
        <p className="section-summary-label">ROUTES</p>
        <div className="markers-section-head-actions">
          <button
            type="button"
            className="marker-row__icon-btn marker-header-action-btn"
            onClick={toggleShowAll}
            title={form.showRoutes ? "Hide routes" : "Show routes"}
            disabled={routes.length === 0}
          >
            <span className="marker-row__icon-btn-label">
              {form.showRoutes ? "Hide All" : "Show All"}
            </span>
          </button>
          {gpxLibraryEntries.length > 0 ? (
            <button
              type="button"
              className={`marker-row__icon-btn marker-header-action-btn${
                isLibraryOpen ? " is-active" : ""
              }`}
              onClick={() => setIsLibraryOpen((open) => !open)}
              aria-expanded={isLibraryOpen}
              title="Choose a saved GPX route from the database"
            >
              <span className="marker-row__icon-btn-label">Library</span>
            </button>
          ) : null}
          <button
            type="button"
            className="marker-row__icon-btn marker-header-action-btn"
            onClick={handleUploadClick}
            title="Upload GPX file"
            disabled={isUploading}
          >
            <span className="marker-row__icon-btn-label">
              {isUploading ? "Uploading…" : "Upload GPX"}
            </span>
          </button>
        </div>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept=".gpx,application/gpx+xml,application/xml,text/xml"
        onChange={handleUploadChange}
        style={{ display: "none" }}
      />

      {uploadError ? (
        <p className="routes-section__error" role="alert">
          {uploadError}
        </p>
      ) : null}

      {isLibraryOpen && gpxLibraryEntries.length > 0 ? (
        <div
          className="routes-library"
          role="region"
          aria-label="Saved GPX library"
        >
          <div className="routes-library__header">
            <span className="routes-library__title">GPX Library</span>
            <button
              type="button"
              className="routes-library__close"
              onClick={() => setIsLibraryOpen(false)}
              title="Close library"
              aria-label="Close GPX library"
            >
              <CloseIcon />
            </button>
          </div>
          <ul className="routes-library__list">
            {gpxLibraryEntries.map((entry) => {
              const isAdded = activeGpxFilenames.has(
                entry.filename.toLowerCase(),
              );
              return (
                <li
                  key={entry.id}
                  className={`routes-library__row${
                    isAdded ? " is-added" : ""
                  }`}
                >
                  <div className="routes-library__info">
                    <span
                      className="routes-library__name"
                      title={entry.filename}
                    >
                      {entry.label}
                      {entry.isLocked ? (
                        <LockIcon
                          className="item-lock-indicator"
                          aria-label="Locked"
                        />
                      ) : null}
                    </span>
                    <span className="routes-library__meta">
                      {formatRouteDistance(entry.distanceMeters, distanceUnit)}{" "}
                      &middot; {entry.pointCount.toLocaleString()} pts
                    </span>
                  </div>
                  <button
                    type="button"
                    className={`routes-library__btn${
                      isAdded ? " is-added" : ""
                    }`}
                    onClick={() =>
                      void handleSelectLibraryGpx(entry.filename, entry.label)
                    }
                    disabled={isAdded}
                    title={
                      isAdded
                        ? `${entry.filename} is already on the map`
                        : `Add ${entry.filename}`
                    }
                  >
                    {isAdded ? (
                      <>
                        <CheckIcon aria-hidden="true" />
                        <span>Added</span>
                      </>
                    ) : (
                      <span>Add</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {copiedStyle ? (
        <div className="routes-style-clipboard" role="status" aria-live="polite">
          <span
            className="routes-style-clipboard__dot"
            style={{ backgroundColor: copiedStyle.style.color }}
            aria-hidden="true"
          />
          <span className="routes-style-clipboard__text">
            Style copied from <strong>{copiedStyle.sourceLabel}</strong>
          </span>
          <button
            type="button"
            className="routes-style-clipboard__clear"
            onClick={() => setCopiedStyle(null)}
            title="Clear copied style"
          >
            Done
          </button>
        </div>
      ) : null}

      <div className="routes-section__content routes-section__content--list">
        {routes.length === 0 ? (
          <p className="routes-section__empty">
            Choose a saved route from <strong>Library</strong> or upload a{" "}
            <code>.gpx</code> file to draw a route on the poster.
          </p>
        ) : null}

        {routes.map((route) => {
          const outline = resolveRouteOutline(route);
          const outline2 = resolveRouteOutline2(route);
          const displayName = resolveRouteDisplayName(route, dbGpxRoutes);
          const distanceLabel = formatRouteDistance(
            routeLengthMeters(route),
            distanceUnit,
          );
          const isVisible = route.visible && form.showRoutes;
          const isStyleSource = copiedStyle?.sourceRouteId === route.id;
          const canPasteStyle =
            Boolean(copiedStyle) && copiedStyle?.sourceRouteId !== route.id;
          const wasJustApplied = appliedRouteId === route.id;

          return (
            <article
              key={route.id}
              className={`route-card route-card--static${
                !isVisible ? " is-hidden" : ""
              }${isStyleSource ? " is-style-source" : ""}`}
            >
              <button
                type="button"
                className="route-card__delete"
                onClick={() => removeRoute(route.id)}
                title="Remove route"
                aria-label={`Remove ${displayName}`}
              >
                <CloseIcon />
              </button>

              <div className="route-card__summary route-card__summary--static">
                <span
                  className="route-card__swatch"
                  style={{
                    backgroundColor: route.color,
                    opacity: route.opacity,
                    boxShadow: outline2.active
                      ? `inset 0 0 0 1.5px ${outline2.color}, inset 0 0 0 3px ${outline.color}`
                      : outline.enabled && outline.width > 0
                        ? `inset 0 0 0 2px ${outline.color}`
                        : undefined,
                  }}
                  aria-hidden="true"
                />
                <span className="route-card__meta">
                  <span className="route-card__label" title={displayName}>
                    {displayName}
                  </span>
                  <span className="route-card__distance">{distanceLabel}</span>
                </span>

                <div className="route-card__controls">
                  {canPasteStyle ? (
                    <button
                      type="button"
                      className={`route-card__paste-btn${
                        wasJustApplied ? " is-applied" : ""
                      }`}
                      onClick={() => handleApplyRouteStyle(route)}
                      title={`Apply style from ${copiedStyle?.sourceLabel ?? "copied route"}`}
                      aria-label={`Apply copied style to ${displayName}`}
                    >
                      {wasJustApplied ? (
                        <>
                          <CheckIcon aria-hidden="true" />
                          <span>Applied</span>
                        </>
                      ) : (
                        <span>Paste</span>
                      )}
                    </button>
                  ) : null}

                  <button
                    type="button"
                    className={`route-card__icon-btn${
                      isStyleSource ? " is-active" : ""
                    }`}
                    onClick={() => handleCopyRouteStyle(route)}
                    title={
                      isStyleSource
                        ? "Style copied (click to clear)"
                        : "Copy route styling"
                    }
                    aria-label={
                      isStyleSource
                        ? `Clear copied style from ${displayName}`
                        : `Copy styling from ${displayName}`
                    }
                    aria-pressed={isStyleSource}
                  >
                    {isStyleSource ? (
                      <CheckIcon aria-hidden="true" />
                    ) : (
                      <CopyIcon aria-hidden="true" />
                    )}
                  </button>

                  <button
                    type="button"
                    className={`route-card__icon-btn${
                      !route.visible ? " is-muted" : ""
                    }`}
                    onClick={() => toggleRouteVisibility(route)}
                    title={route.visible ? "Hide route" : "Show route"}
                    aria-label={
                      route.visible
                        ? `Hide ${displayName}`
                        : `Show ${displayName}`
                    }
                    aria-pressed={route.visible}
                  >
                    {route.visible ? (
                      <EyeIcon aria-hidden="true" />
                    ) : (
                      <EyeOffIcon aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
