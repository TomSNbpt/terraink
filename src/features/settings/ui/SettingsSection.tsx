import { useEffect, useMemo, useRef, useState } from "react";
import { usePosterContext } from "@/features/poster/ui/PosterContext";
import { useAuth } from "@/features/auth/ui/AuthContext";
import { useCatalog } from "@/features/db/ui/CatalogContext";
import {
  DEFAULT_POSTER_HEIGHT_CM,
  DEFAULT_POSTER_WIDTH_CM,
} from "@/core/config";
import { DEFAULT_BLEED_INCHES } from "@/features/settings/domain/types";
import {
  computeBleedLayoutMetrics,
  formatInchesNumber,
  normalizeBleedInches,
  resolveBleedInches,
} from "@/features/layout/domain/bleed";
import { OUTPUT_DPI } from "@/features/poster/infrastructure/renderer/constants";
import { CheckIcon, CopyIcon, DownloadIcon } from "@/shared/ui/Icons";
import {
  buildConfigSnapshot,
  type SnapshotGpxFile,
} from "@/features/settings/infrastructure/configSnapshot";

export default function SettingsSection() {
  const { state, dispatch } = usePosterContext();
  const { user, signInWithGoogle, signOutUser, authError } = useAuth();
  const { catalogRevision, dbThemes, dbLayouts, dbProducts, saveSettingsToDb } =
    useCatalog();

  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "error">(
    "idle",
  );
  const copyTimerRef = useRef<number | null>(null);

  const {
    userDefaults,
    savedThemes,
    deletedBuiltinThemeIds,
    customTemplates,
    presets,
    form,
    routes,
  } = state;
  const bleedInches = resolveBleedInches(userDefaults);
  const [bleedDraft, setBleedDraft] = useState(() =>
    formatInchesNumber(bleedInches),
  );
  const isBleedFocusedRef = useRef(false);

  const configSnapshot = useMemo(
    () =>
      buildConfigSnapshot({
        presets,
        savedThemes,
        deletedBuiltinThemeIds,
        customTemplates,
        activeRoutes: routes,
      }),
    [
      presets,
      savedThemes,
      deletedBuiltinThemeIds,
      customTemplates,
      routes,
      catalogRevision,
    ],
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isBleedFocusedRef.current) {
      setBleedDraft(formatInchesNumber(bleedInches));
    }
  }, [bleedInches]);

  const trimWidthCm = Number(form.width) || DEFAULT_POSTER_WIDTH_CM;
  const trimHeightCm = Number(form.height) || DEFAULT_POSTER_HEIGHT_CM;
  const bleedMetrics = useMemo(
    () => computeBleedLayoutMetrics(trimWidthCm, trimHeightCm, bleedInches),
    [trimWidthCm, trimHeightCm, bleedInches],
  );
  const bleedPxPerEdge = Math.round(bleedInches * OUTPUT_DPI);

  function persistBleed(nextBleed: number) {
    dispatch({
      type: "SET_BLEED_INCHES",
      bleedInches: nextBleed,
    });
    if (user) {
      void saveSettingsToDb({ bleedInches: nextBleed }).catch(() => {
        // Local bleed stays active even if network fails.
      });
    }
  }

  function handleBleedInputChange(rawValue: string) {
    setBleedDraft(rawValue);
    const trimmed = rawValue.trim();
    if (!trimmed) return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) return;
    persistBleed(normalizeBleedInches(parsed));
  }

  function handleBleedInputBlur() {
    isBleedFocusedRef.current = false;
    const trimmed = bleedDraft.trim();
    const parsed = Number(trimmed);
    if (!trimmed || !Number.isFinite(parsed) || parsed < 0) {
      setBleedDraft(formatInchesNumber(bleedInches));
      return;
    }
    const normalized = normalizeBleedInches(parsed);
    persistBleed(normalized);
    setBleedDraft(formatInchesNumber(normalized));
  }

  function handleResetBleed() {
    persistBleed(DEFAULT_BLEED_INCHES);
    setBleedDraft(formatInchesNumber(DEFAULT_BLEED_INCHES));
  }

  async function handleCopyConfigSnapshot() {
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(configSnapshot.json);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = configSnapshot.json;
        textarea.setAttribute("readonly", "true");
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        textarea.style.pointerEvents = "none";
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand("copy");
        textarea.remove();
      } catch {
        copied = false;
      }
    }

    setCopyStatus(copied ? "copied" : "error");
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopyStatus("idle");
      copyTimerRef.current = null;
    }, 2200);
  }

  function handleDownloadJsonBackup() {
    const blob = new Blob([configSnapshot.json], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "terraink-backup.json";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function handleDownloadGpxFile(file: SnapshotGpxFile) {
    const blob = new Blob([file.xml], {
      type: "application/gpx+xml;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="panel-block settings-section">
      <h2>Settings</h2>

      <div className="settings-defaults-list">
        <div className="settings-default-row settings-snapshot-card">
          <div className="settings-snapshot-head">
            <span className="settings-default-label">Account</span>
          </div>
          {user ? (
            <div className="settings-snapshot-file-row">
              <div className="settings-snapshot-gpx-info">
                <span className="settings-snapshot-gpx-name">
                  {user.displayName}
                </span>
                <span className="settings-snapshot-gpx-meta">{user.email}</span>
              </div>
              <button
                type="button"
                className="settings-snapshot-copy-btn"
                onClick={() => void signOutUser()}
              >
                <span>Sign out</span>
              </button>
            </div>
          ) : (
            <div className="settings-snapshot-file-row">
              <div className="settings-snapshot-gpx-info">
                <span className="settings-snapshot-gpx-name">Read-only mode</span>
                <span className="settings-snapshot-gpx-meta">
                  Sign in with Google to save changes
                </span>
              </div>
              <button
                type="button"
                className="settings-snapshot-save-btn"
                onClick={() => void signInWithGoogle()}
              >
                <span>Sign in</span>
              </button>
            </div>
          )}
          {authError ? (
            <p className="settings-snapshot-note settings-snapshot-note--warning">
              {authError}
            </p>
          ) : null}
        </div>

        <div className="settings-default-row">
          <div className="settings-bleed-header">
            <label
              className="settings-default-label"
              htmlFor="settings-bleed-input"
            >
              Print bleed (all 4 edges)
            </label>
            <button
              type="button"
              className="settings-inline-reset-btn"
              onClick={handleResetBleed}
              disabled={Math.abs(bleedInches - DEFAULT_BLEED_INCHES) < 0.001}
              title={`Reset print bleed to ${DEFAULT_BLEED_INCHES} inches`}
            >
              Reset ({DEFAULT_BLEED_INCHES}&Prime;)
            </button>
          </div>

          <div className="settings-bleed-input-row">
            <input
              id="settings-bleed-input"
              type="number"
              className="settings-bleed-input"
              min={0}
              max={24}
              step="any"
              value={bleedDraft}
              onFocus={() => {
                isBleedFocusedRef.current = true;
              }}
              onChange={(event) => handleBleedInputChange(event.target.value)}
              onBlur={handleBleedInputBlur}
            />
            <span className="settings-bleed-unit">in</span>
          </div>

          <p className="settings-bleed-meta">
            <span>
              Trim {formatInchesNumber(bleedMetrics.trimWidthInches)} &times;{" "}
              {formatInchesNumber(bleedMetrics.trimHeightInches)} in
            </span>
            <span aria-hidden="true">&middot;</span>
            <span>
              Export {formatInchesNumber(bleedMetrics.totalWidthInches)} &times;{" "}
              {formatInchesNumber(bleedMetrics.totalHeightInches)} in
            </span>
            <span aria-hidden="true">&middot;</span>
            <span>
              {bleedInches > 0
                ? `${bleedPxPerEdge} px/edge @ 300 DPI`
                : "Bleed disabled"}
            </span>
          </p>
          <p className="settings-bleed-hint">
            Added around all four edges on SVG, RSVG, PNG, and PDF exports. Use
            the Bleed toggle under the preview to inspect it on screen.
          </p>
        </div>

        <div className="settings-default-row settings-snapshot-card">
          <div className="settings-snapshot-head">
            <span className="settings-default-label">Backup export</span>
          </div>

          <p className="settings-bleed-hint">
            Optional JSON and GPX export of your current catalog for offline
            archiving.
          </p>

          <p className="settings-snapshot-meta">
            <span>{dbThemes.length || configSnapshot.themeCount} themes</span>
            <span aria-hidden="true">&middot;</span>
            <span>{dbLayouts.length || configSnapshot.layoutCount} layouts</span>
            <span aria-hidden="true">&middot;</span>
            <span>
              {dbProducts.length || configSnapshot.presetCount} products
            </span>
          </p>

          <div className="settings-snapshot-file-row">
            <div className="settings-snapshot-gpx-info">
              <span className="settings-snapshot-gpx-name">
                terraink-backup.json
              </span>
              <span className="settings-snapshot-gpx-meta">
                {(configSnapshot.byteLength / 1024).toFixed(1)} KB
              </span>
            </div>
            <div className="settings-snapshot-actions">
              <button
                type="button"
                className="settings-snapshot-gpx-btn"
                onClick={handleDownloadJsonBackup}
                title="Download JSON backup"
              >
                <DownloadIcon aria-hidden="true" />
                <span>Export</span>
              </button>
              <button
                type="button"
                className={`settings-snapshot-copy-btn${
                  copyStatus === "copied" ? " is-copied" : ""
                }`}
                onClick={() => void handleCopyConfigSnapshot()}
                title="Copy JSON backup to clipboard"
              >
                {copyStatus === "copied" ? (
                  <>
                    <CheckIcon aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <CopyIcon aria-hidden="true" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {configSnapshot.gpxFiles.length > 0 ? (
            <div className="settings-snapshot-gpx">
              <span className="settings-snapshot-gpx-title">
                Referenced GPX files
              </span>
              <ul className="settings-snapshot-gpx-list">
                {configSnapshot.gpxFiles.map((file) => (
                  <li key={file.filename} className="settings-snapshot-gpx-row">
                    <div className="settings-snapshot-gpx-info">
                      <span
                        className="settings-snapshot-gpx-name"
                        title={file.filename}
                      >
                        {file.filename}
                      </span>
                      <span className="settings-snapshot-gpx-meta">
                        {file.pointCount.toLocaleString()} pts
                      </span>
                    </div>
                    <button
                      type="button"
                      className="settings-snapshot-gpx-btn"
                      onClick={() => handleDownloadGpxFile(file)}
                      title={`Download ${file.filename}`}
                    >
                      <DownloadIcon aria-hidden="true" />
                      <span>Download</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
