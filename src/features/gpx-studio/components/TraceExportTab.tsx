import React, { useState } from 'react';
import {
  AlertTriangle,
  Bike,
  Car,
  CheckCircle2,
  Code2,
  Database,
  Download,
  Footprints,
  Loader2,
  Map as MapIcon,
  Mountain,
  RefreshCw,
  Route,
  Wand2,
  Waypoints,
} from 'lucide-react';
import type {
  ElevationSummary,
  ExportOptions,
  ReferenceLayer,
  RoutingProfile,
} from '../types/studio';
import { metersToFeet, metersToKm, metersToMiles } from '../lib/geo';
import { profileLabel } from '../lib/routing';

interface TraceExportTabProps {
  routingProfile: RoutingProfile;
  onRoutingProfileChange: (p: RoutingProfile) => void;
  onResnapCourse: () => void;
  isResnapping: boolean;
  referenceLayers: ReferenceLayer[];
  busyLayerId: string | null;
  onAutoTraceGpx: (id: string) => void;
  onAutoTraceRaster: (id: string) => void;
  isDraftFromVision: boolean;
  draftNote?: string;
  onDismissDraftFlag: () => void;
  toleranceMeters: number;
  onToleranceChange: (m: number) => void;
  showSimplifiedVertices: boolean;
  onShowSimplifiedVerticesChange: (v: boolean) => void;
  controlWaypointCount: number;
  rawRoutedPointCount: number;
  simplifiedPointCount: number;
  totalDistanceMeters: number;
  elevation: ElevationSummary;
  onFetchElevation: (forceRefresh: boolean) => void;
  exportOptions: ExportOptions;
  onExportOptionsChange: (next: ExportOptions) => void;
  onDownloadGpx: () => void;
  onAddToPosterMap: () => void;
  onSaveToDb: () => void;
  isSavingToDb?: boolean;
  previewXml: string;
}

