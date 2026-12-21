import React, { useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Crosshair,
  Database,
  Eye,
  EyeOff,
  FileImage,
  FileText,
  Focus,
  Loader2,
  Lock,
  Map as MapIcon,
  MapPin,
  MapPinPlus,
  Move,
  Pencil,
  Route,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  Wand2,
} from 'lucide-react';
import type {
  ControlWaypoint,
  MessyGpxLayer,
  OverlayTransform,
  RasterOverlayLayer,
  ReferenceLayer,
  RouteSegment,
  RoutingProfile,
} from '../types/studio';
import { metersToKm, metersToMiles } from '../lib/geo';
import { profileLabel } from '../lib/routing';

interface LayersTabProps {
  osmVisible: boolean;
  osmOpacity: number;
  onOsmVisibleChange: (v: boolean) => void;
  onOsmOpacityChange: (o: number) => void;
  cleanCourseVisible: boolean;
  cleanCourseOpacity: number;
  cleanCourseLocked: boolean;
  cleanCourseSelected: boolean;
  isEditingCourse: boolean;
  appendWaypoints: boolean;
  onSelectCleanCourse: () => void;
  onToggleAppendWaypoints: () => void;
  onCleanCourseVisibleChange: (v: boolean) => void;
  onCleanCourseOpacityChange: (o: number) => void;
  onCleanCourseLockedChange: (l: boolean) => void;
  waypoints: ControlWaypoint[];
  segments: RouteSegment[];
  onReverseRoute: () => void;
  onAppendOutAndBack: () => void;
  routingProfile: RoutingProfile;
  onResnapCourse: () => void;
  isResnapping: boolean;
  onClearCourse: () => void;
  onToggleSegmentMode: (segIdx: number) => void;
  onDeleteWaypoint: (id: string) => void;
  referenceLayers: ReferenceLayer[];
  selectedOverlayId: string | null;
  onSelectOverlay: (id: string | null) => void;
  onToggleLayerVisible: (id: string) => void;
  onChangeLayerOpacity: (id: string, opacity: number) => void;
  onToggleLayerLocked: (id: string) => void;
  onDeleteLayer: (id: string) => void;
  onFitLayer: (id: string) => void;
  onAutoTraceGpx: (id: string) => void;
  onAiRoughPlace: (id: string) => void;
  onAutoTraceRaster: (id: string) => void;
  onUpdateOverlayTransform: (id: string, transform: OverlayTransform) => void;
  onRecenterOverlayOnMap: (id: string) => void;
  onStartAdjustOverlay: (id: string) => void;
  onStartTwoPointAlign: (id: string) => void;
  onTriggerUploadGpx: () => void;
  onTriggerUploadImage: () => void;
  onTriggerUploadPdf: () => void;
  busyLayerId: string | null;
  posterRoutes: Array<{ id: string; label: string; pointCount: number }>;
  dbRoutes: Array<{
    id: string;
    name: string;
    filename: string;
    distanceMeters: number;
    pointCount: number;
  }>;
  loadingTerrainkRouteId: string | null;
  onLoadPosterRoute: (routeId: string, autoTrace: boolean) => void;
  onLoadDbRoute: (
    record: { id: string; name: string; filename: string },
    autoTrace: boolean
  ) => void;
}

