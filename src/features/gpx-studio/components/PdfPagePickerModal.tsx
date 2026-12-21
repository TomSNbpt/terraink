import React, { useState } from 'react';
import { FileText, Loader2, Sparkles, X } from 'lucide-react';
import type { LoadedPdfSession } from '../lib/pdf';

interface PdfPagePickerModalProps {
  session: LoadedPdfSession;
  rendering: boolean;
  onSelectPage: (pageNumber: number, runAiPlace: boolean) => void;
  onCancel: () => void;
}

export const PdfPagePickerModal: React.FC<PdfPagePickerModalProps> = ({
  session,
  rendering,
  onSelectPage,
  onCancel,
}) => {
  const [selectedPage, setSelectedPage] = useState<number>(1);
  const [runAiPlace, setRunAiPlace] = useState<boolean>(true);

  return (
    <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="h-4 w-4 shrink-0 text-emerald-700" />
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-slate-900">
                Select course map page · {session.fileName}
              </h3>
              <p className="text-xs text-slate-500">
                {session.pageCount} {session.pageCount === 1 ? 'page' : 'pages'} detected · Choose the page containing the course map
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={rendering}
            className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Cancel PDF import"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="studio-scroll flex-1 overflow-y-auto p-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {session.thumbnails.map((thumb) => {
              const active = selectedPage === thumb.pageNumber;
              return (
                <button
                  key={thumb.pageNumber}
                  type="button"
                  onClick={() => setSelectedPage(thumb.pageNumber)}
                  className={`group flex flex-col overflow-hidden rounded-lg border text-left transition-all ${
                    active
                      ? 'border-blue-600 ring-2 ring-blue-100'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex h-36 w-full items-center justify-center bg-slate-100 p-2">
                    <img
                      src={thumb.dataUrl}
                      alt={`Page ${thumb.pageNumber}`}
                      className="max-h-full max-w-full rounded-xs object-contain shadow-xs"
                    />
                  </div>
                  <div className="flex items-center justify-between border-t border-slate-100 bg-white px-2.5 py-1.5 text-xs">
                    <span className={active ? 'font-semibold text-blue-700' : 'text-slate-700'}>
                      Page {thumb.pageNumber}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-slate-400">
                      {thumb.width}×{thumb.height}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
          {session.pageCount > session.thumbnails.length && (
            <p className="mt-3 text-xs text-slate-500">
              Showing first {session.thumbnails.length} of {session.pageCount} pages.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={runAiPlace}
              onChange={(e) => setRunAiPlace(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <Sparkles className="h-3.5 w-3.5 text-blue-700" />
            <span>Run AI Rough Place automatically after import</span>
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={rendering}
              className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={rendering}
              onClick={() => onSelectPage(selectedPage, runAiPlace)}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {rendering && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Import Page {selectedPage}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
