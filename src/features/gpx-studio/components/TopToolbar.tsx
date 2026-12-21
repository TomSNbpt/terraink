import React, { useState } from 'react';
import {
  ChevronDown,
  Database,
  Download,
  Loader2,
  Map as MapIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Redo2,
  RotateCcw,
  Undo2,
  X,
} from 'lucide-react';
import type { RacePresetId, TargetDistanceConfig } from '../types/studio';
import { metersToKm, metersToMiles } from '../lib/geo';

export const RACE_PRESETS: Array<{ id: RacePresetId; label: string; miles: number; km: number }> = [
  { id: 'marathon', label: 'Marathon', miles: 26.2188, km: 42.195 },
  { id: 'half', label: 'Half Marathon', miles: 13.1094, km: 21.0975 },
  { id: '10k', label: '10K', miles: 6.2137, km: 10.0 },
  { id: '5k', label: '5K', miles: 3.1069, km: 5.0 },
];

interface TopToolbarProps {
  courseName: string;
  onCourseNameChange: (name: string) => void;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  totalDistanceMeters: number;
  targetConfig: TargetDistanceConfig;
  onTargetConfigChange: (next: TargetDistanceConfig) => void;
  simplifiedPointCount: number;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onResetProject: () => void;
  onExportGpx: () => void;
  onAddToPosterMap: () => void;
  onSaveToDb: () => void;
  isSavingToDb?: boolean;
  canExport: boolean;
  onClose?: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  courseName,
  onCourseNameChange,
  sidebarOpen,
  onToggleSidebar,
  totalDistanceMeters,
  targetConfig,
  onTargetConfigChange,
  simplifiedPointCount,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onResetProject,
  onExportGpx,
  onAddToPosterMap,
  onSaveToDb,
  isSavingToDb = false,
  canExport,
  onClose,
}) => {
  const [targetOpen, setTargetOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [customMilesInput, setCustomMilesInput] = useState(
    String(Math.round(targetConfig.targetMiles * 100) / 100)
  );

  const miles = metersToMiles(totalDistanceMeters);
  const km = metersToKm(totalDistanceMeters);
  const targetKm = targetConfig.targetMiles * 1.609344;
  const deltaMiles = miles - targetConfig.targetMiles;
  const isClose = totalDistanceMeters > 0 && Math.abs(deltaMiles) <= 0.15;

  const activePresetLabel =
    RACE_PRESETS.find((p) => p.id === targetConfig.preset)?.label ?? 'Custom';

  const handleApplyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseFloat(customMilesInput);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 250) {
      onTargetConfigChange({ preset: 'custom', targetMiles: parsed });
      setTargetOpen(false);
    }
  };

  return (
    <header className="relative z-[950] flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-3.5">
      {/* Left: Sidebar toggle + Wordmark + Course Name Input */}
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onToggleSidebar}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
          title={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
          aria-label={sidebarOpen ? 'Collapse sidebar' : 'Expand sidebar'}
        >
          {sidebarOpen ? (
            <PanelLeftClose className="h-4 w-4" />
          ) : (
            <PanelLeftOpen className="h-4 w-4" />
          )}
        </button>

        <span className="hidden text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 xl:inline">
          GPX Studio
        </span>

        <span className="hidden text-slate-300 xl:inline" aria-hidden="true">
          /
        </span>

        <input
          type="text"
          value={courseName}
          onChange={(e) => onCourseNameChange(e.target.value)}
          placeholder="Untitled Marathon Course"
          aria-label="Course name"
          className="h-8 w-36 rounded-md border border-transparent bg-slate-50 px-2.5 text-xs font-semibold text-slate-900 transition-colors hover:border-slate-200 focus:border-blue-600 focus:bg-white focus:outline-none sm:w-48"
        />
      </div>

      {/* Center: Live Distance Readout, Interactive Race Target, Export Point Count */}
      <div className="hidden items-center gap-3 lg:flex">
        <div className="flex items-baseline gap-1.5 font-mono text-xs tabular-nums text-slate-900 whitespace-nowrap">
          <span className="text-sm font-semibold">{miles.toFixed(2)} mi</span>
          <span className="text-slate-300">·</span>
          <span className="text-slate-600">{km.toFixed(2)} km</span>
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setTargetOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              isClose
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <span>
              {activePresetLabel} {targetConfig.targetMiles.toFixed(1)} mi
            </span>
            {totalDistanceMeters > 0 && (
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  isClose ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                ({deltaMiles >= 0 ? '+' : ''}
                {deltaMiles.toFixed(2)})
              </span>
            )}
            <ChevronDown className="h-3.5 w-3.5 opacity-70" />
          </button>

          {targetOpen && (
            <div className="absolute top-full left-0 mt-1.5 w-64 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
              <div className="px-2 py-1 text-[11px] font-semibold text-slate-500">
                Target Race Distance
              </div>
              <div className="space-y-0.5">
                {RACE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onTargetConfigChange({ preset: preset.id, targetMiles: preset.miles });
                      setCustomMilesInput(String(Math.round(preset.miles * 100) / 100));
                      setTargetOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs transition-colors ${
                      targetConfig.preset === preset.id
                        ? 'bg-blue-50 font-semibold text-blue-800'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span>{preset.label}</span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500">
                      {preset.miles.toFixed(1)} mi · {preset.km.toFixed(1)} km
                    </span>
                  </button>
                ))}
              </div>
              <form
                onSubmit={handleApplyCustom}
                className="mt-2 flex items-center gap-1.5 border-t border-slate-100 pt-2"
              >
                <input
                  type="number"
                  step="0.1"
                  min="0.1"
                  max="250"
                  value={customMilesInput}
                  onChange={(e) => setCustomMilesInput(e.target.value)}
                  className="h-7 w-full rounded border border-slate-200 px-2 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none"
                  placeholder="Miles"
                />
                <span className="text-[11px] text-slate-500 shrink-0">mi</span>
                <button
                  type="submit"
                  className="h-7 rounded bg-slate-900 px-2.5 text-[11px] font-medium text-white hover:bg-slate-800 shrink-0"
                >
                  Set
                </button>
              </form>
              <div className="mt-1.5 px-1 text-[11px] text-slate-400 font-mono tabular-nums">
                Active target: {targetConfig.targetMiles.toFixed(2)} mi / {targetKm.toFixed(2)} km
              </div>
            </div>
          )}
        </div>

        <div className="hidden items-center gap-1.5 text-xs text-slate-500 2xl:flex whitespace-nowrap">
          <span>Export</span>
          <span className="font-mono font-semibold tabular-nums text-slate-800">
            {simplifiedPointCount.toLocaleString()} pts
          </span>
        </div>
      </div>

      {/* Right: Undo / Redo, Reset, Add to Map, Save to DB, Download GPX, Close */}
      <div className="flex shrink-0 items-center gap-1.5">
        <div className="flex items-center rounded-md border border-slate-200 bg-white">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="inline-flex h-8 w-8 items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
            title="Undo (Ctrl/Cmd+Z)"
            aria-label="Undo"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <div className="h-4 w-px bg-slate-200" />
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="inline-flex h-8 w-8 items-center justify-center text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
            title="Redo (Ctrl/Cmd+Shift+Z)"
            aria-label="Redo"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {confirmReset ? (
          <div className="flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-xs">
            <span className="text-rose-800 whitespace-nowrap">Reset?</span>
            <button
              type="button"
              onClick={() => {
                onResetProject();
                setConfirmReset(false);
              }}
              className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-rose-700"
            >
              Yes
            </button>
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-white"
            >
              No
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap"
            title="Start a clean project and clear saved draft"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Reset</span>
          </button>
        )}

        <button
          type="button"
          onClick={onAddToPosterMap}
          disabled={!canExport}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-700 px-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
          title="Add this course to the active Terraink poster map and frame it"
        >
          <MapIcon className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Add to Map</span>
        </button>

        <button
          type="button"
          onClick={onSaveToDb}
          disabled={!canExport || isSavingToDb}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 bg-slate-900 px-2.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
          title="Save this course to the Terraink GPX database"
        >
          {isSavingToDb ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Database className="h-3.5 w-3.5" />
          )}
          <span className="hidden md:inline">Save to DB</span>
        </button>

        <button
          type="button"
          onClick={onExportGpx}
          disabled={!canExport}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-700 px-2.5 text-xs font-semibold text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
          title="Download GPX 1.1 file"
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Download GPX</span>
        </button>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
            title="Return to Poster Map"
            aria-label="Close GPX Studio"
          >
            <X className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Close</span>
          </button>
        )}
      </div>
    </header>
  );
};

