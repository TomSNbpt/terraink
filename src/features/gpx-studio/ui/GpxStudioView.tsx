import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type L from 'leaflet';
import { Layers, Sliders } from 'lucide-react';
import { usePosterContext } from '@/features/poster/ui/PosterContext';
import { useGpxUpload } from '@/features/routes/application/useGpxUpload';
import { useCatalog } from '@/features/db/ui/CatalogContext';
import {
  getBundledGpxXml,
  normalizeGpxFilename,
  serializeRouteToGpxXml,
} from '@/features/routes/infrastructure/gpxLibrary';
import type {
  ApiNotice,
  ControlWaypoint,
  CourseSnapshot,
  ElevationSummary,
  ExportOptions,
  LatLng,
  MapMode,
  MessyGpxLayer,
  OverlayTransform,
  RasterOverlayLayer,
  ReferenceLayer,
  RouteSegment,
  RoutingProfile,
  TargetDistanceConfig,
  TwoPointAlignState,
  TwoPointAlignStep,
} from '../types/studio';
import {
  computeTwoPointOverlayTransform,
  distanceMeters,
  latLngToImageRelative,
  metersPerDegreeLat,
  metersPerDegreeLng,
  overlayBoundsFromTransform,
  polylineDistanceMeters,
  simplifyDouglasPeuckerMeters,
  transformFromBounds,
} from '../lib/geo';
import { buildGpx11Xml, downloadGpxFile, parseGpxXml } from '../lib/gpx';
import {
  autoTraceMessyGpx,
  autoTraceRasterOverlay,
  geocodeNominatim,
  profileLabel,
  requestVisionGeoreference,
  resnapCourseSegments,
  routeFootSegment,
} from '../lib/routing';
import {
  snapPointToCachedStreetSync,
  snapPointToStreetCenterline,
} from '../lib/streetGraph';
import { fetchElevationsOpenMeteo, lookupCachedElevations } from '../lib/elevation';
import { loadPdfWithThumbnails, renderPdfPageHighRes, type LoadedPdfSession } from '../lib/pdf';
import { TopToolbar } from '../components/TopToolbar';
import { LayersTab } from '../components/LayersTab';
import { TraceExportTab } from '../components/TraceExportTab';
import { MapCanvas, getLayerFitBounds } from '../components/MapCanvas';
import { PdfPagePickerModal } from '../components/PdfPagePickerModal';
import {
  SaveExportRouteModal,
  type GpxStudioExportAction,
} from '../components/SaveExportRouteModal';

const STORAGE_KEY = 'marathon_gpx_studio_draft_v1';
const GPX_PALETTE = ['#ea580c', '#d97706', '#0d9488', '#db2777', '#65a30d'];

const EMPTY_COURSE: CourseSnapshot = {
  waypoints: [],
  segments: [],
  isDraftFromVision: false,
  draftNote: undefined,
};

const DEFAULT_TARGET: TargetDistanceConfig = {
  preset: 'marathon',
  targetMiles: 26.2188,
};

const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  description: 'Clean road-snapped marathon course generated with Marathon GPX Studio',
  includeElevation: true,
  includeStartFinishWpts: true,
  distanceMarkers: 'miles',
  includeTimestamps: false,
};

interface SavedDraft {
  courseName: string;
  exportFilename?: string;
  targetConfig: TargetDistanceConfig;
  routingProfile: RoutingProfile;
  routingProfileVersion?: number;
  toleranceMeters: number;
  exportOptions: ExportOptions;
  course: CourseSnapshot;
  referenceLayers: ReferenceLayer[];
}

function loadSavedDraft(): SavedDraft | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedDraft>;
    if (!parsed || typeof parsed !== 'object') return null;
    const routingProfile: RoutingProfile =
      parsed.routingProfileVersion === 2 &&
      (parsed.routingProfile === 'street-snap' ||
        parsed.routingProfile === 'foot' ||
        parsed.routingProfile === 'bike' ||
        parsed.routingProfile === 'car')
        ? parsed.routingProfile
        : 'street-snap';
    return {
      courseName: typeof parsed.courseName === 'string' ? parsed.courseName : 'Untitled Marathon',
      exportFilename: typeof parsed.exportFilename === 'string' ? parsed.exportFilename : '',
      targetConfig: parsed.targetConfig ?? DEFAULT_TARGET,
      routingProfile,
      routingProfileVersion: 2,
      toleranceMeters:
        typeof parsed.toleranceMeters === 'number' ? parsed.toleranceMeters : 4,
      exportOptions: { ...DEFAULT_EXPORT_OPTIONS, ...(parsed.exportOptions ?? {}) },
      course:
        parsed.course && Array.isArray(parsed.course.waypoints) && Array.isArray(parsed.course.segments)
          ? parsed.course
          : EMPTY_COURSE,
      referenceLayers: Array.isArray(parsed.referenceLayers) ? parsed.referenceLayers : [],
    };
  } catch {
    return null;
  }
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function readImageFile(file: File): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        // Resize overly huge images (> 2200px) cleanly onto a canvas for smooth map rendering & Vision API upload
        const maxDim = 2200;
        const longest = Math.max(img.naturalWidth, img.naturalHeight, 1);
        if (longest > maxDim) {
          const scale = maxDim / longest;
          const w = Math.round(img.naturalWidth * scale);
          const h = Math.round(img.naturalHeight * scale);
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, w, h);
            resolve({ dataUrl: canvas.toDataURL('image/jpeg', 0.9), width: w, height: h });
            return;
          }
        }
        resolve({ dataUrl, width: img.naturalWidth, height: img.naturalHeight });
      };
      img.onerror = () => reject(new Error('Could not decode image dimensions.'));
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export interface GpxStudioViewProps {
  onClose: () => void;
}