export const TraceExportTab: React.FC<TraceExportTabProps> = ({
  routingProfile,
  onRoutingProfileChange,
  onResnapCourse,
  isResnapping,
  referenceLayers,
  busyLayerId,
  onAutoTraceGpx,
  onAutoTraceRaster,
  isDraftFromVision,
  draftNote,
  onDismissDraftFlag,
  toleranceMeters,
  onToleranceChange,
  showSimplifiedVertices,
  onShowSimplifiedVerticesChange,
  controlWaypointCount,
  rawRoutedPointCount,
  simplifiedPointCount,
  totalDistanceMeters,
  elevation,
  onFetchElevation,
  exportOptions,
  onExportOptionsChange,
  onDownloadGpx,
  onAddToPosterMap,
  onSaveToDb,
  isSavingToDb = false,
  previewXml,
}) => {
  const [showXml, setShowXml] = useState(false);

  const reductionPct =
    rawRoutedPointCount > 0
      ? Math.max(0, Math.round((1 - simplifiedPointCount / rawRoutedPointCount) * 100))
      : 0;

  const validElevations = elevation.values.filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );

  return (
    <div className="space-y-5 p-3.5">
      {/* Draft Warning when traced from Image / PDF */}
      {isDraftFromVision && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
          <div className="flex items-start justify-between gap-2">
            <div className="font-semibold">AI Draft Route — Review Required</div>
            <button
              type="button"
              onClick={onDismissDraftFlag}
              className="text-[11px] font-medium text-amber-800 underline"
            >
              Mark reviewed
            </button>
          </div>
          <p className="mt-1 leading-relaxed text-amber-800">
            {draftNote ||
              'Generated from an image/PDF overlay. Verify turns against OpenStreetMap and drag waypoints where needed.'}
          </p>
        </div>
      )}

      {/* 0. Snap / Routing Profile (Rule-Free Street Snap + Foot / Bike / Car) & Re-Snap Course */}
      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-900">Street Snap &amp; Routing</span>
          <span className="text-[11px] text-slate-500">
            {routingProfile === 'street-snap' ? 'No traffic rules' : 'Detour guard active'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1 rounded-md border border-slate-200 bg-slate-50 p-1">
          {(
            [
              { id: 'street-snap', label: 'Street Snap', Icon: Waypoints },
              { id: 'foot', label: 'OSM Foot', Icon: Footprints },
              { id: 'bike', label: 'OSM Bike', Icon: Bike },
              { id: 'car', label: 'OSM Car', Icon: Car },
            ] as const
          ).map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => onRoutingProfileChange(id)}
              className={`inline-flex items-center justify-center gap-1.5 rounded px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                routingProfile === id
                  ? 'bg-white text-slate-900 shadow-2xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${routingProfile === id && id === 'street-snap' ? 'text-blue-700' : ''}`} />
              {label}
            </button>
          ))}
        </div>

        <p className="mt-1.5 text-[11px] leading-snug text-slate-500">
          {routingProfile === 'street-snap'
            ? 'Follows OSM streets, park paths, trails, footways, sidewalks, and park drives directly—ignoring one-way signs and traffic rules while favoring main streets unless you click right on a trail.'
            : routingProfile === 'foot'
              ? 'OSM pedestrian router — obeys footpaths and crossings; wild detours auto-fallback to freehand.'
              : routingProfile === 'bike'
                ? 'OSM cycling router — favors bike lanes, paths, and residential streets.'
                : 'OSM driving router — obeys car traffic rules and one-way streets.'}
        </p>

        {controlWaypointCount >= 2 && (
          <button
            type="button"
            disabled={isResnapping || Boolean(busyLayerId)}
            onClick={onResnapCourse}
            className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-45"
          >
            {isResnapping ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-700" />
            ) : (
              <Route className="h-3.5 w-3.5 text-blue-700" />
            )}
            {isResnapping
              ? `Re-snapping via ${profileLabel(routingProfile)}...`
              : `Re-Snap Course (${profileLabel(routingProfile)})`}
          </button>
        )}
      </div>

      {/* 1. Auto-Trace Quick Triggers */}
      <div className="border-t border-slate-200 pt-4">
        <div className="mb-1.5 text-xs font-semibold text-slate-900">Auto-Trace Reference</div>
        {referenceLayers.length === 0 ? (
          <p className="text-xs text-slate-500">
            Upload a messy GPX, image, or PDF in the Layers tab to auto-trace onto OpenStreetMap roads.
          </p>
        ) : (
          <div className="space-y-1.5">
            {referenceLayers.map((layer) => {
              const isBusy = busyLayerId === layer.id;
              return (
                <div
                  key={layer.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-slate-800">{layer.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {layer.type === 'gpx'
                        ? routingProfile === 'street-snap'
                          ? 'Rule-Free Street Snap'
                          : `${profileLabel(routingProfile)} Match`
                        : `Vision + Nominatim + ${profileLabel(routingProfile)}`}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(busyLayerId) || isResnapping}
                    onClick={() =>
                      layer.type === 'gpx'
                        ? onAutoTraceGpx(layer.id)
                        : onAutoTraceRaster(layer.id)
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-45 whitespace-nowrap"
                  >
                    {isBusy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Wand2 className="h-3 w-3" />
                    )}
                    Auto-Trace
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. Douglas-Peucker Simplification */}
      <div className="border-t border-slate-200 pt-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-900">Geometry Simplification</span>
          <span className="font-mono text-xs font-semibold tabular-nums text-blue-700">
            {toleranceMeters.toFixed(1)} m
          </span>
        </div>
        <p className="mt-0.5 text-[11px] text-slate-500">
          Douglas-Peucker tolerance keeps straight blocks minimal while hugging street curves.
        </p>

        <input
          type="range"
          min={0}
          max={25}
          step={0.5}
          value={toleranceMeters}
          onChange={(e) => onToleranceChange(Number(e.target.value))}
          className="mt-2.5 h-1.5 w-full cursor-pointer accent-blue-700"
        />
        <div className="mt-0.5 flex justify-between font-mono text-[10px] tabular-nums text-slate-400">
          <span>0 m (raw)</span>
          <span>4 m (default)</span>
          <span>25 m</span>
        </div>

        {/* 3-Column Point Count Comparison */}
        <div className="mt-3 grid grid-cols-3 divide-x divide-slate-200 rounded-md border border-slate-200 bg-slate-50 py-2 text-center">
          <div className="px-1">
            <div className="font-mono text-sm font-semibold tabular-nums text-slate-900">
              {controlWaypointCount}
            </div>
            <div className="text-[10px] text-slate-500">Control Pins</div>
          </div>
          <div className="px-1">
            <div className="font-mono text-sm font-semibold tabular-nums text-slate-900">
              {rawRoutedPointCount.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-500">Raw Routed</div>
          </div>
          <div className="px-1">
            <div className="font-mono text-sm font-semibold tabular-nums text-blue-700">
              {simplifiedPointCount.toLocaleString()}
            </div>
            <div className="text-[10px] text-slate-500">
              Export {reductionPct > 0 ? `(-${reductionPct}%)` : ''}
            </div>
          </div>
        </div>

        <label className="mt-3 flex cursor-pointer items-center justify-between gap-2 text-xs text-slate-700">
          <span>Preview exported vertices on map</span>
          <input
            type="checkbox"
            checked={showSimplifiedVertices}
            onChange={(e) => onShowSimplifiedVerticesChange(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
          />
        </label>
      </div>

      {/* 3. Elevation Lookup (Open-Meteo) */}
      <div className="border-t border-slate-200 pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Mountain className="h-3.5 w-3.5 text-slate-700" />
            <span className="text-xs font-semibold text-slate-900">Elevation (Open-Meteo)</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={simplifiedPointCount < 2 || elevation.status === 'fetching'}
              onClick={() => onFetchElevation(false)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-45"
            >
              {elevation.status === 'fetching' ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Mountain className="h-3 w-3" />
              )}
              Fetch
            </button>
            {elevation.populatedCount > 0 && (
              <button
                type="button"
                disabled={simplifiedPointCount < 2 || elevation.status === 'fetching'}
                onClick={() => onFetchElevation(true)}
                className="inline-flex items-center rounded-md border border-slate-200 bg-white p-1 text-slate-500 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-45"
                title="Force refresh elevation cache"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        <div className="mt-2 text-xs text-slate-600">
          {elevation.status === 'fetching' && (
            <span className="text-blue-700">Fetching elevation chunks from Open-Meteo...</span>
          )}
          {elevation.status === 'error' && (
            <div className="flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                {elevation.lastError || 'Elevation lookup failed.'} You can retry or export GPX without &lt;ele&gt; tags.
              </span>
            </div>
          )}
          {elevation.status !== 'fetching' && elevation.populatedCount > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-600">
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                  <CheckCircle2 className="h-3 w-3" />
                  {elevation.populatedCount}/{elevation.totalCount} pts populated
                </span>
                {elevation.minMeters !== null && elevation.maxMeters !== null && (
                  <span className="font-mono tabular-nums text-slate-500">
                    {Math.round(elevation.minMeters)}–{Math.round(elevation.maxMeters)} m
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
                <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5">
                  <div className="text-[10px] font-sans text-slate-500">Elevation Gain</div>
                  <div className="font-semibold text-slate-900">
                    +{Math.round(metersToFeet(elevation.gainMeters)).toLocaleString()} ft · +
                    {Math.round(elevation.gainMeters)} m
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5">
                  <div className="text-[10px] font-sans text-slate-500">Elevation Loss</div>
                  <div className="font-semibold text-slate-900">
                    -{Math.round(metersToFeet(elevation.lossMeters)).toLocaleString()} ft · -
                    {Math.round(elevation.lossMeters)} m
                  </div>
                </div>
              </div>

              {/* Compact SVG Elevation Sparkline */}
              {validElevations.length >= 2 && (
                <ElevationSparkline values={validElevations} />
              )}
            </div>
          )}
          {elevation.status === 'idle' && elevation.populatedCount === 0 && (
            <p className="text-[11px] text-slate-500">
              Click Fetch to populate &lt;ele&gt; values in chunks of up to 100 coordinates.
            </p>
          )}
        </div>
      </div>

      {/* 4. GPX 1.1 Export Options & Preview */}
      <div className="border-t border-slate-200 pt-4 space-y-3">
        <div className="text-xs font-semibold text-slate-900">GPX 1.1 Export Settings</div>

        <div>
          <label className="block text-[11px] text-slate-600 mb-1" htmlFor="gpx-desc">
            Metadata Description
          </label>
          <input
            id="gpx-desc"
            type="text"
            value={exportOptions.description}
            onChange={(e) =>
              onExportOptionsChange({ ...exportOptions, description: e.target.value })
            }
            placeholder="Road-snapped marathon course for QGIS"
            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="space-y-2 text-xs text-slate-700">
          <label className="flex cursor-pointer items-center justify-between gap-2">
            <span>Include &lt;ele&gt; elevation tags</span>
            <input
              type="checkbox"
              checked={exportOptions.includeElevation}
              onChange={(e) =>
                onExportOptionsChange({
                  ...exportOptions,
                  includeElevation: e.target.checked,
                })
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
          </label>

          <label className="flex cursor-pointer items-center justify-between gap-2">
            <span>Include Start &amp; Finish &lt;wpt&gt;</span>
            <input
              type="checkbox"
              checked={exportOptions.includeStartFinishWpts}
              onChange={(e) =>
                onExportOptionsChange({
                  ...exportOptions,
                  includeStartFinishWpts: e.target.checked,
                })
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
          </label>

          <div className="flex items-center justify-between gap-2">
            <span>Distance marker &lt;wpt&gt;</span>
            <div className="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
              {(['none', 'miles', 'km'] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() =>
                    onExportOptionsChange({ ...exportOptions, distanceMarkers: opt })
                  }
                  className={`rounded px-2 py-0.5 font-medium transition-colors ${
                    exportOptions.distanceMarkers === opt
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {opt === 'none' ? 'Off' : opt === 'miles' ? 'Miles' : 'KM'}
                </button>
              ))}
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-2">
            <span className="text-slate-600">Add &lt;time&gt; on &lt;trkpt&gt; (off for QGIS)</span>
            <input
              type="checkbox"
              checked={exportOptions.includeTimestamps}
              onChange={(e) =>
                onExportOptionsChange({
                  ...exportOptions,
                  includeTimestamps: e.target.checked,
                })
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
          </label>
        </div>

        {/* Inline Export Summary */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Distance</span>
            <span className="font-mono font-semibold tabular-nums text-slate-900">
              {metersToMiles(totalDistanceMeters).toFixed(2)} mi ·{' '}
              {metersToKm(totalDistanceMeters).toFixed(2)} km
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Elevation Gain / Loss</span>
            <span className="font-mono tabular-nums text-slate-800">
              {elevation.populatedCount > 0
                ? `+${Math.round(metersToFeet(elevation.gainMeters))} / -${Math.round(metersToFeet(elevation.lossMeters))} ft`
                : 'Not fetched'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Export Track Points</span>
            <span className="font-mono font-semibold tabular-nums text-slate-900">
              {simplifiedPointCount.toLocaleString()}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-500">Elevation Data</span>
            <span className="font-medium text-slate-700">
              {exportOptions.includeElevation && elevation.populatedCount > 0
                ? `Populated (${elevation.populatedCount}/${elevation.totalCount})`
                : exportOptions.includeElevation
                  ? 'Pending fetch'
                  : 'Excluded'}
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={simplifiedPointCount < 2}
              onClick={onAddToPosterMap}
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <MapIcon className="h-3.5 w-3.5" />
              Add to Map
            </button>
            <button
              type="button"
              disabled={simplifiedPointCount < 2 || isSavingToDb}
              onClick={onSaveToDb}
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isSavingToDb ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Database className="h-3.5 w-3.5" />
              )}
              Save to DB
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={simplifiedPointCount < 2}
              onClick={onDownloadGpx}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" />
              Download GPX 1.1
            </button>
            <button
              type="button"
              disabled={simplifiedPointCount < 2}
              onClick={() => setShowXml((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
              title="Inspect GPX 1.1 XML output"
            >
              <Code2 className="h-3.5 w-3.5" />
              XML
            </button>
          </div>
        </div>

        {showXml && simplifiedPointCount >= 2 && (
          <pre className="studio-scroll max-h-48 overflow-auto rounded-md border border-slate-200 bg-slate-900 p-2.5 font-mono text-[10px] leading-relaxed text-slate-100">
            {previewXml.slice(0, 4500)}
            {previewXml.length > 4500 ? '\n... (truncated preview)' : ''}
          </pre>
        )}
      </div>
    </div>
  );
};

const ElevationSparkline: React.FC<{ values: number[] }> = ({ values }) => {
  const width = 260;
  const height = 54;
  const pad = 4;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);

  const pts = values.map((v, i) => {
    const x = pad + (i / Math.max(1, values.length - 1)) * (width - pad * 2);
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const areaPoints = `${pad},${height - pad} ${pts.join(' ')} ${width - pad},${height - pad}`;

  return (
    <div className="overflow-hidden rounded border border-slate-200 bg-white px-1 py-1">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-12 w-full"
        preserveAspectRatio="none"
        aria-label="Course elevation profile"
      >
        <polygon points={areaPoints} fill="rgba(29, 78, 216, 0.12)" />
        <polyline
          points={pts.join(' ')}
          fill="none"
          stroke="#1d4ed8"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
};
