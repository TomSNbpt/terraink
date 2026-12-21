import React, { useMemo } from 'react';
import { Check, Crosshair, Eye, RotateCcw, Undo2, X } from 'lucide-react';
import type {
  RasterOverlayLayer,
  TwoPointAlignState,
  TwoPointAlignStep,
} from '../types/studio';
import { computeTwoPointOverlayTransform } from '../lib/geo';

interface TwoPointAlignPanelProps {
  layer: RasterOverlayLayer;
  alignState: TwoPointAlignState;
  onSelectStep: (step: TwoPointAlignStep) => void;
  onChangeDimOverride: (mode: 'auto' | 'dim' | 'full') => void;
  onStepBack: () => void;
  onReset: () => void;
  onApply: () => void;
  onCancel: () => void;
}

const STEPS: Array<{
  id: Exclude<TwoPointAlignStep, 'ready'>;
  shortLabel: string;
  badge: string;
  accent: 'emerald' | 'rose';
  kind: 'osm' | 'img';
}> = [
  { id: 'osmA', shortLabel: 'OSM Ref A', badge: 'A', accent: 'emerald', kind: 'osm' },
  { id: 'imgA', shortLabel: 'Image Pt A', badge: 'A′', accent: 'emerald', kind: 'img' },
  { id: 'osmB', shortLabel: 'OSM Ref B', badge: 'B', accent: 'rose', kind: 'osm' },
  { id: 'imgB', shortLabel: 'Image Pt B', badge: 'B′', accent: 'rose', kind: 'img' },
];

export const TwoPointAlignPanel: React.FC<TwoPointAlignPanelProps> = ({
  layer,
  alignState,
  onSelectStep,
  onChangeDimOverride,
  onStepBack,
  onReset,
  onApply,
  onCancel,
}) => {
  const isStepComplete = (id: Exclude<TwoPointAlignStep, 'ready'>): boolean => {
    if (id === 'osmA') return Boolean(alignState.mapPt1);
    if (id === 'imgA') return Boolean(alignState.imgPt1);
    if (id === 'osmB') return Boolean(alignState.mapPt2);
    return Boolean(alignState.imgPt2);
  };

  const allComplete =
    Boolean(alignState.mapPt1) &&
    Boolean(alignState.imgPt1) &&
    Boolean(alignState.mapPt2) &&
    Boolean(alignState.imgPt2);

  const previewTransform = useMemo(() => {
    if (!allComplete || !alignState.imgPt1 || !alignState.imgPt2 || !alignState.mapPt1 || !alignState.mapPt2) {
      return null;
    }
    return computeTwoPointOverlayTransform(
      layer.imageWidth,
      layer.imageHeight,
      alignState.imgPt1,
      alignState.imgPt2,
      alignState.mapPt1,
      alignState.mapPt2
    );
  }, [
    allComplete,
    layer.imageWidth,
    layer.imageHeight,
    alignState.imgPt1,
    alignState.imgPt2,
    alignState.mapPt1,
    alignState.mapPt2,
  ]);

  const instruction =
    alignState.activeStep === 'osmA'
      ? 'Step 1 of 4: Click Reference Point A directly on OpenStreetMap. (Overlay dimmed for clarity.)'
      : alignState.activeStep === 'imgA'
        ? 'Step 2 of 4: Click the matching Point A directly on the course image overlay.'
        : alignState.activeStep === 'osmB'
          ? 'Step 3 of 4: Click a distant Reference Point B on OpenStreetMap. (Overlay dimmed for clarity.)'
          : alignState.activeStep === 'imgB'
            ? 'Step 4 of 4: Click the matching Point B directly on the course image overlay.'
            : 'Review the dashed alignment lines on the map. Drag any pin to fine-tune, then click Apply.';

  const hasAnyPoint =
    Boolean(alignState.mapPt1) ||
    Boolean(alignState.imgPt1) ||
    Boolean(alignState.mapPt2) ||
    Boolean(alignState.imgPt2);

  return (
    <div className="pointer-events-auto absolute top-4 right-14 z-[900] w-[312px] max-w-[calc(100vw-4.5rem)] rounded-lg border border-slate-200 bg-white/95 shadow-lg backdrop-blur">
      <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Crosshair className="h-4 w-4 shrink-0 text-blue-700" />
          <span className="truncate text-xs font-semibold text-slate-900">
            2-Point Align · {layer.name}
          </span>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          title="Exit 2-Point Align (Esc)"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="space-y-3 p-3.5">
        <p className="text-xs leading-relaxed text-slate-700">{instruction}</p>

        {/* Direct-Click Step Selector (OSM A -> Image A -> OSM B -> Image B) */}
        <div className="grid grid-cols-2 gap-1.5">
          {STEPS.map((step) => {
            const done = isStepComplete(step.id);
            const active = alignState.activeStep === step.id;
            const dotClass =
              step.accent === 'emerald'
                ? step.kind === 'osm'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-emerald-700 border-emerald-600'
                : step.kind === 'osm'
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-white text-rose-700 border-rose-600';

            return (
              <button
                key={step.id}
                type="button"
                onClick={() => onSelectStep(step.id)}
                className={`flex items-center justify-between rounded-md border px-2 py-1.5 text-left text-[11px] transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-50/70 font-semibold text-slate-900 ring-1 ring-blue-200'
                    : done
                      ? 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300'
                      : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300'
                }`}
                title={`Click to pick or re-place ${step.shortLabel} on map`}
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border font-mono text-[9px] font-bold ${dotClass}`}
                  >
                    {step.badge}
                  </span>
                  <span className="truncate">{step.shortLabel}</span>
                </span>
                {done && <Check className="h-3 w-3 shrink-0 text-emerald-600" />}
              </button>
            );
          })}
        </div>

        {/* Overlay Visibility Override for Peeking Underneath */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px]">
          <span className="inline-flex items-center gap-1 text-slate-500">
            <Eye className="h-3 w-3" />
            Overlay view
          </span>
          <div className="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
            {(
              [
                { id: 'auto', label: 'Auto' },
                { id: 'dim', label: 'Dim' },
                { id: 'full', label: 'Show' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeDimOverride(opt.id)}
                className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  alignState.overlayDimOverride === opt.id
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Preview math once all 4 anchors are set */}
        {allComplete && previewTransform && (
          <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] tabular-nums text-slate-700">
            <span>Rot {previewTransform.rotationDeg >= 0 ? '+' : ''}{previewTransform.rotationDeg.toFixed(1)}°</span>
            <span className="text-slate-300">·</span>
            <span>
              Scale {(previewTransform.widthMeters / Math.max(1, layer.transform.widthMeters)).toFixed(2)}×
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-1.5 pt-0.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!hasAnyPoint}
              onClick={onStepBack}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              title="Remove last placed anchor"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Back
            </button>
            <button
              type="button"
              disabled={!hasAnyPoint}
              onClick={onReset}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
              title="Clear all 4 alignment pins"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
          <button
            type="button"
            disabled={!allComplete}
            onClick={onApply}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
          >
            <Check className="h-3.5 w-3.5" />
            Apply Alignment
          </button>
        </div>
      </div>
    </div>
  );
};