export function GpxStudioView({ onClose }: GpxStudioViewProps) {
  const { state: posterState, dispatch: posterDispatch } = usePosterContext();
  const { addGpxXml, confirmAddRoute } = useGpxUpload();
  const { dbGpxRoutes, uploadGpxToDb, loadGpxXmlFromDb } = useCatalog();

  const initialDraft = useMemo(() => loadSavedDraft(), []);

  // Workspace chrome state
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<'layers' | 'trace'>('layers');
  const [courseName, setCourseName] = useState(initialDraft?.courseName ?? 'Untitled Marathon');
  const [exportFilename, setExportFilename] = useState(initialDraft?.exportFilename ?? '');
  const [pendingExportAction, setPendingExportAction] =
    useState<GpxStudioExportAction | null>(null);
  const [targetConfig, setTargetConfig] = useState<TargetDistanceConfig>(
    initialDraft?.targetConfig ?? DEFAULT_TARGET
  );
  const [mode, setMode] = useState<MapMode>('view');
  const [showEmptyHelper, setShowEmptyHelper] = useState(
    !initialDraft ||
      (initialDraft.course.waypoints.length === 0 && initialDraft.referenceLayers.length === 0)
  );
  const [isSavingToDb, setIsSavingToDb] = useState(false);
  const [loadingTerrainkRouteId, setLoadingTerrainkRouteId] = useState<string | null>(null);

  // Layer visibility / opacity / lock / selection
  const [osmVisible, setOsmVisible] = useState(true);
  const [osmOpacity, setOsmOpacity] = useState(100);
  const [cleanCourseVisible, setCleanCourseVisible] = useState(true);
  const [cleanCourseOpacity, setCleanCourseOpacity] = useState(95);
  const [cleanCourseLocked, setCleanCourseLocked] = useState(false);
  const [cleanCourseSelected, setCleanCourseSelected] = useState(false);
  const [appendWaypoints, setAppendWaypoints] = useState(false);

  // Reference layers (multiple GPX, Image, PDF)
  const [referenceLayers, setReferenceLayers] = useState<ReferenceLayer[]>(
    initialDraft?.referenceLayers ?? []
  );
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);

  // Course Undo/Redo history (atomic items + index prevents stale-closure async patches)
  const [historyState, setHistoryState] = useState<{
    items: CourseSnapshot[];
    index: number;
  }>({
    items: [initialDraft?.course ?? EMPTY_COURSE],
    index: 0,
  });
  const currentCourse = historyState.items[historyState.index] ?? EMPTY_COURSE;
  const currentCourseRef = useRef(currentCourse);
  currentCourseRef.current = currentCourse;

  // Routing profile & Simplification & Export state
  const [routingProfile, setRoutingProfile] = useState<RoutingProfile>(
    initialDraft?.routingProfile ?? 'street-snap'
  );
  const [toleranceMeters, setToleranceMeters] = useState(initialDraft?.toleranceMeters ?? 4);
  const [showSimplifiedVertices, setShowSimplifiedVertices] = useState(false);
  const [exportOptions, setExportOptions] = useState<ExportOptions>(
    initialDraft?.exportOptions ?? DEFAULT_EXPORT_OPTIONS
  );

  // Elevation state
  const [elevationOverride, setElevationOverride] = useState<ElevationSummary | null>(null);

  // 2-Point Align & PDF Picker state
  const [twoPointAlign, setTwoPointAlign] = useState<TwoPointAlignState | null>(null);
  const [pdfSession, setPdfSession] = useState<LoadedPdfSession | null>(null);
  const [pdfRendering, setPdfRendering] = useState(false);

  // Async API & notification state
  const [apiBusyText, setApiBusyText] = useState<string | null>(null);
  const [busyLayerId, setBusyLayerId] = useState<string | null>(null);
  const [isResnapping, setIsResnapping] = useState(false);
  const [apiNotice, setApiNotice] = useState<ApiNotice | null>(null);

  // Map ref & fitBounds trigger
  const mapRef = useRef<L.Map | null>(null);
  const [fitRequest, setFitRequest] = useState<{
    id: number;
    bounds: L.LatLngBoundsExpression;
  } | null>(null);

  // Hidden file inputs
  const gpxInputRef = useRef<HTMLInputElement | null>(null);
  const imgInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  const showNotice = useCallback(
    (tone: ApiNotice['tone'], message: string, detail?: string) => {
      setApiNotice({ id: makeId('notice'), tone, message, detail });
    },
    []
  );

  // Shows a non-blocking busy indicator only if a street-tile or routing call takes >260ms
  const runWithDelayedBusy = useCallback(
    async <T,>(label: string, task: () => Promise<T>): Promise<T> => {
      let shown = false;
      const timer = window.setTimeout(() => {
        shown = true;
        setApiBusyText((prev) => prev ?? label);
      }, 260);
      try {
        return await task();
      } finally {
        window.clearTimeout(timer);
        if (shown) {
          setApiBusyText((prev) => (prev === label ? null : prev));
        }
      }
    },
    []
  );

  // Commit a new snapshot to Undo/Redo stack (atomic: never lags behind index)
  const commitCourse = useCallback((next: CourseSnapshot) => {
    setHistoryState((prev) => {
      const sliced = prev.items.slice(0, prev.index + 1);
      const updated = [...sliced, next];
      if (updated.length > 60) {
        updated.shift();
      }
      return { items: updated, index: updated.length - 1 };
    });
    setElevationOverride(null);
  }, []);

  // Replace the live active snapshot in-place (safe across async awaits & rapid edits)
  const patchCurrentCourse = useCallback((updater: (cur: CourseSnapshot) => CourseSnapshot) => {
    setHistoryState((prev) => {
      const idx = Math.min(prev.index, prev.items.length - 1);
      const copy = prev.items.slice();
      copy[idx] = updater(copy[idx]);
      return { items: copy, index: idx };
    });
    setElevationOverride(null);
  }, []);

  const canUndo = historyState.index > 0;
  const canRedo = historyState.index < historyState.items.length - 1;

  const handleUndo = useCallback(() => {
    setHistoryState((prev) => ({
      items: prev.items,
      index: Math.max(0, prev.index - 1),
    }));
    setElevationOverride(null);
  }, []);

  const handleRedo = useCallback(() => {
    setHistoryState((prev) => ({
      items: prev.items,
      index: Math.min(prev.items.length - 1, prev.index + 1),
    }));
    setElevationOverride(null);
  }, []);

  // Keyboard shortcuts for Undo/Redo and Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !isEditingText) {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
      } else if (e.key === 'Escape') {
        if (mode === 'two-point-align') {
          setTwoPointAlign(null);
          setMode('view');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo, mode]);

  // Auto-save draft to localStorage (gracefully handles storage quota for large images/PDFs)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const payload: SavedDraft = {
        courseName,
        exportFilename,
        targetConfig,
        routingProfile,
        routingProfileVersion: 2,
        toleranceMeters,
        exportOptions,
        course: currentCourse,
        referenceLayers,
      };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Fallback: save course + GPX layers without heavy raster data URLs
        try {
          const compact: SavedDraft = {
            ...payload,
            referenceLayers: referenceLayers.filter((l) => l.type === 'gpx'),
          };
          localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
        } catch {
          // Ignore quota limits
        }
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    courseName,
    exportFilename,
    targetConfig,
    routingProfile,
    toleranceMeters,
    exportOptions,
    currentCourse,
    referenceLayers,
  ]);

  // Derive Raw Routed Geometry + Pinned Turnaround Indices + Simplified Export Geometry
  const { rawRoutedPoints, simplifiedPoints, totalDistanceMeters } = useMemo(() => {
    const { waypoints, segments } = currentCourse;
    if (waypoints.length === 0) {
      return { rawRoutedPoints: [], simplifiedPoints: [], totalDistanceMeters: 0 };
    }
    if (segments.length === 0) {
      return {
        rawRoutedPoints: [{ lat: waypoints[0].lat, lng: waypoints[0].lng }],
        simplifiedPoints: [{ lat: waypoints[0].lat, lng: waypoints[0].lng }],
        totalDistanceMeters: 0,
      };
    }

    const raw: LatLng[] = [];
    const pinned = new Set<number>();

    for (let s = 0; s < segments.length; s++) {
      const seg = segments[s];
      if (seg.coords.length === 0) continue;

      if (raw.length === 0) {
        raw.push(...seg.coords);
      } else {
        // Avoid duplicating junction vertex
        const last = raw[raw.length - 1];
        const first = seg.coords[0];
        if (distanceMeters(last, first) < 1) {
          raw.push(...seg.coords.slice(1));
        } else {
          raw.push(...seg.coords);
        }
      }

      // Pin turnaround waypoint junctions so Douglas-Peucker never collapses an out-and-back apex
      const endWp = waypoints[s + 1];
      if (endWp?.kind === 'turnaround') {
        pinned.add(raw.length - 1);
      }
    }

    const simplified = simplifyDouglasPeuckerMeters(raw, toleranceMeters, pinned);
    const dist = polylineDistanceMeters(simplified.length >= 2 ? simplified : raw);
    return {
      rawRoutedPoints: raw,
      simplifiedPoints: simplified,
      totalDistanceMeters: dist,
    };
  }, [currentCourse, toleranceMeters]);

  // Elevation summary derived from cache unless explicitly fetched/errored
  const elevationSummary: ElevationSummary = useMemo(() => {
    if (elevationOverride && elevationOverride.totalCount === simplifiedPoints.length) {
      return elevationOverride;
    }
    return lookupCachedElevations(simplifiedPoints);
  }, [elevationOverride, simplifiedPoints]);

  // Live GPX 1.1 XML
  const gpxXml = useMemo(() => {
    if (simplifiedPoints.length < 2) return '';
    return buildGpx11Xml({
      courseName,
      points: simplifiedPoints,
      elevations: elevationSummary.values,
      options: exportOptions,
    });
  }, [courseName, simplifiedPoints, elevationSummary.values, exportOptions]);

  // Compute a default OverlayTransform centered on the current Leaflet viewport
  const makeViewportOverlayTransform = useCallback(
    (imgWidth: number, imgHeight: number): OverlayTransform => {
      const map = mapRef.current;
      const center = map ? map.getCenter() : { lat: 42.3505, lng: -71.0765 };
      const bounds = map?.getBounds();
      let widthMeters = 8000;
      if (bounds) {
        const spanLng = Math.abs(bounds.getEast() - bounds.getWest());
        widthMeters = Math.max(500, spanLng * metersPerDegreeLng(center.lat) * 0.62);
      }
      const aspect = imgWidth / Math.max(1, imgHeight);
      return {
        centerLat: center.lat,
        centerLng: center.lng,
        widthMeters,
        heightMeters: widthMeters / aspect,
        rotationDeg: 0,
      };
    },
    []
  );

  // ---------------- FILE UPLOADS ----------------

  const handleGpxFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    setShowEmptyHelper(false);
    let lastBounds: L.LatLngBoundsExpression | null = null;

    for (const file of files) {
      try {
        const text = await file.text();
        const parsed = parseGpxXml(text, file.name);
        const colorIdx =
          referenceLayers.filter((l) => l.type === 'gpx').length % GPX_PALETTE.length;

        const newLayer: MessyGpxLayer = {
          id: makeId('gpx'),
          type: 'gpx',
          name: parsed.name || file.name,
          visible: true,
          opacity: 85,
          locked: false,
          color: GPX_PALETTE[colorIdx],
          points: parsed.points,
          waypoints: parsed.waypoints,
          rawDistanceMeters: parsed.rawDistanceMeters,
          startPoint: parsed.startPoint,
          endPoint: parsed.endPoint,
          sourceKind: parsed.sourceKind,
        };

        setReferenceLayers((prev) => [newLayer, ...prev]);
        lastBounds = getLayerFitBounds(newLayer);

        if (courseName === 'Untitled Marathon' && parsed.name) {
          setCourseName(parsed.name);
        }

        showNotice(
          'success',
          `Loaded ${newLayer.name}`,
          `${parsed.points.length.toLocaleString()} raw points (${parsed.sourceKind}). Click Auto-Trace GPX to snap to roads.`
        );
      } catch (err) {
        showNotice(
          'error',
          `Could not load ${file.name}`,
          err instanceof Error ? err.message : 'Invalid GPX file.'
        );
      }
    }

    if (lastBounds) {
      setFitRequest({ id: Date.now(), bounds: lastBounds });
    }
  };

  // AI Rough Place for any Image / PDF overlay
  const runAiRoughPlace = useCallback(
    async (layer: RasterOverlayLayer) => {
      setBusyLayerId(layer.id);
      setApiBusyText(`Analyzing ${layer.name} with Gemini Vision for rough placement...`);

      try {
        const vision = await requestVisionGeoreference(layer.dataUrl, layer.name);

        let nextTransform: OverlayTransform | null = null;
        let method: 'gemini-bounds' | 'nominatim-fallback' | 'map-center' = 'map-center';

        // Prefer Gemini bounds when confidence is high or medium
        if (vision.bounds && (vision.confidence === 'high' || vision.confidence === 'medium')) {
          nextTransform = transformFromBounds(
            vision.bounds,
            layer.imageWidth,
            layer.imageHeight
          );
          method = 'gemini-bounds';
        } else {
          // Fallback: geocode extracted city/landmark via Nominatim
          const query =
            vision.geocodeQuery ||
            [vision.startLandmark, vision.city, vision.region, vision.country]
              .filter(Boolean)
              .join(', ');
          if (query) {
            setApiBusyText(`Geocoding "${query}" via OpenStreetMap Nominatim...`);
            const hit = await geocodeNominatim(query);
            if (hit) {
              if (hit.boundingbox) {
                const [south, north, west, east] = hit.boundingbox;
                // Guard against overly huge state/country boxes
                if (north - south < 1.2 && east - west < 1.5) {
                  nextTransform = transformFromBounds(
                    { south, west, north, east },
                    layer.imageWidth,
                    layer.imageHeight
                  );
                }
              }
              if (!nextTransform) {
                const aspect = layer.imageWidth / Math.max(1, layer.imageHeight);
                const wMeters = 10000;
                nextTransform = {
                  centerLat: hit.lat,
                  centerLng: hit.lng,
                  widthMeters: wMeters,
                  heightMeters: wMeters / aspect,
                  rotationDeg: 0,
                };
              }
              method = 'nominatim-fallback';
            }
          }
          // If Nominatim didn't match but Gemini still provided bounds, use them as rough start
          if (!nextTransform && vision.bounds) {
            nextTransform = transformFromBounds(
              vision.bounds,
              layer.imageWidth,
              layer.imageHeight
            );
            method = 'gemini-bounds';
          }
        }

        const updatedTransform = nextTransform ?? layer.transform;
        setReferenceLayers((prev) =>
          prev.map((l) =>
            l.id === layer.id && (l.type === 'image' || l.type === 'pdf')
              ? {
                  ...l,
                  transform: updatedTransform,
                  georef: {
                    city: vision.city,
                    region: vision.region,
                    country: vision.country,
                    eventName: vision.eventName,
                    keyStreets: vision.keyStreets,
                    startLandmark: vision.startLandmark,
                    finishLandmark: vision.finishLandmark,
                    confidence: vision.confidence,
                    method,
                    notes: vision.notes,
                  },
                }
              : l
          )
        );

        if (vision.eventName && courseName === 'Untitled Marathon') {
          setCourseName(vision.eventName);
        }

        const b = overlayBoundsFromTransform(updatedTransform);
        setFitRequest({
          id: Date.now(),
          bounds: [
            [b.south, b.west],
            [b.north, b.east],
          ],
        });

        const placeLabel = [vision.city, vision.region].filter(Boolean).join(', ') || 'detected region';
        showNotice(
          method === 'gemini-bounds' ? 'success' : 'info',
          `Rough-placed near ${placeLabel}`,
          'Use Drag / Handles or 2-Point Align to lock intersections precisely to OpenStreetMap.'
        );
      } catch (err) {
        // Fallback: try geocoding filename keywords via Nominatim if Gemini fails
        const cleanHint = layer.name
          .replace(/\.(png|jpe?g|webp|pdf)$/i, '')
          .replace(/[_-]+/g, ' ')
          .replace(/\b(map|course|route|marathon|half|20\d\d|final|v\d+)\b/gi, '')
          .trim();

        let fallbackPlaced = false;
        if (cleanHint.length >= 3) {
          setApiBusyText(`Gemini unavailable — trying Nominatim search for "${cleanHint}"...`);
          const hit = await geocodeNominatim(cleanHint);
          if (hit) {
            const aspect = layer.imageWidth / Math.max(1, layer.imageHeight);
            const wMeters = 10000;
            const nextTransform: OverlayTransform = {
              centerLat: hit.lat,
              centerLng: hit.lng,
              widthMeters: wMeters,
              heightMeters: wMeters / aspect,
              rotationDeg: 0,
            };
            setReferenceLayers((prev) =>
              prev.map((l) =>
                l.id === layer.id && (l.type === 'image' || l.type === 'pdf')
                  ? {
                      ...l,
                      transform: nextTransform,
                      georef: {
                        city: cleanHint,
                        method: 'nominatim-fallback',
                        confidence: 'low',
                      },
                    }
                  : l
              )
            );
            const b = overlayBoundsFromTransform(nextTransform);
            setFitRequest({
              id: Date.now(),
              bounds: [
                [b.south, b.west],
                [b.north, b.east],
              ],
            });
            fallbackPlaced = true;
          }
        }

        showNotice(
          'warning',
          fallbackPlaced
            ? `Placed near "${cleanHint}" via Nominatim fallback`
            : 'AI Rough Place unavailable — use Manual Adjust or 2-Point Align',
          err instanceof Error ? err.message : undefined
        );
      } finally {
        setApiBusyText(null);
        setBusyLayerId(null);
      }
    },
    [courseName, showNotice]
  );

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    setShowEmptyHelper(false);

    for (const file of files) {
      try {
        const { dataUrl, width, height } = await readImageFile(file);
        const layer: RasterOverlayLayer = {
          id: makeId('img'),
          type: 'image',
          name: file.name,
          dataUrl,
          imageWidth: width,
          imageHeight: height,
          visible: true,
          opacity: 65,
          locked: false,
          transform: makeViewportOverlayTransform(width, height),
          georef: { method: 'map-center' },
        };

        setReferenceLayers((prev) => [layer, ...prev]);
        setSelectedOverlayId(layer.id);
        setMode('adjust-overlay');
        showNotice(
          'info',
          `Added image overlay "${file.name}"`,
          'Click AI Rough Place to locate it automatically, or drag handles / use 2-Point Align.'
        );
      } catch (err) {
        showNotice(
          'error',
          `Could not load ${file.name}`,
          err instanceof Error ? err.message : 'Unsupported image.'
        );
      }
    }
  };

  const handlePdfFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setShowEmptyHelper(false);
    setApiBusyText(`Reading PDF pages from ${file.name}...`);
    try {
      const session = await loadPdfWithThumbnails(file);
      setPdfSession(session);
    } catch (err) {
      showNotice(
        'error',
        `Could not open PDF "${file.name}"`,
        err instanceof Error ? err.message : 'Invalid or encrypted PDF.'
      );
    } finally {
      setApiBusyText(null);
    }
  };

  const handleConfirmPdfPage = async (pageNumber: number, runAiPlace: boolean) => {
    if (!pdfSession) return;
    setPdfRendering(true);
    setApiBusyText(`Rendering PDF page ${pageNumber} at high resolution...`);
    try {
      const { dataUrl, width, height } = await renderPdfPageHighRes(
        pdfSession.pdfDoc,
        pageNumber
      );
      const layer: RasterOverlayLayer = {
        id: makeId('pdf'),
        type: 'pdf',
        name: pdfSession.fileName,
        pageNumber,
        pageCount: pdfSession.pageCount,
        dataUrl,
        imageWidth: width,
        imageHeight: height,
        visible: true,
        opacity: 65,
        locked: false,
        transform: makeViewportOverlayTransform(width, height),
        georef: { method: 'map-center' },
      };

      setReferenceLayers((prev) => [layer, ...prev]);
      setSelectedOverlayId(layer.id);
      setPdfSession(null);
      setPdfRendering(false);
      setApiBusyText(null);

      if (runAiPlace) {
        await runAiRoughPlace(layer);
      } else {
        setMode('adjust-overlay');
      }
    } catch (err) {
      setPdfRendering(false);
      setApiBusyText(null);
      showNotice(
        'error',
        'Failed to render selected PDF page',
        err instanceof Error ? err.message : undefined
      );
    }
  };

  // ---------------- AUTO-TRACE HANDLERS ----------------

  const autoTraceMessyLayer = async (layer: MessyGpxLayer) => {
    setBusyLayerId(layer.id);
    setApiBusyText(`Starting GPX Auto-Trace (${profileLabel(routingProfile)})...`);
    try {
      const result = await autoTraceMessyGpx(layer.points, routingProfile, (status) =>
        setApiBusyText(status)
      );
      commitCourse({
        waypoints: result.waypoints,
        segments: result.segments,
        isDraftFromVision: false,
      });
      setSidebarTab('trace');
      if (!cleanCourseLocked) {
        setCleanCourseSelected(true);
        setSelectedOverlayId(null);
        setTwoPointAlign(null);
        setMode('edit-course');
        setAppendWaypoints(false);
      } else {
        setMode('view');
      }
      const issues: string[] = [];
      if (result.detourCount > 0) {
        issues.push(`${result.detourCount} segment(s) kept freehand to prevent routing detours`);
      }
      if (result.fallbackCount > 0) {
        issues.push(`${result.fallbackCount} segment(s) fell back due to routing gaps`);
      }
      showNotice(
        issues.length > 0 ? 'warning' : 'success',
        `Traced ${result.waypoints.length} editable waypoints from ${layer.name}`,
        issues.length > 0
          ? `${issues.join('; ')}. Right-click any segment to override.`
          : `All segments snapped via ${profileLabel(routingProfile)}.`
      );
    } catch (err) {
      showNotice(
        'error',
        'GPX Auto-Trace failed (existing waypoints preserved)',
        err instanceof Error ? err.message : 'Network error.'
      );
    } finally {
      setBusyLayerId(null);
      setApiBusyText(null);
    }
  };

  const handleAutoTraceGpx = async (layerId: string) => {
    const layer = referenceLayers.find(
      (l): l is MessyGpxLayer => l.id === layerId && l.type === 'gpx'
    );
    if (!layer) return;
    await autoTraceMessyLayer(layer);
  };

  const importGpxXmlIntoStudio = async (
    xml: string,
    fallbackName: string,
    autoTrace: boolean
  ) => {
    setShowEmptyHelper(false);
    const parsed = parseGpxXml(xml, fallbackName);
    const colorIdx =
      referenceLayers.filter((l) => l.type === 'gpx').length % GPX_PALETTE.length;

    const newLayer: MessyGpxLayer = {
      id: makeId('gpx'),
      type: 'gpx',
      name: parsed.name || fallbackName,
      visible: true,
      opacity: 85,
      locked: false,
      color: GPX_PALETTE[colorIdx],
      points: parsed.points,
      waypoints: parsed.waypoints,
      rawDistanceMeters: parsed.rawDistanceMeters,
      startPoint: parsed.startPoint,
      endPoint: parsed.endPoint,
      sourceKind: parsed.sourceKind,
    };

    setReferenceLayers((prev) => [newLayer, ...prev]);
    const bounds = getLayerFitBounds(newLayer);
    if (bounds) {
      setFitRequest({ id: Date.now(), bounds });
    }
    if (newLayer.name) {
      setCourseName(newLayer.name.replace(/\.gpx$/i, '').trim() || newLayer.name);
    }

    if (autoTrace) {
      await autoTraceMessyLayer(newLayer);
    } else {
      showNotice(
        'success',
        `Loaded ${newLayer.name}`,
        `${parsed.points.length.toLocaleString()} raw points. Click Auto-Trace GPX to convert into editable waypoints.`
      );
    }
  };

  const handleLoadPosterRoute = async (routeId: string, autoTrace: boolean) => {
    const route = posterState.routes.find((r) => r.id === routeId);
    if (!route) return;
    setLoadingTerrainkRouteId(`poster:${routeId}`);
    try {
      const xml = serializeRouteToGpxXml(route.label, route.segments);
      await importGpxXmlIntoStudio(xml, route.label || 'Poster Route', autoTrace);
      setExportFilename(route.gpxFile ?? route.sourceFilename ?? '');
    } catch (err) {
      showNotice(
        'error',
        `Could not load ${route.label}`,
        err instanceof Error ? err.message : 'Unable to parse route geometry.'
      );
    } finally {
      setLoadingTerrainkRouteId(null);
    }
  };

  const handleLoadDbRoute = async (
    record: { id: string; name: string; filename: string },
    autoTrace: boolean
  ) => {
    setLoadingTerrainkRouteId(`db:${record.id}`);
    try {
      let xml = await loadGpxXmlFromDb(record.filename || record.id);
      if (!xml && record.filename) {
        xml = getBundledGpxXml(record.filename);
      }
      if (!xml) {
        throw new Error('GPX XML could not be retrieved from the database.');
      }
      await importGpxXmlIntoStudio(xml, record.name || record.filename, autoTrace);
      if (record.name.trim()) {
        setCourseName(record.name.trim());
      }
      setExportFilename(record.filename || '');
    } catch (err) {
      showNotice(
        'error',
        `Could not load ${record.name}`,
        err instanceof Error ? err.message : 'Failed to fetch GPX from database.'
      );
    } finally {
      setLoadingTerrainkRouteId(null);
    }
  };

  const handleAutoTraceRaster = async (layerId: string) => {
    const layer = referenceLayers.find(
      (l): l is RasterOverlayLayer =>
        l.id === layerId && (l.type === 'image' || l.type === 'pdf')
    );
    if (!layer) return;

    setBusyLayerId(layerId);
    setApiBusyText('Extracting ordered route anchors from map overlay...');
    try {
      const cityHint = [layer.georef?.city, layer.georef?.region, layer.georef?.country]
        .filter(Boolean)
        .join(', ');

      const result = await autoTraceRasterOverlay(
        layer.dataUrl,
        layer.transform,
        cityHint,
        routingProfile,
        (status) => setApiBusyText(status)
      );

      commitCourse({
        waypoints: result.waypoints,
        segments: result.segments,
        isDraftFromVision: true,
        draftNote: result.draftNote,
      });

      if (result.courseName && courseName === 'Untitled Marathon') {
        setCourseName(result.courseName);
      }

      setSidebarTab('trace');
      if (!cleanCourseLocked) {
        setCleanCourseSelected(true);
        setSelectedOverlayId(null);
        setTwoPointAlign(null);
        setMode('edit-course');
        setAppendWaypoints(false);
      } else {
        setMode('view');
      }
      showNotice(
        'warning',
        `Proposed AI Draft route (${result.waypoints.length} waypoints via ${profileLabel(routingProfile)})`,
        result.detourCount > 0
          ? `${result.detourCount} segment(s) kept freehand to avoid detours. Review turns and drag pins to refine.`
          : 'Review turns carefully and drag control pins to refine.'
      );
    } catch (err) {
      showNotice(
        'error',
        'Image/PDF Auto-Trace failed (existing waypoints preserved)',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setBusyLayerId(null);
      setApiBusyText(null);
    }
  };

  const handleResnapCourse = async () => {
    if (currentCourse.waypoints.length < 2) return;
    setIsResnapping(true);
    setApiBusyText(`Re-snapping course via ${profileLabel(routingProfile)}...`);
    try {
      const result = await resnapCourseSegments(
        currentCourse.waypoints,
        routingProfile,
        (status) => setApiBusyText(status)
      );
      commitCourse({
        ...currentCourse,
        waypoints: result.waypoints,
        segments: result.segments,
      });
      const notes: string[] = [];
      if (result.detourCount > 0) {
        notes.push(`${result.detourCount} wild detour(s) auto-switched to freehand`);
      }
      if (result.fallbackCount > 0) {
        notes.push(`${result.fallbackCount} segment(s) kept as straight line`);
      }
      showNotice(
        notes.length > 0 ? 'warning' : 'success',
        `Re-snapped ${result.segments.length} segments using ${profileLabel(routingProfile)}`,
        notes.length > 0
          ? `${notes.join('; ')}. Use Undo if you want the previous geometry back.`
          : routingProfile === 'street-snap'
            ? 'All pins and lines aligned to underlying OSM street centerlines (ignoring traffic rules).'
            : 'All segments updated cleanly. Use Undo to revert if needed.'
      );
    } catch (err) {
      showNotice(
        'error',
        'Re-Snap Course failed (existing route preserved)',
        err instanceof Error ? err.message : undefined
      );
    } finally {
      setIsResnapping(false);
      setApiBusyText(null);
    }
  };

  // ---------------- SPARSE WAYPOINT EDITING ----------------

  const handleAppendWaypoint = useCallback(
    async (pt: LatLng) => {
      setShowEmptyHelper(false);
      const latest = currentCourseRef.current;
      if (latest.waypoints.length <= 1) {
        setAppendWaypoints(true);
      }

      // Immediately snap to cached street centerline on frame 1 when available
      const syncSnap =
        routingProfile === 'street-snap' ? snapPointToCachedStreetSync(pt, 55) : null;
      const initialPt = syncSnap?.didSnap ? syncSnap.snapped : pt;

      const newWp: ControlWaypoint = {
        id: makeId('wp'),
        lat: initialPt.lat,
        lng: initialPt.lng,
        kind: latest.waypoints.length === 0 ? 'start' : 'finish',
      };

      const prevWaypoints = latest.waypoints.map((w, idx) => ({
        ...w,
        kind: idx === 0 ? ('start' as const) : w.kind === 'finish' ? ('via' as const) : w.kind,
      }));
      const nextWaypoints = [...prevWaypoints, newWp];

      if (prevWaypoints.length === 0) {
        commitCourse({ ...latest, waypoints: nextWaypoints, segments: [] });
        if (routingProfile === 'street-snap' && !syncSnap?.didSnap) {
          const snap = await runWithDelayedBusy('Loading OpenStreetMap streets...', () =>
            snapPointToStreetCenterline(pt)
          );
          if (snap.didSnap) {
            patchCurrentCourse((cur) => ({
              ...cur,
              waypoints: cur.waypoints.map((w) =>
                w.id === newWp.id ? { ...w, lat: snap.snapped.lat, lng: snap.snapped.lng } : w
              ),
            }));
          }
        }
        return;
      }

      const prevWp = prevWaypoints[prevWaypoints.length - 1];
      const segId = makeId('seg');
      const placeholderSeg: RouteSegment = {
        id: segId,
        fromId: prevWp.id,
        toId: newWp.id,
        mode: 'road',
        coords: [
          { lat: prevWp.lat, lng: prevWp.lng },
          { lat: newWp.lat, lng: newWp.lng },
        ],
        distanceMeters: distanceMeters(prevWp, newWp),
        routingStatus: 'loading',
      };

      commitCourse({
        ...latest,
        waypoints: nextWaypoints,
        segments: [...latest.segments, placeholderSeg],
      });

      const routed = await runWithDelayedBusy(
        routingProfile === 'street-snap'
          ? 'Snapping to OpenStreetMap street centerlines...'
          : `Routing via ${profileLabel(routingProfile)}...`,
        () =>
          routeFootSegment(prevWp, newWp, {
            profile: routingProfile,
            detourGuard: true,
          })
      );

      if (routed.fallback) {
        showNotice(
          'warning',
          routed.detourFallback
            ? 'Wild routing detour avoided — kept segment freehand'
            : `${profileLabel(routingProfile)} could not snap segment`,
          routed.error || 'Kept as a straight-line segment. Right-click segment later to retry.'
        );
      }

      patchCurrentCourse((cur) => ({
        ...cur,
        waypoints:
          routingProfile === 'street-snap' && !routed.fallback
            ? cur.waypoints.map((w) => {
                if (w.id === newWp.id && routed.snappedTo) {
                  return { ...w, lat: routed.snappedTo.lat, lng: routed.snappedTo.lng };
                }
                if (
                  prevWaypoints.length === 1 &&
                  w.id === prevWp.id &&
                  routed.snappedFrom
                ) {
                  return { ...w, lat: routed.snappedFrom.lat, lng: routed.snappedFrom.lng };
                }
                return w;
              })
            : cur.waypoints,
        segments: cur.segments.map((s) =>
          s.id === segId
            ? {
                ...s,
                mode: routed.fallback ? 'freehand' : 'road',
                coords: routed.coords,
                distanceMeters: routed.distanceMeters,
                routingStatus: routed.fallback ? 'fallback' : 'ok',
              }
            : s
        ),
      }));
    },
    [commitCourse, patchCurrentCourse, showNotice, routingProfile, runWithDelayedBusy]
  );

  const handleMoveWaypoint = useCallback(
    async (id: string, pt: LatLng) => {
      const latest = currentCourseRef.current;
      const idx = latest.waypoints.findIndex((w) => w.id === id);
      if (idx === -1) return;

      // Immediately snap to cached street centerline on drop when available
      const syncSnap =
        routingProfile === 'street-snap' ? snapPointToCachedStreetSync(pt, 60) : null;
      let targetPt = syncSnap?.didSnap ? syncSnap.snapped : pt;

      const nextWaypoints = latest.waypoints.map((w) =>
        w.id === id ? { ...w, lat: targetPt.lat, lng: targetPt.lng } : w
      );

      const inSegIdx = idx - 1;
      const outSegIdx = idx;

      // Auto-snap BOTH adjacent segments to the road when dragging/editing a pin
      const nextSegments = latest.segments.map((seg, sIdx) => {
        if (sIdx === inSegIdx) {
          const from = nextWaypoints[inSegIdx];
          return {
            ...seg,
            mode: 'road' as const,
            coords: [
              { lat: from.lat, lng: from.lng },
              { lat: targetPt.lat, lng: targetPt.lng },
            ],
            distanceMeters: distanceMeters(from, targetPt),
            routingStatus: 'loading' as const,
          };
        }
        if (sIdx === outSegIdx) {
          const to = nextWaypoints[outSegIdx + 1];
          return {
            ...seg,
            mode: 'road' as const,
            coords: [
              { lat: targetPt.lat, lng: targetPt.lng },
              { lat: to.lat, lng: to.lng },
            ],
            distanceMeters: distanceMeters(targetPt, to),
            routingStatus: 'loading' as const,
          };
        }
        return seg;
      });

      commitCourse({ ...latest, waypoints: nextWaypoints, segments: nextSegments });

      // If tile wasn't cached yet in Street Snap mode, fetch & snap the moved pin to centerline first
      if (routingProfile === 'street-snap' && !syncSnap?.didSnap) {
        const snap = await runWithDelayedBusy('Snapping waypoint to street centerline...', () =>
          snapPointToStreetCenterline(pt)
        );
        if (snap.didSnap) {
          targetPt = snap.snapped;
          patchCurrentCourse((cur) => ({
            ...cur,
            waypoints: cur.waypoints.map((w) =>
              w.id === id ? { ...w, lat: targetPt.lat, lng: targetPt.lng } : w
            ),
          }));
        }
      }

      // Auto-snap both adjacent segments to the underlying road
      const tasks: Promise<void>[] = [];

      if (inSegIdx >= 0 && nextSegments[inSegIdx]) {
        const segId = nextSegments[inSegIdx].id;
        const from = nextWaypoints[inSegIdx];
        tasks.push(
          runWithDelayedBusy('Snapping adjacent street segment...', () =>
            routeFootSegment(from, targetPt, { profile: routingProfile, detourGuard: true })
          ).then((routed) => {
            if (routed.fallback) {
              showNotice(
                'warning',
                routed.detourFallback
                  ? 'Detour avoided on moved segment'
                  : `${profileLabel(routingProfile)} fallback on moved segment`,
                routed.error || 'Retained straight line.'
              );
            }
            patchCurrentCourse((cur) => ({
              ...cur,
              segments: cur.segments.map((s) =>
                s.id === segId
                  ? {
                      ...s,
                      mode: routed.fallback ? 'freehand' : 'road',
                      coords: routed.coords,
                      distanceMeters: routed.distanceMeters,
                      routingStatus: routed.fallback ? 'fallback' : 'ok',
                    }
                  : s
              ),
            }));
          })
        );
      }

      if (outSegIdx < nextSegments.length && nextSegments[outSegIdx]) {
        const segId = nextSegments[outSegIdx].id;
        const to = nextWaypoints[outSegIdx + 1];
        tasks.push(
          runWithDelayedBusy('Snapping adjacent street segment...', () =>
            routeFootSegment(targetPt, to, { profile: routingProfile, detourGuard: true })
          ).then((routed) => {
            if (routed.fallback) {
              showNotice(
                'warning',
                routed.detourFallback
                  ? 'Detour avoided on moved segment'
                  : `${profileLabel(routingProfile)} fallback on moved segment`,
                routed.error || 'Retained straight line.'
              );
            }
            patchCurrentCourse((cur) => ({
              ...cur,
              segments: cur.segments.map((s) =>
                s.id === segId
                  ? {
                      ...s,
                      mode: routed.fallback ? 'freehand' : 'road',
                      coords: routed.coords,
                      distanceMeters: routed.distanceMeters,
                      routingStatus: routed.fallback ? 'fallback' : 'ok',
                    }
                  : s
              ),
            }));
          })
        );
      }

      await Promise.all(tasks);
    },
    [commitCourse, patchCurrentCourse, showNotice, routingProfile, runWithDelayedBusy]
  );

  const handleInsertWaypointOnSegment = useCallback(
    async (segmentIndex: number, pt: LatLng) => {
      const latest = currentCourseRef.current;
      const targetSeg = latest.segments[segmentIndex];
      if (!targetSeg) return;

      const fromWp = latest.waypoints[segmentIndex];
      const toWp = latest.waypoints[segmentIndex + 1];
      if (!fromWp || !toWp) return;

      const syncSnap =
        routingProfile === 'street-snap' ? snapPointToCachedStreetSync(pt, 55) : null;
      let midPt: LatLng = syncSnap?.didSnap ? syncSnap.snapped : pt;

      const newWp: ControlWaypoint = {
        id: makeId('wp'),
        lat: midPt.lat,
        lng: midPt.lng,
        kind: 'via',
      };

      const segAId = makeId('seg');
      const segBId = makeId('seg');

      const segA: RouteSegment = {
        id: segAId,
        fromId: fromWp.id,
        toId: newWp.id,
        mode: 'road',
        coords: [
          { lat: fromWp.lat, lng: fromWp.lng },
          { lat: newWp.lat, lng: newWp.lng },
        ],
        distanceMeters: distanceMeters(fromWp, newWp),
        routingStatus: 'loading',
      };

      const segB: RouteSegment = {
        id: segBId,
        fromId: newWp.id,
        toId: toWp.id,
        mode: 'road',
        coords: [
          { lat: newWp.lat, lng: newWp.lng },
          { lat: toWp.lat, lng: toWp.lng },
        ],
        distanceMeters: distanceMeters(newWp, toWp),
        routingStatus: 'loading',
      };

      const nextWaypoints = [
        ...latest.waypoints.slice(0, segmentIndex + 1),
        newWp,
        ...latest.waypoints.slice(segmentIndex + 1),
      ];
      const nextSegments = [
        ...latest.segments.slice(0, segmentIndex),
        segA,
        segB,
        ...latest.segments.slice(segmentIndex + 1),
      ];

      commitCourse({ ...latest, waypoints: nextWaypoints, segments: nextSegments });

      if (routingProfile === 'street-snap' && !syncSnap?.didSnap) {
        const snap = await runWithDelayedBusy('Snapping inserted waypoint...', () =>
          snapPointToStreetCenterline(pt)
        );
        if (snap.didSnap) {
          midPt = snap.snapped;
        }
      }

      const [resA, resB] = await runWithDelayedBusy('Snapping split street segments...', () =>
        Promise.all([
          routeFootSegment(fromWp, midPt, { profile: routingProfile, detourGuard: true }),
          routeFootSegment(midPt, toWp, { profile: routingProfile, detourGuard: true }),
        ])
      );
      patchCurrentCourse((cur) => ({
        ...cur,
        waypoints:
          routingProfile === 'street-snap'
            ? cur.waypoints.map((w) =>
                w.id === newWp.id ? { ...w, lat: midPt.lat, lng: midPt.lng } : w
              )
            : cur.waypoints,
        segments: cur.segments.map((s) => {
          if (s.id === segAId) {
            return {
              ...s,
              mode: resA.fallback ? 'freehand' : 'road',
              coords: resA.coords,
              distanceMeters: resA.distanceMeters,
              routingStatus: resA.fallback ? 'fallback' : 'ok',
            };
          }
          if (s.id === segBId) {
            return {
              ...s,
              mode: resB.fallback ? 'freehand' : 'road',
              coords: resB.coords,
              distanceMeters: resB.distanceMeters,
              routingStatus: resB.fallback ? 'fallback' : 'ok',
            };
          }
          return s;
        }),
      }));
    },
    [commitCourse, patchCurrentCourse, routingProfile, runWithDelayedBusy]
  );

  const handleToggleSegmentMode = useCallback(
    async (segmentIndex: number) => {
      const seg = currentCourse.segments[segmentIndex];
      const fromWp = currentCourse.waypoints[segmentIndex];
      const toWp = currentCourse.waypoints[segmentIndex + 1];
      if (!seg || !fromWp || !toWp) return;

      const nextMode: 'road' | 'freehand' = seg.mode === 'road' ? 'freehand' : 'road';
      const straight = [
        { lat: fromWp.lat, lng: fromWp.lng },
        { lat: toWp.lat, lng: toWp.lng },
      ];

      const nextSegments = currentCourse.segments.map((s, idx) =>
        idx === segmentIndex
          ? {
              ...s,
              mode: nextMode,
              coords: nextMode === 'freehand' ? straight : s.coords,
              distanceMeters:
                nextMode === 'freehand' ? distanceMeters(fromWp, toWp) : s.distanceMeters,
              routingStatus: nextMode === 'road' ? ('loading' as const) : ('ok' as const),
            }
          : s
      );

      commitCourse({ ...currentCourse, segments: nextSegments });

      if (nextMode === 'road') {
        // Explicit user snap request bypasses detourGuard so user always has final say
        const routed = await routeFootSegment(fromWp, toWp, {
          profile: routingProfile,
          detourGuard: false,
        });
        if (routed.fallback) {
          showNotice(
            'warning',
            `Could not snap segment via ${profileLabel(routingProfile)}`,
            'Kept as straight line.'
          );
        }
        patchCurrentCourse((cur) => ({
          ...cur,
          segments: cur.segments.map((s) =>
            s.id === seg.id
              ? {
                  ...s,
                  mode: routed.fallback ? 'freehand' : 'road',
                  coords: routed.coords,
                  distanceMeters: routed.distanceMeters,
                  routingStatus: routed.fallback ? 'fallback' : 'ok',
                }
              : s
          ),
        }));
      }
    },
    [currentCourse, commitCourse, patchCurrentCourse, showNotice, routingProfile]
  );

  const handleDeleteWaypoint = useCallback(
    async (id: string) => {
      const idx = currentCourse.waypoints.findIndex((w) => w.id === id);
      if (idx === -1) return;

      const nextWaypoints = currentCourse.waypoints
        .filter((w) => w.id !== id)
        .map((w, i, arr) => ({
          ...w,
          kind:
            i === 0
              ? ('start' as const)
              : i === arr.length - 1 && arr.length > 1
                ? ('finish' as const)
                : w.kind === 'start' || w.kind === 'finish'
                  ? ('via' as const)
                  : w.kind,
        }));

      if (nextWaypoints.length < 2) {
        commitCourse({ ...currentCourse, waypoints: nextWaypoints, segments: [] });
        return;
      }

      if (idx === 0) {
        commitCourse({
          ...currentCourse,
          waypoints: nextWaypoints,
          segments: currentCourse.segments.slice(1),
        });
        return;
      }

      if (idx === currentCourse.waypoints.length - 1) {
        commitCourse({
          ...currentCourse,
          waypoints: nextWaypoints,
          segments: currentCourse.segments.slice(0, -1),
        });
        return;
      }

      // Middle waypoint removed: stitch prev -> next
      const prevWp = nextWaypoints[idx - 1];
      const nextWp = nextWaypoints[idx];
      const segBefore = currentCourse.segments[idx - 1];
      const segAfter = currentCourse.segments[idx];
      const stitchedMode =
        segBefore?.mode === 'freehand' && segAfter?.mode === 'freehand' ? 'freehand' : 'road';
      const stitchedId = makeId('seg');

      const stitched: RouteSegment = {
        id: stitchedId,
        fromId: prevWp.id,
        toId: nextWp.id,
        mode: stitchedMode,
        coords: [
          { lat: prevWp.lat, lng: prevWp.lng },
          { lat: nextWp.lat, lng: nextWp.lng },
        ],
        distanceMeters: distanceMeters(prevWp, nextWp),
        routingStatus: stitchedMode === 'road' ? 'loading' : 'ok',
      };

      const nextSegments = [
        ...currentCourse.segments.slice(0, idx - 1),
        stitched,
        ...currentCourse.segments.slice(idx + 1),
      ];

      commitCourse({ ...currentCourse, waypoints: nextWaypoints, segments: nextSegments });

      if (stitchedMode === 'road') {
        const routed = await routeFootSegment(prevWp, nextWp, {
          profile: routingProfile,
          detourGuard: true,
        });
        patchCurrentCourse((cur) => ({
          ...cur,
          segments: cur.segments.map((s) =>
            s.id === stitchedId
              ? {
                  ...s,
                  mode: routed.detourFallback ? 'freehand' : s.mode,
                  coords: routed.coords,
                  distanceMeters: routed.distanceMeters,
                  routingStatus: routed.fallback ? 'fallback' : 'ok',
                }
              : s
          ),
        }));
      }
    },
    [currentCourse, commitCourse, patchCurrentCourse, routingProfile]
  );

  const handleReverseRoute = useCallback(() => {
    if (currentCourse.waypoints.length < 2) return;
    const revWps: ControlWaypoint[] = currentCourse.waypoints
      .slice()
      .reverse()
      .map((w, i, arr) => ({
        ...w,
        kind:
          i === 0
            ? 'start'
            : i === arr.length - 1
              ? 'finish'
              : w.kind === 'turnaround'
                ? 'turnaround'
                : 'via',
      }));

    const revSegs: RouteSegment[] = currentCourse.segments
      .slice()
      .reverse()
      .map((s) => ({
        ...s,
        id: makeId('seg'),
        fromId: s.toId,
        toId: s.fromId,
        coords: s.coords.slice().reverse(),
      }));

    commitCourse({ ...currentCourse, waypoints: revWps, segments: revSegs });
    showNotice('info', 'Reversed route direction');
  }, [currentCourse, commitCourse, showNotice]);

  const handleCreateOutAndBackFromIndex = useCallback(
    (pivotIdx: number) => {
      if (currentCourse.waypoints.length < 2 || pivotIdx <= 0) return;

      const outboundWps = currentCourse.waypoints.slice(0, pivotIdx + 1).map((w, idx) => ({
        ...w,
        kind:
          idx === 0
            ? ('start' as const)
            : idx === pivotIdx
              ? ('turnaround' as const)
              : w.kind === 'finish'
                ? ('via' as const)
                : w.kind,
        label: idx === pivotIdx ? 'Turnaround' : w.label,
      }));
      const outboundSegs = currentCourse.segments.slice(0, pivotIdx);

      // Mirror return leg waypoints back to Start
      const returnWps: ControlWaypoint[] = [];
      for (let i = pivotIdx - 1; i >= 0; i--) {
        const src = outboundWps[i];
        returnWps.push({
          id: makeId('wp_ret'),
          lat: src.lat,
          lng: src.lng,
          kind: i === 0 ? 'finish' : 'via',
          label: i === 0 ? 'Finish (Return)' : src.label ? `${src.label} (Return)` : undefined,
        });
      }

      const allWps = [...outboundWps, ...returnWps];
      const returnSegs: RouteSegment[] = [];

      for (let i = 0; i < outboundSegs.length; i++) {
        const mirrorSrc = outboundSegs[outboundSegs.length - 1 - i];
        const fromWp = allWps[pivotIdx + i];
        const toWp = allWps[pivotIdx + i + 1];
        returnSegs.push({
          id: makeId('seg_ret'),
          fromId: fromWp.id,
          toId: toWp.id,
          mode: mirrorSrc.mode,
          coords: mirrorSrc.coords.slice().reverse(),
          distanceMeters: mirrorSrc.distanceMeters,
          routingStatus: mirrorSrc.routingStatus,
        });
      }

      commitCourse({
        ...currentCourse,
        waypoints: allWps,
        segments: [...outboundSegs, ...returnSegs],
      });
      showNotice(
        'success',
        'Created out-and-back return leg',
        'Turnaround apex is pinned so Douglas-Peucker simplification never collapses it.'
      );
    },
    [currentCourse, commitCourse, showNotice]
  );

  // ---------------- 2-POINT OVERLAY ALIGNMENT ----------------

  const handleStartTwoPointAlign = (layerId?: string) => {
    const targetId =
      layerId ??
      selectedOverlayId ??
      referenceLayers.find((l) => l.type === 'image' || l.type === 'pdf')?.id;
    if (!targetId) return;

    setSelectedOverlayId(targetId);
    setCleanCourseSelected(false);
    setAppendWaypoints(false);
    setTwoPointAlign({
      layerId: targetId,
      activeStep: 'osmA',
      overlayDimOverride: 'auto',
      mapPt1: null,
      imgPt1: null,
      mapPt2: null,
      imgPt2: null,
    });
    setMode('two-point-align');
  };

  const getNextAlignStep = (state: TwoPointAlignState): TwoPointAlignStep => {
    if (!state.mapPt1) return 'osmA';
    if (!state.imgPt1) return 'imgA';
    if (!state.mapPt2) return 'osmB';
    if (!state.imgPt2) return 'imgB';
    return 'ready';
  };

  const handleTwoPointMapClick = useCallback(
    (pt: LatLng) => {
      setTwoPointAlign((prev) => {
        if (!prev || prev.activeStep === 'ready') return prev;
        const layer = referenceLayers.find(
          (l): l is RasterOverlayLayer =>
            l.id === prev.layerId && (l.type === 'image' || l.type === 'pdf')
        );
        if (!layer) return prev;

        const next: TwoPointAlignState = { ...prev };
        if (prev.activeStep === 'osmA') {
          next.mapPt1 = pt;
        } else if (prev.activeStep === 'imgA') {
          const rel = latLngToImageRelative(pt, layer.transform);
          next.imgPt1 = rel;
          if (rel.u < -0.05 || rel.u > 1.05 || rel.v < -0.05 || rel.v > 1.05) {
            showNotice(
              'warning',
              'Image Point A landed outside the overlay edge',
              'Click directly on the course image or drag the A′ pin onto it.'
            );
          }
        } else if (prev.activeStep === 'osmB') {
          next.mapPt2 = pt;
        } else if (prev.activeStep === 'imgB') {
          const rel = latLngToImageRelative(pt, layer.transform);
          next.imgPt2 = rel;
          if (rel.u < -0.05 || rel.u > 1.05 || rel.v < -0.05 || rel.v > 1.05) {
            showNotice(
              'warning',
              'Image Point B landed outside the overlay edge',
              'Click directly on the course image or drag the B′ pin onto it.'
            );
          }
        }

        next.activeStep = getNextAlignStep(next);
        return next;
      });
    },
    [referenceLayers, showNotice]
  );

  const handleDragAlignPin = useCallback(
    (slot: Exclude<TwoPointAlignStep, 'ready'>, pt: LatLng) => {
      setTwoPointAlign((prev) => {
        if (!prev) return prev;
        const layer = referenceLayers.find(
          (l): l is RasterOverlayLayer =>
            l.id === prev.layerId && (l.type === 'image' || l.type === 'pdf')
        );
        if (!layer) return prev;

        if (slot === 'osmA') return { ...prev, mapPt1: pt };
        if (slot === 'osmB') return { ...prev, mapPt2: pt };
        const rel = latLngToImageRelative(pt, layer.transform);
        if (slot === 'imgA') return { ...prev, imgPt1: rel };
        return { ...prev, imgPt2: rel };
      });
    },
    [referenceLayers]
  );

  const handleStepBackTwoPointAlign = useCallback(() => {
    setTwoPointAlign((prev) => {
      if (!prev) return prev;
      if (prev.imgPt2) return { ...prev, imgPt2: null, activeStep: 'imgB' };
      if (prev.mapPt2) return { ...prev, mapPt2: null, activeStep: 'osmB' };
      if (prev.imgPt1) return { ...prev, imgPt1: null, activeStep: 'imgA' };
      if (prev.mapPt1) return { ...prev, mapPt1: null, activeStep: 'osmA' };
      return prev;
    });
  }, []);

  const handleApplyTwoPointAlign = () => {
    if (
      !twoPointAlign ||
      !twoPointAlign.imgPt1 ||
      !twoPointAlign.imgPt2 ||
      !twoPointAlign.mapPt1 ||
      !twoPointAlign.mapPt2
    ) {
      return;
    }

    const layer = referenceLayers.find(
      (l): l is RasterOverlayLayer =>
        l.id === twoPointAlign.layerId && (l.type === 'image' || l.type === 'pdf')
    );
    if (!layer) return;

    const computed = computeTwoPointOverlayTransform(
      layer.imageWidth,
      layer.imageHeight,
      twoPointAlign.imgPt1,
      twoPointAlign.imgPt2,
      twoPointAlign.mapPt1,
      twoPointAlign.mapPt2
    );

    if (!computed) {
      showNotice(
        'warning',
        'Anchor points are too close together',
        'Pick two intersections spaced far apart on the map for accurate scale and rotation.'
      );
      return;
    }

    setReferenceLayers((prev) =>
      prev.map((l) =>
        l.id === layer.id && (l.type === 'image' || l.type === 'pdf')
          ? {
              ...l,
              transform: computed,
              georef: { ...l.georef, method: 'two-point-aligned' },
            }
          : l
      )
    );

    const b = overlayBoundsFromTransform(computed);
    setFitRequest({
      id: Date.now(),
      bounds: [
        [b.south, b.west],
        [b.north, b.east],
      ],
    });

    setTwoPointAlign(null);
    setMode('view');
    showNotice(
      'success',
      `Aligned ${layer.name} via 2-Point Anchor transform`,
      `Rotation ${computed.rotationDeg.toFixed(1)}° · Width ${(computed.widthMeters / 1000).toFixed(2)} km`
    );
  };

  // ---------------- ELEVATION & EXPORT ----------------

  const handleFetchElevation = async (forceRefresh: boolean) => {
    if (simplifiedPoints.length < 2) return;
    setElevationOverride({
      ...elevationSummary,
      status: 'fetching',
      lastError: undefined,
    });

    const res = await fetchElevationsOpenMeteo(simplifiedPoints, {
      forceRefresh,
      onProgress: (txt) => setApiBusyText(txt),
    });

    setApiBusyText(null);
    setElevationOverride(res);

    if (res.status === 'error') {
      showNotice(
        'warning',
        'Elevation fetch encountered an issue',
        `${res.lastError ?? 'Open-Meteo unavailable.'} You can retry or export GPX without <ele> tags.`
      );
    } else {
      showNotice(
        'success',
        `Elevation populated for ${res.populatedCount}/${res.totalCount} export points`
      );
    }
  };

  const handleRequestDownloadGpx = () => {
    if (simplifiedPoints.length < 2) return;
    setPendingExportAction('download');
  };

  const handleRequestAddToPosterMap = () => {
    if (simplifiedPoints.length < 2) return;
    setPendingExportAction('add-map');
  };

  const handleRequestSaveToDb = () => {
    if (simplifiedPoints.length < 2 || isSavingToDb) return;
    setPendingExportAction('save-db');
  };

  const handleConfirmExportAction = async ({
    name,
    filename,
  }: {
    name: string;
    filename: string;
  }) => {
    const action = pendingExportAction;
    if (!action || simplifiedPoints.length < 2) return;

    const cleanName = name.trim() || 'Marathon Course';
    const cleanFilename = normalizeGpxFilename(filename, cleanName);

    // Sync course name in GPX Studio and generate fresh XML with updated metadata name
    setCourseName(cleanName);
    setExportFilename(cleanFilename);
    const freshXml = buildGpx11Xml({
      courseName: cleanName,
      points: simplifiedPoints,
      elevations: elevationSummary.values,
      options: exportOptions,
    });

    if (action === 'download') {
      const downloadedName = downloadGpxFile(cleanName, freshXml, cleanFilename);
      setPendingExportAction(null);
      showNotice(
        'success',
        `Downloaded ${downloadedName}`,
        `${simplifiedPoints.length.toLocaleString()} track points · GPX 1.1 QGIS-ready`
      );
      return;
    }

    if (action === 'add-map') {
      setPendingExportAction(null);
      try {
        const result = addGpxXml(freshXml, cleanFilename, cleanName);
        if (result.status === 'needs-confirmation') {
          confirmAddRoute(result.pendingRoute, result.newBounds);
        }
        if (!posterState.form.showRoutes) {
          posterDispatch({ type: 'SET_FIELD', name: 'showRoutes', value: true });
        }
        showNotice(
          'success',
          `Added "${cleanName}" to poster map`,
          `${cleanFilename} · Route added to existing poster routes and framed on the map.`
        );
      } catch (err) {
        showNotice(
          'error',
          'Could not add route to poster map',
          err instanceof Error ? err.message : 'Unable to parse exported GPX.'
        );
      }
      return;
    }

    if (action === 'save-db') {
      if (isSavingToDb) return;
      setIsSavingToDb(true);
      try {
        const saved = await uploadGpxToDb({
          filename: cleanFilename,
          name: cleanName,
          xml: freshXml,
        });
        setPendingExportAction(null);
        showNotice(
          'success',
          `Saved "${saved.name}" to GPX database`,
          `${saved.filename} · ${saved.pointCount.toLocaleString()} points`
        );
      } catch (err) {
        setPendingExportAction(null);
        showNotice(
          'error',
          'Could not save GPX to database',
          err instanceof Error
            ? err.message
            : 'Make sure you are signed in with admin access in the DB manager.'
        );
      } finally {
        setIsSavingToDb(false);
      }
    }
  };

  // Keep Leaflet viewport synced when sidebar toggles or overlay opens
  useEffect(() => {
    const timer = window.setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [sidebarOpen]);

  const posterRouteSummaries = useMemo(
    () =>
      posterState.routes.map((route) => ({
        id: route.id,
        label: route.label,
        pointCount: route.segments.reduce((sum, seg) => sum + seg.length, 0),
      })),
    [posterState.routes]
  );

  const dbRouteSummaries = useMemo(
    () =>
      dbGpxRoutes.map((rec) => ({
        id: rec.id,
        name: rec.name,
        filename: rec.filename,
        distanceMeters: rec.distanceMeters,
        pointCount: rec.pointCount,
      })),
    [dbGpxRoutes]
  );

  const handleResetProject = () => {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
    setCourseName('Untitled Marathon');
    setExportFilename('');
    setPendingExportAction(null);
    setTargetConfig(DEFAULT_TARGET);
    setRoutingProfile('street-snap');
    setToleranceMeters(4);
    setShowSimplifiedVertices(false);
    setExportOptions(DEFAULT_EXPORT_OPTIONS);
    setReferenceLayers([]);
    setSelectedOverlayId(null);
    setCleanCourseSelected(false);
    setAppendWaypoints(false);
    setHistoryState({ items: [EMPTY_COURSE], index: 0 });
    setElevationOverride(null);
    setTwoPointAlign(null);
    setMode('view');
    setShowEmptyHelper(true);
    showNotice('info', 'Project reset and saved draft cleared');
  };

  const handleSelectCleanCourse = useCallback(() => {
    setCleanCourseSelected(true);
    setSelectedOverlayId(null);
    if (cleanCourseLocked) {
      setAppendWaypoints(false);
      setMode((prev) => (prev === 'edit-course' ? 'view' : prev));
      showNotice(
        'info',
        'Clean Course is locked',
        'Click the lock icon on Clean Course to enable editing.'
      );
      return;
    }
    setShowEmptyHelper(false);
    setTwoPointAlign(null);
    setMode('edit-course');
    setAppendWaypoints(currentCourse.waypoints.length <= 1);
  }, [cleanCourseLocked, currentCourse.waypoints.length, showNotice]);

  const handleCleanCourseLockedChange = useCallback(
    (nextLocked: boolean) => {
      setCleanCourseLocked(nextLocked);
      if (nextLocked) {
        setAppendWaypoints(false);
        setMode((prev) => (prev === 'edit-course' ? 'view' : prev));
      } else if (cleanCourseSelected) {
        setShowEmptyHelper(false);
        setTwoPointAlign(null);
        setMode('edit-course');
        setAppendWaypoints(currentCourse.waypoints.length <= 1);
      }
    },
    [cleanCourseSelected, currentCourse.waypoints.length]
  );

  const handleSelectReferenceOverlay = useCallback((id: string | null) => {
    setSelectedOverlayId(id);
    if (id) {
      setCleanCourseSelected(false);
    }
  }, []);

  const handleModeChange = (nextMode: MapMode) => {
    if (nextMode === 'edit-course') {
      handleSelectCleanCourse();
      return;
    }
    if (nextMode === 'two-point-align') {
      handleStartTwoPointAlign();
      return;
    }
    if (nextMode === 'adjust-overlay') {
      const firstRaster = referenceLayers.find((l) => l.type === 'image' || l.type === 'pdf');
      if (!selectedOverlayId && firstRaster) {
        setSelectedOverlayId(firstRaster.id);
      }
      setCleanCourseSelected(false);
    }
    setAppendWaypoints(false);
    setTwoPointAlign(null);
    setMode(nextMode);
  };

  const handleRecenterOverlay = (id: string) => {
    const map = mapRef.current;
    if (!map) return;
    const center = map.getCenter();
    const bounds = map.getBounds();
    const spanLatM = Math.abs(bounds.getNorth() - bounds.getSouth()) * metersPerDegreeLat();
    const spanLngM = Math.abs(bounds.getEast() - bounds.getWest()) * metersPerDegreeLng(center.lat);

    setReferenceLayers((prev) =>
      prev.map((l) => {
        if (l.id !== id || (l.type !== 'image' && l.type !== 'pdf')) return l;
        const aspect = l.imageWidth / Math.max(1, l.imageHeight);
        let w = spanLngM * 0.65;
        let h = w / aspect;
        if (h > spanLatM * 0.72) {
          h = spanLatM * 0.72;
          w = h * aspect;
        }
        return {
          ...l,
          transform: {
            ...l.transform,
            centerLat: center.lat,
            centerLng: center.lng,
            widthMeters: Math.max(200, w),
            heightMeters: Math.max(200, h),
          },
        };
      })
    );
  };

  return (
    <div
      className="gpx-studio-overlay gpx-studio-root flex flex-col overflow-hidden bg-slate-50 text-slate-900"
      role="dialog"
      aria-label="Marathon GPX Studio"
    >
      {/* Hidden File Inputs */}
      <input
        ref={gpxInputRef}
        type="file"
        accept=".gpx,application/gpx+xml,application/xml,text/xml"
        multiple
        onChange={handleGpxFileChange}
        className="hidden"
      />
      <input
        ref={imgInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        multiple
        onChange={handleImageFileChange}
        className="hidden"
      />
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        onChange={handlePdfFileChange}
        className="hidden"
      />

      {/* Top Toolbar */}
      <TopToolbar
        courseName={courseName}
        onCourseNameChange={setCourseName}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        totalDistanceMeters={totalDistanceMeters}
        targetConfig={targetConfig}
        onTargetConfigChange={setTargetConfig}
        simplifiedPointCount={simplifiedPoints.length}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onResetProject={handleResetProject}
        onExportGpx={handleRequestDownloadGpx}
        onAddToPosterMap={handleRequestAddToPosterMap}
        onSaveToDb={handleRequestSaveToDb}
        isSavingToDb={isSavingToDb}
        canExport={simplifiedPoints.length >= 2}
        onClose={onClose}
      />

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Collapsible Left Sidebar */}
        {sidebarOpen && (
          <aside className="flex w-[328px] shrink-0 flex-col border-r border-slate-200 bg-white">
            {/* Two-Tab Segmented Switcher */}
            <div className="grid shrink-0 grid-cols-2 border-b border-slate-200 bg-slate-50 p-1.5 gap-1">
              <button
                type="button"
                onClick={() => setSidebarTab('layers')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  sidebarTab === 'layers'
                    ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Layers
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('trace')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  sidebarTab === 'trace'
                    ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Sliders className="h-3.5 w-3.5" />
                Trace &amp; Export
              </button>
            </div>

            <div className="studio-scroll min-h-0 flex-1 overflow-y-auto">
              {sidebarTab === 'layers' ? (
                <LayersTab
                  osmVisible={osmVisible}
                  osmOpacity={osmOpacity}
                  onOsmVisibleChange={setOsmVisible}
                  onOsmOpacityChange={setOsmOpacity}
                  cleanCourseVisible={cleanCourseVisible}
                  cleanCourseOpacity={cleanCourseOpacity}
                  cleanCourseLocked={cleanCourseLocked}
                  cleanCourseSelected={cleanCourseSelected}
                  isEditingCourse={mode === 'edit-course' && !cleanCourseLocked}
                  appendWaypoints={appendWaypoints}
                  onSelectCleanCourse={handleSelectCleanCourse}
                  onToggleAppendWaypoints={() => setAppendWaypoints((v) => !v)}
                  onCleanCourseVisibleChange={setCleanCourseVisible}
                  onCleanCourseOpacityChange={setCleanCourseOpacity}
                  onCleanCourseLockedChange={handleCleanCourseLockedChange}
                  waypoints={currentCourse.waypoints}
                  segments={currentCourse.segments}
                  onReverseRoute={handleReverseRoute}
                  onAppendOutAndBack={() =>
                    handleCreateOutAndBackFromIndex(currentCourse.waypoints.length - 1)
                  }
                  routingProfile={routingProfile}
                  onResnapCourse={handleResnapCourse}
                  isResnapping={isResnapping}
                  onClearCourse={() => {
                    commitCourse(EMPTY_COURSE);
                    if (mode === 'edit-course' && !cleanCourseLocked) {
                      setAppendWaypoints(true);
                    }
                  }}
                  onToggleSegmentMode={handleToggleSegmentMode}
                  onDeleteWaypoint={handleDeleteWaypoint}
                  referenceLayers={referenceLayers}
                  selectedOverlayId={selectedOverlayId}
                  onSelectOverlay={handleSelectReferenceOverlay}
                  onToggleLayerVisible={(id) =>
                    setReferenceLayers((prev) =>
                      prev.map((l) => (l.id === id ? { ...l, visible: !l.visible } : l))
                    )
                  }
                  onChangeLayerOpacity={(id, opacity) =>
                    setReferenceLayers((prev) =>
                      prev.map((l) => (l.id === id ? { ...l, opacity } : l))
                    )
                  }
                  onToggleLayerLocked={(id) =>
                    setReferenceLayers((prev) =>
                      prev.map((l) => (l.id === id ? { ...l, locked: !l.locked } : l))
                    )
                  }
                  onDeleteLayer={(id) => {
                    setReferenceLayers((prev) => prev.filter((l) => l.id !== id));
                    if (selectedOverlayId === id) setSelectedOverlayId(null);
                    if (twoPointAlign?.layerId === id) {
                      setTwoPointAlign(null);
                      setMode('view');
                    }
                  }}
                  onFitLayer={(id) => {
                    const layer = referenceLayers.find((l) => l.id === id);
                    if (!layer) return;
                    const bounds = getLayerFitBounds(layer);
                    if (bounds) setFitRequest({ id: Date.now(), bounds });
                  }}
                  onAutoTraceGpx={handleAutoTraceGpx}
                  onAiRoughPlace={(id) => {
                    const layer = referenceLayers.find(
                      (l): l is RasterOverlayLayer =>
                        l.id === id && (l.type === 'image' || l.type === 'pdf')
                    );
                    if (layer) runAiRoughPlace(layer);
                  }}
                  onAutoTraceRaster={handleAutoTraceRaster}
                  onUpdateOverlayTransform={(id, transform) =>
                    setReferenceLayers((prev) =>
                      prev.map((l) =>
                        l.id === id && (l.type === 'image' || l.type === 'pdf')
                          ? { ...l, transform }
                          : l
                      )
                    )
                  }
                  onRecenterOverlayOnMap={handleRecenterOverlay}
                  onStartAdjustOverlay={(id) => {
                    setSelectedOverlayId(id);
                    setCleanCourseSelected(false);
                    setAppendWaypoints(false);
                    setTwoPointAlign(null);
                    setMode('adjust-overlay');
                  }}
                  onStartTwoPointAlign={(id) => handleStartTwoPointAlign(id)}
                  onTriggerUploadGpx={() => gpxInputRef.current?.click()}
                  onTriggerUploadImage={() => imgInputRef.current?.click()}
                  onTriggerUploadPdf={() => pdfInputRef.current?.click()}
                  busyLayerId={busyLayerId}
                  posterRoutes={posterRouteSummaries}
                  dbRoutes={dbRouteSummaries}
                  loadingTerrainkRouteId={loadingTerrainkRouteId}
                  onLoadPosterRoute={handleLoadPosterRoute}
                  onLoadDbRoute={handleLoadDbRoute}
                />
              ) : (
                <TraceExportTab
                  routingProfile={routingProfile}
                  onRoutingProfileChange={setRoutingProfile}
                  onResnapCourse={handleResnapCourse}
                  isResnapping={isResnapping}
                  referenceLayers={referenceLayers}
                  busyLayerId={busyLayerId}
                  onAutoTraceGpx={handleAutoTraceGpx}
                  onAutoTraceRaster={handleAutoTraceRaster}
                  isDraftFromVision={Boolean(currentCourse.isDraftFromVision)}
                  draftNote={currentCourse.draftNote}
                  onDismissDraftFlag={() =>
                    patchCurrentCourse((cur) => ({
                      ...cur,
                      isDraftFromVision: false,
                    }))
                  }
                  toleranceMeters={toleranceMeters}
                  onToleranceChange={setToleranceMeters}
                  showSimplifiedVertices={showSimplifiedVertices}
                  onShowSimplifiedVerticesChange={setShowSimplifiedVertices}
                  controlWaypointCount={currentCourse.waypoints.length}
                  rawRoutedPointCount={rawRoutedPoints.length}
                  simplifiedPointCount={simplifiedPoints.length}
                  totalDistanceMeters={totalDistanceMeters}
                  elevation={elevationSummary}
                  onFetchElevation={handleFetchElevation}
                  exportOptions={exportOptions}
                  onExportOptionsChange={setExportOptions}
                  onDownloadGpx={handleRequestDownloadGpx}
                  onAddToPosterMap={handleRequestAddToPosterMap}
                  onSaveToDb={handleRequestSaveToDb}
                  isSavingToDb={isSavingToDb}
                  previewXml={gpxXml}
                />
              )}
            </div>
          </aside>
        )}

        {/* Full-Height Interactive Leaflet Map Canvas */}
        <main className="relative min-w-0 flex-1">
          <MapCanvas
            mode={mode}
            onModeChange={handleModeChange}
            routingProfile={routingProfile}
            appendWaypoints={appendWaypoints}
            onToggleAppendWaypoints={() => setAppendWaypoints((v) => !v)}
            osmVisible={osmVisible}
            osmOpacity={osmOpacity}
            cleanCourseVisible={cleanCourseVisible}
            cleanCourseOpacity={cleanCourseOpacity}
            cleanCourseLocked={cleanCourseLocked}
            waypoints={currentCourse.waypoints}
            segments={currentCourse.segments}
            simplifiedPoints={simplifiedPoints}
            elevationValues={elevationSummary.values}
            showSimplifiedVertices={showSimplifiedVertices}
            distanceMarkers={exportOptions.distanceMarkers}
            referenceLayers={referenceLayers}
            selectedOverlayId={selectedOverlayId}
            onSelectOverlay={handleSelectReferenceOverlay}
            onUpdateOverlayTransform={(id, transform) =>
              setReferenceLayers((prev) =>
                prev.map((l) =>
                  l.id === id && (l.type === 'image' || l.type === 'pdf')
                    ? { ...l, transform }
                    : l
                )
              )
            }
            onAppendWaypoint={handleAppendWaypoint}
            onMoveWaypoint={handleMoveWaypoint}
            onInsertWaypointOnSegment={handleInsertWaypointOnSegment}
            onToggleSegmentMode={handleToggleSegmentMode}
            onDeleteWaypoint={handleDeleteWaypoint}
            onMarkOutAndBackFromWaypoint={(wpId) => {
              const idx = currentCourse.waypoints.findIndex((w) => w.id === wpId);
              if (idx > 0) handleCreateOutAndBackFromIndex(idx);
            }}
            twoPointAlign={twoPointAlign}
            onTwoPointMapClick={handleTwoPointMapClick}
            onDragAlignPin={handleDragAlignPin}
            onSelectAlignStep={(step) =>
              setTwoPointAlign((prev) => (prev ? { ...prev, activeStep: step } : null))
            }
            onChangeAlignDimOverride={(overlayDimOverride) =>
              setTwoPointAlign((prev) => (prev ? { ...prev, overlayDimOverride } : null))
            }
            onStepBackTwoPointAlign={handleStepBackTwoPointAlign}
            onResetTwoPointAlign={() =>
              setTwoPointAlign((prev) =>
                prev
                  ? {
                      ...prev,
                      activeStep: 'osmA',
                      overlayDimOverride: 'auto',
                      imgPt1: null,
                      imgPt2: null,
                      mapPt1: null,
                      mapPt2: null,
                    }
                  : null
              )
            }
            onApplyTwoPointAlign={handleApplyTwoPointAlign}
            onCancelTwoPointAlign={() => {
              setTwoPointAlign(null);
              setMode('view');
            }}
            fitRequest={fitRequest}
            onMapReady={(map) => {
              mapRef.current = map;
            }}
            apiBusyText={apiBusyText}
            apiNotice={apiNotice}
            onDismissNotice={() => setApiNotice(null)}
            showEmptyHelper={showEmptyHelper}
            onDismissEmptyHelper={() => setShowEmptyHelper(false)}
            onTriggerUploadGpx={() => gpxInputRef.current?.click()}
            onTriggerUploadImage={() => imgInputRef.current?.click()}
            onTriggerUploadPdf={() => pdfInputRef.current?.click()}
            onStartDrawing={() => {
              setShowEmptyHelper(false);
              setCleanCourseLocked(false);
              setCleanCourseSelected(true);
              setSelectedOverlayId(null);
              setTwoPointAlign(null);
              setMode('edit-course');
              setAppendWaypoints(true);
            }}
          />
        </main>
      </div>

      {/* Multi-Page PDF Picker Modal */}
      {pdfSession && (
        <PdfPagePickerModal
          session={pdfSession}
          rendering={pdfRendering}
          onSelectPage={handleConfirmPdfPage}
          onCancel={() => setPdfSession(null)}
        />
      )}

      {/* Save / Export Name & Filename Prompt Modal */}
      {pendingExportAction && (
        <SaveExportRouteModal
          action={pendingExportAction}
          initialName={courseName}
          initialFilename={exportFilename}
          existingDbFilenames={dbGpxRoutes.map((rec) => rec.filename)}
          pointCount={simplifiedPoints.length}
          submitting={isSavingToDb}
          onConfirm={handleConfirmExportAction}
          onCancel={() => {
            if (!isSavingToDb) setPendingExportAction(null);
          }}
        />
      )}
    </div>
  );
}
