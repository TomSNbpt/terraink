import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Database,
  Download,
  Loader2,
  Map as MapIcon,
  X,
} from 'lucide-react';
import { normalizeGpxFilename } from '@/features/routes/infrastructure/gpxLibrary';

export type GpxStudioExportAction = 'save-db' | 'download' | 'add-map';

interface SaveExportRouteModalProps {
  action: GpxStudioExportAction;
  initialName: string;
  initialFilename: string;
  existingDbFilenames: string[];
  pointCount: number;
  submitting: boolean;
  onConfirm: (values: { name: string; filename: string }) => void | Promise<void>;
  onCancel: () => void;
}

const ACTION_CONFIG: Record<
  GpxStudioExportAction,
  {
    title: string;
    subtitle: string;
    confirmLabel: string;
    submittingLabel: string;
    buttonClassName: string;
    iconClassName: string;
  }
> = {
  'save-db': {
    title: 'Save Route to GPX Database',
    subtitle: 'Set the database display name and unique .gpx filename before saving.',
    confirmLabel: 'Save to DB',
    submittingLabel: 'Saving...',
    buttonClassName: 'bg-slate-900 hover:bg-slate-800 text-white',
    iconClassName: 'text-slate-800',
  },
  download: {
    title: 'Download GPX 1.1 File',
    subtitle: 'Confirm the route name and filename for your exported GPX file.',
    confirmLabel: 'Download GPX',
    submittingLabel: 'Downloading...',
    buttonClassName: 'bg-blue-700 hover:bg-blue-800 text-white',
    iconClassName: 'text-blue-700',
  },
  'add-map': {
    title: 'Add Route to Poster Map',
    subtitle: 'Set the route name and filename before adding it to your active poster.',
    confirmLabel: 'Add to Map',
    submittingLabel: 'Adding...',
    buttonClassName: 'bg-emerald-700 hover:bg-emerald-800 text-white',
    iconClassName: 'text-emerald-700',
  },
};

function suggestUniqueFilename(
  baseFilename: string,
  takenLowerSet: ReadonlySet<string>,
): string {
  const normalized = normalizeGpxFilename(baseFilename, 'marathon-course');
  if (!takenLowerSet.has(normalized.toLowerCase())) {
    return normalized;
  }
  const stem = normalized.replace(/\.gpx$/i, '').replace(/-\d+$/, '');
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${stem}-${i}.gpx`;
    if (!takenLowerSet.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${stem}-${Date.now()}.gpx`;
}