export const LayersTab: React.FC<LayersTabProps> = ({
  osmVisible,
  osmOpacity,
  onOsmVisibleChange,
  onOsmOpacityChange,
  cleanCourseVisible,
  cleanCourseOpacity,
  cleanCourseLocked,
  cleanCourseSelected,
  isEditingCourse,
  appendWaypoints,
  onSelectCleanCourse,
  onToggleAppendWaypoints,
  onCleanCourseVisibleChange,
  onCleanCourseOpacityChange,
  onCleanCourseLockedChange,
  waypoints,
  segments,
  onReverseRoute,
  onAppendOutAndBack,
  routingProfile,
  onResnapCourse,
  isResnapping,
  onClearCourse,
  onToggleSegmentMode,
  onDeleteWaypoint,
  referenceLayers,
  selectedOverlayId,
  onSelectOverlay,
  onToggleLayerVisible,
  onChangeLayerOpacity,
  onToggleLayerLocked,
  onDeleteLayer,
  onFitLayer,
  onAutoTraceGpx,
  onAiRoughPlace,
  onAutoTraceRaster,
  onUpdateOverlayTransform,
  onRecenterOverlayOnMap,
  onStartAdjustOverlay,
  onStartTwoPointAlign,
  onTriggerUploadGpx,
  onTriggerUploadImage,
  onTriggerUploadPdf,
  busyLayerId,
  posterRoutes,
  dbRoutes,
  loadingTerrainkRouteId,
  onLoadPosterRoute,
  onLoadDbRoute,
}) => {
  const [showWaypointsList, setShowWaypointsList] = useState(false);
  const [expandedAdjustIds, setExpandedAdjustIds] = useState<Record<string, boolean>>({});
  const [terrainkOpen, setTerrainkOpen] = useState(posterRoutes.length > 0);
  const [terrainkSource, setTerrainkSource] = useState<'poster' | 'db'>(
    posterRoutes.length > 0 ? 'poster' : 'db'
  );
  const [dbQuery, setDbQuery] = useState('');

  const filteredDbRoutes = dbQuery.trim()
    ? dbRoutes.filter((r) => {
        const q = dbQuery.trim().toLowerCase();
        return (
          r.name.toLowerCase().includes(q) ||
          r.filename.toLowerCase().includes(q)
        );
      })
    : dbRoutes;

  const toggleAdjustExpand = (id: string) => {
    setExpandedAdjustIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-5 p-3.5">
      {/* Quick Upload Buttons */}
      <div>
        <div className="mb-2 text-xs font-semibold text-slate-800">Add reference layer</div>
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={onTriggerUploadGpx}
            className="flex flex-col items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-2 text-[11px] font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/50 hover:text-slate-900"
          >
            <Upload className="h-3.5 w-3.5 text-orange-600" />
            <span>GPX</span>
          </button>
          <button
            type="button"
            onClick={onTriggerUploadImage}
            className="flex flex-col items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-2 text-[11px] font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/50 hover:text-slate-900"
          >
            <FileImage className="h-3.5 w-3.5 text-blue-700" />
            <span>Image</span>
          </button>
          <button
            type="button"
            onClick={onTriggerUploadPdf}
            className="flex flex-col items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-2 text-[11px] font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/50 hover:text-slate-900"
          >
            <FileText className="h-3.5 w-3.5 text-emerald-700" />
            <span>PDF</span>
          </button>
        </div>

        {/* Open Existing Route from Active Poster Map or GPX Database */}
        <div className="mt-2.5 rounded-lg border border-slate-200 bg-slate-50/70">
          <button
            type="button"
            onClick={() => setTerrainkOpen((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs font-semibold text-slate-800 hover:text-slate-950"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <Database className="h-3.5 w-3.5 shrink-0 text-blue-700" />
              <span className="truncate">Open from Map or GPX DB</span>
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 shrink-0">
              {posterRoutes.length + dbRoutes.length}
              {terrainkOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </span>
          </button>

          {terrainkOpen && (
            <div className="border-t border-slate-200 p-2 space-y-2">
              <div className="grid grid-cols-2 gap-1 rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setTerrainkSource('poster')}
                  className={`inline-flex items-center justify-center gap-1 rounded px-2 py-1 font-medium transition-colors ${
                    terrainkSource === 'poster'
                      ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <MapIcon className="h-3 w-3" />
                  <span>Poster ({posterRoutes.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTerrainkSource('db')}
                  className={`inline-flex items-center justify-center gap-1 rounded px-2 py-1 font-medium transition-colors ${
                    terrainkSource === 'db'
                      ? 'bg-blue-50 text-blue-800 ring-1 ring-blue-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Database className="h-3 w-3" />
                  <span>GPX DB ({dbRoutes.length})</span>
                </button>
              </div>

              {terrainkSource === 'poster' ? (
                posterRoutes.length === 0 ? (
                  <p className="px-1 py-2 text-center text-[11px] text-slate-500">
                    No routes on the active poster map yet.
                  </p>
                ) : (
                  <div className="studio-scroll max-h-40 space-y-1.5 overflow-y-auto pr-0.5">
                    {posterRoutes.map((route) => {
                      const isLoading = loadingTerrainkRouteId === `poster:${route.id}`;
                      return (
                        <div
                          key={route.id}
                          className="rounded-md border border-slate-200 bg-white p-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-slate-900" title={route.label}>
                              {route.label}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] text-slate-400">
                              {route.pointCount.toLocaleString()} pts
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={Boolean(loadingTerrainkRouteId) || Boolean(busyLayerId)}
                              onClick={() => onLoadPosterRoute(route.id, false)}
                              className="flex-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-45"
                            >
                              Reference
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(loadingTerrainkRouteId) || Boolean(busyLayerId)}
                              onClick={() => onLoadPosterRoute(route.id, true)}
                              className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-blue-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-800 disabled:opacity-45"
                            >
                              {isLoading ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Wand2 className="h-3 w-3" />
                              )}
                              <span>Load &amp; Edit</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : (
                <div className="space-y-1.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={dbQuery}
                      onChange={(e) => setDbQuery(e.target.value)}
                      placeholder="Search GPX database..."
                      className="h-7 w-full rounded-md border border-slate-200 bg-white pl-7 pr-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  {filteredDbRoutes.length === 0 ? (
                    <p className="px-1 py-2 text-center text-[11px] text-slate-500">
                      {dbRoutes.length === 0
                        ? 'No saved GPX routes in database yet.'
                        : 'No matching GPX routes.'}
                    </p>
                  ) : (
                    <div className="studio-scroll max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
                      {filteredDbRoutes.map((rec) => {
                        const isLoading = loadingTerrainkRouteId === `db:${rec.id}`;
                        return (
                          <div
                            key={rec.id}
                            className="rounded-md border border-slate-200 bg-white p-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-medium text-slate-900" title={rec.name}>
                                {rec.name}
                              </span>
                              <span className="shrink-0 font-mono text-[10px] text-slate-500">
                                {metersToMiles(rec.distanceMeters).toFixed(1)} mi
                              </span>
                            </div>
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={Boolean(loadingTerrainkRouteId) || Boolean(busyLayerId)}
                                onClick={() => onLoadDbRoute(rec, false)}
                                className="flex-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-45"
                              >
                                Reference
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(loadingTerrainkRouteId) || Boolean(busyLayerId)}
                                onClick={() => onLoadDbRoute(rec, true)}
                                className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-blue-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-800 disabled:opacity-45"
                              >
                                {isLoading ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Wand2 className="h-3 w-3" />
                                )}
                                <span>Load &amp; Edit</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Clean Course Layer */}
      <div className="border-t border-slate-200 pt-4">
        <div
          role="button"
          tabIndex={0}
          onClick={onSelectCleanCourse}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelectCleanCourse();
            }
          }}
          className={`cursor-pointer rounded-lg border p-2.5 transition-colors ${
            isEditingCourse
              ? 'border-blue-500 bg-blue-50/35 ring-1 ring-blue-500/20'
              : cleanCourseSelected
                ? cleanCourseLocked
                  ? 'border-amber-400 bg-amber-50/30'
                  : 'border-blue-400 bg-blue-50/20'
                : 'border-slate-200 bg-white hover:border-slate-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-blue-700" />
              <span className="truncate text-xs font-semibold text-slate-900">Clean Course</span>
            </div>
            <div
              className="flex items-center gap-0.5 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => onCleanCourseVisibleChange(!cleanCourseVisible)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                title={cleanCourseVisible ? 'Hide Clean Course' : 'Show Clean Course'}
              >
                {cleanCourseVisible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => onCleanCourseLockedChange(!cleanCourseLocked)}
                className={`rounded p-1 hover:bg-slate-100 ${
                  cleanCourseLocked ? 'text-amber-700' : 'text-slate-500 hover:text-slate-900'
                }`}
                title={cleanCourseLocked ? 'Unlock Clean Course' : 'Lock Clean Course'}
              >
                {cleanCourseLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              </button>
              <button
                type="button"
                disabled={waypoints.length === 0 || cleanCourseLocked}
                onClick={onClearCourse}
                className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-35"
                title={
                  cleanCourseLocked
                    ? 'Unlock Clean Course to clear waypoints'
                    : 'Clear Clean Course waypoints'
                }
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
            <div className="flex items-center gap-1.5">
              <span className="font-mono tabular-nums">{waypoints.length} pins</span>
              <span>·</span>
              <span className="font-mono tabular-nums">{segments.length} segs</span>
              <span>·</span>
              <span className="text-slate-600">{profileLabel(routingProfile)}</span>
            </div>
            {!isEditingCourse && !cleanCourseLocked && (
              <span className="text-[10px] font-medium text-blue-700">Click to edit</span>
            )}
          </div>

          {/* Contextual Edit / Locked Status Line */}
          {cleanCourseLocked && cleanCourseSelected && (
            <div className="mt-2 flex items-center gap-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
              <Lock className="h-3 w-3 shrink-0" />
              <span>Read-only while locked. Click the lock icon to edit.</span>
            </div>
          )}

          {isEditingCourse && !cleanCourseLocked && (
            <div
              className="mt-2 flex items-center justify-between gap-2 rounded border border-blue-200/80 bg-blue-50/70 px-2 py-1 text-[11px] text-blue-900"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Pencil className="h-3 w-3 shrink-0 text-blue-700" />
                <span className="truncate font-medium">
                  {waypoints.length === 0
                    ? 'Click map to start track'
                    : waypoints.length === 1 || appendWaypoints
                      ? 'Click map to append pins'
                      : 'Drag pins or click segments'}
                </span>
              </div>
              {waypoints.length >= 2 && (
                <button
                  type="button"
                  onClick={onToggleAppendWaypoints}
                  className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors whitespace-nowrap ${
                    appendWaypoints
                      ? 'bg-blue-700 text-white hover:bg-blue-800'
                      : 'border border-blue-300 bg-white text-blue-700 hover:bg-blue-50'
                  }`}
                  title={
                    appendWaypoints
                      ? 'Disable appending pins on empty map click'
                      : 'Enable appending pins on empty map click'
                  }
                >
                  <MapPinPlus className="h-2.5 w-2.5" />
                  Append {appendWaypoints ? 'On' : 'Off'}
                </button>
              )}
            </div>
          )}

          <div
            className="mt-2 flex items-center gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="w-12 text-[11px] text-slate-500">Opacity</span>
            <input
              type="range"
              min={0}
              max={100}
              value={cleanCourseOpacity}
              onChange={(e) => onCleanCourseOpacityChange(Number(e.target.value))}
              className="h-1.5 flex-1 cursor-pointer accent-blue-700"
            />
            <span className="w-8 text-right font-mono text-[11px] tabular-nums text-slate-600">
              {cleanCourseOpacity}%
            </span>
          </div>

          {waypoints.length >= 2 && (
            <div
              className="mt-2.5 flex flex-wrap items-center gap-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                disabled={cleanCourseLocked}
                onClick={onReverseRoute}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
              >
                <ArrowLeftRight className="h-3 w-3" />
                Reverse
              </button>
              <button
                type="button"
                disabled={cleanCourseLocked}
                onClick={onAppendOutAndBack}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
                title="Duplicate route in reverse back to Start"
              >
                <Undo2 className="h-3 w-3" />
                Out-and-Back
              </button>
              <button
                type="button"
                disabled={cleanCourseLocked || isResnapping || Boolean(busyLayerId)}
                onClick={onResnapCourse}
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-45 whitespace-nowrap"
                title={`Re-snap all pins and segments using ${profileLabel(routingProfile)}`}
              >
                <Route className="h-3 w-3" />
                Re-Snap
              </button>
              <button
                type="button"
                onClick={() => setShowWaypointsList((v) => !v)}
                className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap"
              >
                {showWaypointsList ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
                Segments
              </button>
            </div>
          )}

          {/* Expandable Waypoints & Segments Inspector */}
          {showWaypointsList && waypoints.length > 0 && (
            <div
              className="mt-2.5 max-h-52 space-y-1 overflow-y-auto rounded-md border border-slate-200 bg-slate-50/70 p-2 studio-scroll"
              onClick={(e) => e.stopPropagation()}
            >
              {waypoints.map((wp, idx) => {
                const outSeg = segments[idx];
                return (
                  <div key={wp.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-1 text-[11px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <MapPin className="h-3 w-3 shrink-0 text-slate-500" />
                        <span className="truncate font-medium text-slate-800">
                          {idx === 0
                            ? 'Start'
                            : idx === waypoints.length - 1 && waypoints.length > 1
                              ? 'Finish'
                              : wp.label || `Pin ${idx + 1}`}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={cleanCourseLocked}
                        onClick={() => onDeleteWaypoint(wp.id)}
                        className="rounded p-0.5 text-slate-400 hover:text-rose-700 disabled:opacity-35"
                        title="Delete waypoint"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    {outSeg && (
                      <div className="ml-4 flex items-center justify-between gap-2 border-l border-slate-200 pl-2 py-0.5 text-[10px] text-slate-500">
                        <span className="font-mono tabular-nums">
                          {metersToMiles(outSeg.distanceMeters).toFixed(2)} mi
                        </span>
                        <button
                          type="button"
                          disabled={cleanCourseLocked}
                          onClick={() => onToggleSegmentMode(idx)}
                          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors disabled:opacity-45 ${
                            outSeg.mode === 'road'
                              ? 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                              : 'bg-violet-50 text-violet-700 hover:bg-violet-100'
                          }`}
                        >
                          <Route className="h-2.5 w-2.5" />
                          {outSeg.mode === 'road' ? 'Road Snap' : 'Freehand'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Reference Layers (Multiple GPX, Image, PDF) */}
      <div className="border-t border-slate-200 pt-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-800">
            Reference layers ({referenceLayers.length})
          </span>
        </div>

        {referenceLayers.length === 0 ? (
          <p className="text-xs leading-relaxed text-slate-500">
            No reference files loaded yet. Upload one or more GPX tracks, map images, or PDF course sheets above.
          </p>
        ) : (
          <div className="space-y-3">
            {referenceLayers.map((layer) => {
              const isBusy = busyLayerId === layer.id;

              if (layer.type === 'gpx') {
                return (
                  <GpxLayerItem
                    key={layer.id}
                    layer={layer}
                    isBusy={isBusy}
                    onToggleVisible={() => onToggleLayerVisible(layer.id)}
                    onChangeOpacity={(o) => onChangeLayerOpacity(layer.id, o)}
                    onToggleLocked={() => onToggleLayerLocked(layer.id)}
                    onFit={() => onFitLayer(layer.id)}
                    onDelete={() => onDeleteLayer(layer.id)}
                    onAutoTrace={() => onAutoTraceGpx(layer.id)}
                  />
                );
              }

              return (
                <RasterLayerItem
                  key={layer.id}
                  layer={layer}
                  isBusy={isBusy}
                  isSelected={selectedOverlayId === layer.id}
                  adjustExpanded={Boolean(expandedAdjustIds[layer.id])}
                  onToggleAdjustExpand={() => toggleAdjustExpand(layer.id)}
                  onSelect={() => onSelectOverlay(layer.id)}
                  onToggleVisible={() => onToggleLayerVisible(layer.id)}
                  onChangeOpacity={(o) => onChangeLayerOpacity(layer.id, o)}
                  onToggleLocked={() => onToggleLayerLocked(layer.id)}
                  onFit={() => onFitLayer(layer.id)}
                  onDelete={() => onDeleteLayer(layer.id)}
                  onAiRoughPlace={() => onAiRoughPlace(layer.id)}
                  onAutoTraceRaster={() => onAutoTraceRaster(layer.id)}
                  onUpdateTransform={(t) => onUpdateOverlayTransform(layer.id, t)}
                  onRecenter={() => onRecenterOverlayOnMap(layer.id)}
                  onStartAdjust={() => onStartAdjustOverlay(layer.id)}
                  onStartTwoPointAlign={() => onStartTwoPointAlign(layer.id)}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* OpenStreetMap Baseline */}
      <div className="border-t border-slate-200 pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-xs border border-slate-400 bg-emerald-100" />
            <span className="text-xs font-semibold text-slate-900">OpenStreetMap Baseline</span>
          </div>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => onOsmVisibleChange(!osmVisible)}
              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              title={osmVisible ? 'Hide OSM tiles' : 'Show OSM tiles'}
            >
              {osmVisible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            </button>
            <span className="p-1 text-slate-300" title="Baseline tiles are always locked">
              <Lock className="h-3.5 w-3.5" />
            </span>
          </div>
        </div>
        <div className="mt-2 flex items-center gap-2">
          <span className="w-12 text-[11px] text-slate-500">Opacity</span>
          <input
            type="range"
            min={0}
            max={100}
            value={osmOpacity}
            onChange={(e) => onOsmOpacityChange(Number(e.target.value))}
            className="h-1.5 flex-1 cursor-pointer accent-slate-800"
          />
          <span className="w-8 text-right font-mono text-[11px] tabular-nums text-slate-600">
            {osmOpacity}%
          </span>
        </div>
      </div>
    </div>
  );
};

interface GpxLayerItemProps {
  layer: MessyGpxLayer;
  isBusy: boolean;
  onToggleVisible: () => void;
  onChangeOpacity: (o: number) => void;
  onToggleLocked: () => void;
  onFit: () => void;
  onDelete: () => void;
  onAutoTrace: () => void;
}

const GpxLayerItem: React.FC<GpxLayerItemProps> = ({
  layer,
  isBusy,
  onToggleVisible,
  onChangeOpacity,
  onToggleLocked,
  onFit,
  onDelete,
  onAutoTrace,
}) => {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: layer.color }}
            />
            <span className="truncate text-xs font-semibold text-slate-900">{layer.name}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
            <span>Messy GPX</span>
            <span>·</span>
            <span className="font-mono tabular-nums">{layer.points.length.toLocaleString()} pts</span>
            <span>·</span>
            <span className="font-mono tabular-nums">
              {metersToMiles(layer.rawDistanceMeters).toFixed(2)} mi ({metersToKm(layer.rawDistanceMeters).toFixed(1)} km)
            </span>
          </div>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onFit}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-900"
            title="Zoom to GPX bounds"
          >
            <Focus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleVisible}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            title={layer.visible ? 'Hide layer' : 'Show layer'}
          >
            {layer.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={onToggleLocked}
            className={`rounded p-1 hover:bg-slate-100 ${
              layer.locked ? 'text-amber-700' : 'text-slate-500 hover:text-slate-900'
            }`}
            title={layer.locked ? 'Unlock layer' : 'Lock layer'}
          >
            {layer.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
            title="Delete layer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {layer.startPoint && layer.endPoint && (
        <div className="mt-1.5 font-mono text-[10px] tabular-nums text-slate-400">
          Start {layer.startPoint.lat.toFixed(4)}, {layer.startPoint.lng.toFixed(4)} → End{' '}
          {layer.endPoint.lat.toFixed(4)}, {layer.endPoint.lng.toFixed(4)}
        </div>
      )}

      <div className="mt-2 flex items-center gap-2">
        <span className="w-12 text-[11px] text-slate-500">Opacity</span>
        <input
          type="range"
          min={0}
          max={100}
          value={layer.opacity}
          onChange={(e) => onChangeOpacity(Number(e.target.value))}
          className="h-1.5 flex-1 cursor-pointer accent-orange-600"
        />
        <span className="w-8 text-right font-mono text-[11px] tabular-nums text-slate-600">
          {layer.opacity}%
        </span>
      </div>

      <div className="mt-2.5 flex items-center gap-1.5">
        <button
          type="button"
          disabled={isBusy}
          onClick={onAutoTrace}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          <Wand2 className="h-3.5 w-3.5" />
          {isBusy ? 'Auto-Tracing...' : 'Auto-Trace GPX'}
        </button>
      </div>
    </div>
  );
};

interface RasterLayerItemProps {
  layer: RasterOverlayLayer;
  isBusy: boolean;
  isSelected: boolean;
  adjustExpanded: boolean;
  onToggleAdjustExpand: () => void;
  onSelect: () => void;
  onToggleVisible: () => void;
  onChangeOpacity: (o: number) => void;
  onToggleLocked: () => void;
  onFit: () => void;
  onDelete: () => void;
  onAiRoughPlace: () => void;
  onAutoTraceRaster: () => void;
  onUpdateTransform: (t: OverlayTransform) => void;
  onRecenter: () => void;
  onStartAdjust: () => void;
  onStartTwoPointAlign: () => void;
}

const RasterLayerItem: React.FC<RasterLayerItemProps> = ({
  layer,
  isBusy,
  isSelected,
  adjustExpanded,
  onToggleAdjustExpand,
  onSelect,
  onToggleVisible,
  onChangeOpacity,
  onToggleLocked,
  onFit,
  onDelete,
  onAiRoughPlace,
  onAutoTraceRaster,
  onUpdateTransform,
  onRecenter,
  onStartAdjust,
  onStartTwoPointAlign,
}) => {
  const aspect = layer.imageWidth / Math.max(1, layer.imageHeight);
  const widthKm = layer.transform.widthMeters / 1000;

  return (
    <div
      onClick={onSelect}
      className={`rounded-lg border p-2.5 transition-colors ${
        isSelected ? 'border-blue-400 bg-blue-50/20' : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {layer.type === 'pdf' ? (
              <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
            ) : (
              <FileImage className="h-3.5 w-3.5 shrink-0 text-blue-700" />
            )}
            <span className="truncate text-xs font-semibold text-slate-900">{layer.name}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
            <span>{layer.type === 'pdf' ? `PDF p.${layer.pageNumber ?? 1}` : 'Image'}</span>
            <span>·</span>
            <span className="font-mono tabular-nums">
              {layer.imageWidth}×{layer.imageHeight}
            </span>
            {layer.georef?.city && (
              <>
                <span>·</span>
                <span className="truncate text-slate-700">{layer.georef.city}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={onFit}
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-900"
            title="Zoom to overlay"
          >
            <Focus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleVisible}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            title={layer.visible ? 'Hide overlay' : 'Show overlay'}
          >
            {layer.visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={onToggleLocked}
            className={`rounded p-1 hover:bg-slate-100 ${
              layer.locked ? 'text-amber-700' : 'text-slate-500 hover:text-slate-900'
            }`}
            title={layer.locked ? 'Unlock overlay for moving/scaling' : 'Lock overlay while tracing'}
          >
            {layer.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
            title="Delete overlay"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Opacity Slider */}
      <div className="mt-2 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        <span className="w-12 text-[11px] text-slate-500">Opacity</span>
        <input
          type="range"
          min={0}
          max={100}
          value={layer.opacity}
          onChange={(e) => onChangeOpacity(Number(e.target.value))}
          className="h-1.5 flex-1 cursor-pointer accent-blue-700"
        />
        <span className="w-8 text-right font-mono text-[11px] tabular-nums text-slate-600">
          {layer.opacity}%
        </span>
      </div>

      {/* Action Buttons */}
      <div className="mt-2.5 grid grid-cols-2 gap-1.5" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          disabled={isBusy}
          onClick={onAiRoughPlace}
          className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
        >
          <Sparkles className="h-3 w-3 text-blue-700" />
          AI Rough Place
        </button>
        <button
          type="button"
          disabled={isBusy}
          onClick={onAutoTraceRaster}
          className="inline-flex items-center justify-center gap-1 rounded-md bg-slate-900 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
        >
          <Wand2 className="h-3 w-3" />
          Auto-Trace Draft
        </button>
      </div>

      <div className="mt-2 flex items-center justify-between gap-1.5" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          disabled={layer.locked}
          onClick={onStartAdjust}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 hover:text-blue-700 disabled:opacity-40 whitespace-nowrap"
        >
          <Move className="h-3 w-3" />
          Drag / Handles
        </button>
        <button
          type="button"
          disabled={layer.locked}
          onClick={onStartTwoPointAlign}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline disabled:opacity-40 whitespace-nowrap"
        >
          <Crosshair className="h-3 w-3" />
          2-Point Align
        </button>
        <button
          type="button"
          onClick={onToggleAdjustExpand}
          className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 whitespace-nowrap"
        >
          <SlidersHorizontal className="h-3 w-3" />
          {adjustExpanded ? 'Hide' : 'Sliders'}
        </button>
      </div>

      {/* Manual Adjust Sliders */}
      {adjustExpanded && (
        <div
          className="mt-2.5 space-y-2 border-t border-slate-100 pt-2.5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-2">
            <span className="w-14 text-[11px] text-slate-500">Scale</span>
            <input
              type="range"
              min={0.5}
              max={60}
              step={0.1}
              disabled={layer.locked}
              value={Math.min(60, Math.max(0.5, widthKm))}
              onChange={(e) => {
                const nextW = Number(e.target.value) * 1000;
                onUpdateTransform({
                  ...layer.transform,
                  widthMeters: nextW,
                  heightMeters: nextW / aspect,
                });
              }}
              className="h-1.5 flex-1 cursor-pointer accent-blue-700 disabled:opacity-40"
            />
            <span className="w-12 text-right font-mono text-[11px] tabular-nums text-slate-600">
              {widthKm.toFixed(1)} km
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="w-14 text-[11px] text-slate-500">Rotate</span>
            <input
              type="range"
              min={-180}
              max={180}
              step={0.5}
              disabled={layer.locked}
              value={layer.transform.rotationDeg}
              onChange={(e) =>
                onUpdateTransform({
                  ...layer.transform,
                  rotationDeg: Number(e.target.value),
                })
              }
              className="h-1.5 flex-1 cursor-pointer accent-blue-700 disabled:opacity-40"
            />
            <span className="w-12 text-right font-mono text-[11px] tabular-nums text-slate-600">
              {layer.transform.rotationDeg.toFixed(1)}°
            </span>
          </div>

          <div className="flex items-center justify-between pt-0.5">
            <button
              type="button"
              disabled={layer.locked}
              onClick={() => onUpdateTransform({ ...layer.transform, rotationDeg: 0 })}
              className="text-[11px] text-slate-500 hover:text-slate-900 disabled:opacity-40"
            >
              Reset angle
            </button>
            <button
              type="button"
              disabled={layer.locked}
              onClick={onRecenter}
              className="text-[11px] font-medium text-blue-700 hover:underline disabled:opacity-40"
            >
              Center on map view
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