export const SaveExportRouteModal: React.FC<SaveExportRouteModalProps> = ({
  action,
  initialName,
  initialFilename,
  existingDbFilenames,
  pointCount,
  submitting,
  onConfirm,
  onCancel,
}) => {
  const cleanInitialName = initialName.trim() || 'Marathon Course';
  const defaultDerivedFilename = normalizeGpxFilename(
    cleanInitialName,
    'marathon-course',
  );
  const cleanInitialFilename = initialFilename.trim()
    ? normalizeGpxFilename(initialFilename, 'marathon-course')
    : defaultDerivedFilename;

  const [dbName, setDbName] = useState(cleanInitialName);
  const [filenameInput, setFilenameInput] = useState(cleanInitialFilename);
  // Keep filename auto-synced with DB Name until the user explicitly edits the filename
  // (or if an existing custom filename differed from the name-derived one on open).
  const [filenameManuallyEdited, setFilenameManuallyEdited] = useState(
    cleanInitialFilename.toLowerCase() !== defaultDerivedFilename.toLowerCase(),
  );

  const nameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    nameInputRef.current?.focus();
    nameInputRef.current?.select();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onCancel, submitting]);

  const existingFilenameSet = useMemo(() => {
    const set = new Set<string>();
    for (const entry of existingDbFilenames) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      set.add(trimmed.toLowerCase());
      set.add(normalizeGpxFilename(trimmed, 'marathon-course').toLowerCase());
    }
    return set;
  }, [existingDbFilenames]);

  const trimmedName = dbName.trim();
  const rawFilenameTrimmed = filenameInput.trim();
  const normalizedFilename = rawFilenameTrimmed
    ? normalizeGpxFilename(rawFilenameTrimmed, 'marathon-course')
    : '';

  const isDuplicateDbFilename =
    action === 'save-db' &&
    Boolean(normalizedFilename) &&
    existingFilenameSet.has(normalizedFilename.toLowerCase());

  const suggestedUniqueFilename = useMemo(() => {
    if (!isDuplicateDbFilename || !normalizedFilename) return '';
    return suggestUniqueFilename(normalizedFilename, existingFilenameSet);
  }, [isDuplicateDbFilename, normalizedFilename, existingFilenameSet]);

  const canSubmit =
    !submitting &&
    trimmedName.length > 0 &&
    normalizedFilename.length > 0 &&
    !isDuplicateDbFilename;

  const config = ACTION_CONFIG[action];

  const handleNameChange = (value: string) => {
    setDbName(value);
    if (!filenameManuallyEdited) {
      setFilenameInput(
        value.trim()
          ? normalizeGpxFilename(value, 'marathon-course')
          : '',
      );
    }
  };

  const handleFilenameChange = (value: string) => {
    setFilenameManuallyEdited(true);
    setFilenameInput(value);
  };

  const handleApplyUniqueSuggestion = () => {
    if (!suggestedUniqueFilename) return;
    setFilenameManuallyEdited(true);
    setFilenameInput(suggestedUniqueFilename);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    void onConfirm({
      name: trimmedName,
      filename: normalizedFilename,
    });
  };

  const renderActionIcon = () => {
    if (action === 'save-db') {
      return <Database className={`h-4 w-4 shrink-0 ${config.iconClassName}`} />;
    }
    if (action === 'download') {
      return <Download className={`h-4 w-4 shrink-0 ${config.iconClassName}`} />;
    }
    return <MapIcon className={`h-4 w-4 shrink-0 ${config.iconClassName}`} />;
  };

  return (
    <div
      className="fixed inset-0 z-[1100] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gpx-export-modal-title"
    >
      <form
        onSubmit={handleSubmit}
        className="flex w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="mt-0.5">{renderActionIcon()}</div>
            <div className="min-w-0">
              <h3
                id="gpx-export-modal-title"
                className="text-sm font-semibold text-slate-900"
              >
                {config.title}
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">{config.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-45"
            aria-label="Cancel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div>
            <label
              htmlFor="gpx-studio-export-name"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              DB Name
            </label>
            <input
              ref={nameInputRef}
              id="gpx-studio-export-name"
              type="text"
              value={dbName}
              onChange={(e) => handleNameChange(e.target.value)}
              disabled={submitting}
              placeholder="e.g. Boston Marathon 2026"
              maxLength={120}
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50"
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Updates the studio course title and GPX metadata name.
            </p>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label
                htmlFor="gpx-studio-export-filename"
                className="block text-xs font-medium text-slate-700"
              >
                Filename
              </label>
              {filenameManuallyEdited && trimmedName && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setFilenameManuallyEdited(false);
                    setFilenameInput(
                      normalizeGpxFilename(trimmedName, 'marathon-course'),
                    );
                  }}
                  className="text-[11px] font-medium text-blue-700 hover:text-blue-800 hover:underline disabled:opacity-45"
                >
                  Sync from DB Name
                </button>
              )}
            </div>
            <input
              id="gpx-studio-export-filename"
              type="text"
              value={filenameInput}
              onChange={(e) => handleFilenameChange(e.target.value)}
              disabled={submitting}
              placeholder="e.g. boston-marathon-2026.gpx"
              maxLength={140}
              className={`w-full rounded-md border bg-white px-3 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 disabled:bg-slate-50 ${
                isDuplicateDbFilename
                  ? 'border-red-400 focus:border-red-500 focus:ring-red-100'
                  : 'border-slate-300 focus:border-blue-600 focus:ring-blue-100'
              }`}
            />

            {normalizedFilename &&
              normalizedFilename !== rawFilenameTrimmed &&
              !isDuplicateDbFilename && (
                <p className="mt-1 text-[11px] text-slate-500">
                  Will save as{' '}
                  <span className="font-mono font-medium text-slate-700">
                    {normalizedFilename}
                  </span>
                </p>
              )}

            {isDuplicateDbFilename && (
              <div className="mt-2 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                <div className="min-w-0 flex-1 space-y-1">
                  <p>
                    <span className="font-mono font-semibold">
                      {normalizedFilename}
                    </span>{' '}
                    already exists in the GPX database. Enter a unique filename to
                    save.
                  </p>
                  {suggestedUniqueFilename && (
                    <button
                      type="button"
                      onClick={handleApplyUniqueSuggestion}
                      className="inline-flex items-center rounded bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-900 hover:bg-red-200"
                    >
                      Use {suggestedUniqueFilename}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
            <span>Clean route track points</span>
            <span className="font-mono font-semibold tabular-nums text-slate-900">
              {pointCount.toLocaleString()} pts · GPX 1.1
            </span>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${config.buttonClassName}`}
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {submitting ? config.submittingLabel : config.confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
};
