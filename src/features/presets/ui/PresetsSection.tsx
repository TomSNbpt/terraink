import { useMemo, useState } from "react";
import { usePosterContext } from "@/features/poster/ui/PosterContext";
import { useCatalog } from "@/features/db/ui/CatalogContext";
import { useAuth } from "@/features/auth/ui/AuthContext";
import {
  AddIcon,
  CheckIcon,
  CopyIcon,
  EditIcon,
  LockIcon,
  RefreshIcon,
  StarIcon,
  TrashIcon,
} from "@/shared/ui/Icons";
import ConfirmModal from "@/shared/ui/ConfirmModal";
import RenamePresetModal from "./RenamePresetModal";
import SavePresetModal from "./SavePresetModal";
import {
  DEFAULT_PRESET_ID,
  type PresetSnapshot,
  type UserPreset,
} from "../domain/types";
import {
  captureSnapshotFromState,
  createPresetId,
  resolveSnapshotLayoutName,
  resolveSnapshotPalette,
} from "../application/presetHelpers";
import {
  cloneSnapshot,
  prepareSnapshotForDb,
} from "../infrastructure/presetsStorage";
import {
  sortProductsByRecentLoad,
  useRecentProductTimestamps,
} from "../infrastructure/recentProductsStorage";

type SaveModalState =
  | { mode: "create"; suggestedName: string; snapshot: PresetSnapshot }
  | {
      mode: "duplicate";
      sourceName: string;
      suggestedName: string;
      snapshot: PresetSnapshot;
    };

type ConfirmState =
  | { kind: "load"; preset: UserPreset }
  | { kind: "update"; preset: UserPreset; isLocked: boolean }
  | {
      kind: "overwrite-from-save";
      preset: UserPreset;
      snapshot: PresetSnapshot;
      isLocked: boolean;
    }
  | {
      kind: "rename-locked";
      preset: UserPreset;
      newName: string;
    }
  | { kind: "set-default"; preset: UserPreset; isLocked: boolean }
  | { kind: "delete"; preset: UserPreset; isLocked: boolean };

export default function PresetsSection() {
  const { state, dispatch, mapRef } = usePosterContext();
  const {
    isItemLocked,
    saveProductToDb,
    updateProductInDb,
    deleteProductFromDb,
  } = useCatalog();
  const { user, signInWithGoogle } = useAuth();
  const { presets, activePresetId, savedThemes, customTemplates } = state;
  const recentProductTimestamps = useRecentProductTimestamps();
  const sortedPresets = useMemo(
    () => sortProductsByRecentLoad(presets, recentProductTimestamps),
    [presets, recentProductTimestamps],
  );

  const [highlightedPresetId, setHighlightedPresetId] = useState<string | null>(
    null,
  );
  const [saveModal, setSaveModal] = useState<SaveModalState | null>(null);
  const [renamePreset, setRenamePreset] = useState<UserPreset | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [authPromptMessage, setAuthPromptMessage] = useState<string | null>(
    null,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const presetMetaById = useMemo(() => {
    const map = new Map<
      string,
      { palette: string[]; layoutName: string }
    >();
    for (const preset of presets) {
      map.set(preset.id, {
        palette: resolveSnapshotPalette(preset.snapshot, savedThemes),
        layoutName: resolveSnapshotLayoutName(preset.snapshot, customTemplates),
      });
    }
    return map;
  }, [customTemplates, presets, savedThemes]);

  function requireSignedIn(actionLabel: string): boolean {
    if (user) return true;
    setAuthPromptMessage(
      `Sign in with Google to ${actionLabel} in the shared catalog.`,
    );
    return false;
  }

  function captureCurrentSnapshot(): PresetSnapshot {
    const bearing = mapRef.current ? mapRef.current.getBearing() : 0;
    const pitch = mapRef.current ? mapRef.current.getPitch() : 0;
    return captureSnapshotFromState(state, bearing, pitch);
  }

  function handleOpenNewPreset() {
    if (!requireSignedIn("save a new product")) return;
    setActionError(null);
    const city = state.form.displayCity.trim();
    const suggestedName = city ? `${city} Product` : "My Product";
    setSaveModal({
      mode: "create",
      suggestedName,
      snapshot: captureCurrentSnapshot(),
    });
  }

  function handleOpenDuplicate(preset: UserPreset) {
    if (!requireSignedIn("duplicate products")) return;
    setActionError(null);
    setSaveModal({
      mode: "duplicate",
      sourceName: preset.name,
      suggestedName: `${preset.name} Copy`,
      snapshot: cloneSnapshot(preset.snapshot),
    });
  }

  async function handleSaveModalCreate(name: string) {
    if (!saveModal) return;
    setIsBusy(true);
    setActionError(null);
    try {
      const now = new Date().toISOString();
      const cloned = cloneSnapshot(saveModal.snapshot);
      const newPreset: UserPreset = {
        id: createPresetId(),
        name,
        createdAt: now,
        updatedAt: now,
        snapshot: cloned,
      };
      const prepared = prepareSnapshotForDb(cloned);
      await saveProductToDb({
        id: newPreset.id,
        name: newPreset.name,
        snapshot: prepared.snapshot,
        gpxAttachments: prepared.gpxAttachments,
      });
      dispatch({
        type: "ADD_PRESET",
        preset: newPreset,
        setActive: saveModal.mode === "create",
      });
      setSaveModal(null);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not save product.",
      );
    } finally {
      setIsBusy(false);
    }
  }

  async function performOverwriteProduct(
    presetId: string,
    snapshot: PresetSnapshot,
    confirmLocked: boolean,
  ) {
    setIsBusy(true);
    setActionError(null);
    try {
      const cloned = cloneSnapshot(snapshot);
      const prepared = prepareSnapshotForDb(cloned);
      await updateProductInDb(
        presetId,
        {
          snapshot: prepared.snapshot,
          gpxAttachments: prepared.gpxAttachments,
        },
        confirmLocked,
      );
      dispatch({
        type: "UPDATE_PRESET",
        presetId,
        snapshot: cloned,
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not update product.",
      );
    } finally {
      setIsBusy(false);
    }
  }

  function handleSaveModalOverwrite(existingPreset: UserPreset) {
    if (!saveModal) return;
    const snap = cloneSnapshot(saveModal.snapshot);
    setSaveModal(null);
    if (isItemLocked("products", existingPreset.id)) {
      setConfirmState({
        kind: "overwrite-from-save",
        preset: existingPreset,
        snapshot: snap,
        isLocked: true,
      });
      return;
    }
    void performOverwriteProduct(existingPreset.id, snap, false);
  }

  async function performRenameProduct(
    preset: UserPreset,
    newName: string,
    confirmLocked: boolean,
  ) {
    setIsBusy(true);
    setActionError(null);
    try {
      await updateProductInDb(preset.id, { name: newName }, confirmLocked);
      dispatch({
        type: "RENAME_PRESET",
        presetId: preset.id,
        name: newName,
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not rename product.",
      );
    } finally {
      setIsBusy(false);
    }
  }

  async function handleConfirmAction() {
    if (!confirmState) return;
    const current = confirmState;
    setConfirmState(null);

    if (current.kind === "load") {
      dispatch({
        type: "APPLY_PRESET",
        presetId: current.preset.id,
      });
      return;
    }

    if (current.kind === "update") {
      await performOverwriteProduct(
        current.preset.id,
        captureCurrentSnapshot(),
        current.isLocked,
      );
      return;
    }

    if (current.kind === "overwrite-from-save") {
      await performOverwriteProduct(
        current.preset.id,
        current.snapshot,
        current.isLocked,
      );
      return;
    }

    if (current.kind === "rename-locked") {
      await performRenameProduct(current.preset, current.newName, true);
      return;
    }

    if (current.kind === "set-default") {
      setIsBusy(true);
      setActionError(null);
      try {
        const cloned = cloneSnapshot(current.preset.snapshot);
        const prepared = prepareSnapshotForDb(cloned);
        await updateProductInDb(
          DEFAULT_PRESET_ID,
          {
            snapshot: prepared.snapshot,
            gpxAttachments: prepared.gpxAttachments,
          },
          current.isLocked,
        );
        dispatch({
          type: "SET_DEFAULT_PRESET",
          snapshot: cloned,
        });
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : "Could not update DEFAULT.",
        );
      } finally {
        setIsBusy(false);
      }
      return;
    }

    if (current.kind === "delete") {
      setIsBusy(true);
      setActionError(null);
      try {
        await deleteProductFromDb(current.preset.id, current.isLocked);
        dispatch({
          type: "REMOVE_PRESET",
          presetId: current.preset.id,
        });
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : "Could not delete product.",
        );
      } finally {
        setIsBusy(false);
      }
    }
  }

  return (
    <section className="panel-block presets-section">
      <h2>Products</h2>
      <p className="presets-note">
        Save snapshots of your complete product setup (location, layout,
        template, theme, layers, markers, GPS routes, and route styling). The
        app always opens to <strong>DEFAULT</strong>.
      </p>

      {actionError ? (
        <p className="routes-section__error" role="alert">
          {actionError}
        </p>
      ) : null}

      <div className="presets-toolbar">
        <button
          type="button"
          className="presets-new-btn"
          onClick={handleOpenNewPreset}
          disabled={isBusy}
        >
          <AddIcon aria-hidden="true" />
          <span>New Product</span>
        </button>
      </div>

      <div className="presets-list" role="list" aria-label="Saved products">
        {sortedPresets.map((preset) => {
          const isDefault = preset.id === DEFAULT_PRESET_ID;
          const isLoaded = preset.id === activePresetId;
          const isHighlighted = preset.id === highlightedPresetId;
          const isLocked = isItemLocked("products", preset.id);
          const meta = presetMetaById.get(preset.id);
          const palette = meta?.palette ?? [];
          const layoutName = meta?.layoutName ?? preset.snapshot.form.layout;

          return (
            <div
              key={preset.id}
              className={`preset-card${isLoaded ? " is-selected" : ""}${
                isHighlighted ? " is-highlighted" : ""
              }${isDefault ? " is-default" : ""}`}
              role="listitem"
            >
              <button
                type="button"
                className="preset-card-main"
                onClick={() =>
                  setHighlightedPresetId((prev) =>
                    prev === preset.id ? null : preset.id,
                  )
                }
                aria-pressed={isHighlighted}
              >
                <div className="preset-card-swatch" aria-hidden="true">
                  {palette.map((color, idx) => (
                    <span
                      key={`${preset.id}-${color}-${idx}`}
                      className="preset-card-swatch-chip"
                      style={{ backgroundColor: color }}
                      title={color}
                    />
                  ))}
                </div>

                <div className="preset-card-meta">
                  <div className="preset-card-title-row">
                    <span className="preset-card-name">{preset.name}</span>
                    {isLocked ? (
                      <span
                        className="item-lock-indicator"
                        title="Locked — extra confirmation required before editing or deleting"
                        aria-label="Locked"
                      >
                        <LockIcon aria-hidden="true" />
                      </span>
                    ) : null}
                    {isDefault ? (
                      <span className="preset-default-badge">Startup</span>
                    ) : null}
                    {isLoaded ? (
                      <span className="preset-active-badge">Loaded</span>
                    ) : null}
                  </div>
                  <span className="preset-card-layout" title={layoutName}>
                    {layoutName}
                  </span>
                </div>
              </button>

              <div className="preset-card-actions">
                <button
                  type="button"
                  className="preset-action-btn preset-action-btn--load"
                  onClick={() => setConfirmState({ kind: "load", preset })}
                  title={`Load "${preset.name}" onto the map`}
                  aria-label={`Load ${preset.name}`}
                >
                  <CheckIcon aria-hidden="true" />
                  <span>Load</span>
                </button>

                <button
                  type="button"
                  className="preset-action-btn"
                  disabled={isBusy}
                  onClick={() => {
                    if (!requireSignedIn("update products")) return;
                    setConfirmState({
                      kind: "update",
                      preset,
                      isLocked,
                    });
                  }}
                  title={`Overwrite "${preset.name}" with current settings`}
                  aria-label={`Update ${preset.name}`}
                >
                  <RefreshIcon aria-hidden="true" />
                  <span>Update</span>
                </button>

                {!isDefault ? (
                  <button
                    type="button"
                    className="preset-action-btn"
                    disabled={isBusy}
                    onClick={() => {
                      if (!requireSignedIn("update the DEFAULT product")) return;
                      setConfirmState({
                        kind: "set-default",
                        preset,
                        isLocked: isItemLocked("products", DEFAULT_PRESET_ID),
                      });
                    }}
                    title={`Copy "${preset.name}" into DEFAULT`}
                    aria-label={`Set ${preset.name} as DEFAULT`}
                  >
                    <StarIcon aria-hidden="true" />
                    <span>Set Default</span>
                  </button>
                ) : null}

                {!isDefault ? (
                  <button
                    type="button"
                    className="preset-action-btn preset-action-btn--icon"
                    disabled={isBusy}
                    onClick={() => {
                      if (!requireSignedIn("rename products")) return;
                      setRenamePreset(preset);
                    }}
                    title={`Rename "${preset.name}"`}
                    aria-label={`Rename ${preset.name}`}
                  >
                    <EditIcon aria-hidden="true" />
                  </button>
                ) : null}

                <button
                  type="button"
                  className="preset-action-btn preset-action-btn--icon"
                  disabled={isBusy}
                  onClick={() => handleOpenDuplicate(preset)}
                  title={`Duplicate "${preset.name}"`}
                  aria-label={`Duplicate ${preset.name}`}
                >
                  <CopyIcon aria-hidden="true" />
                </button>

                {!isDefault ? (
                  <button
                    type="button"
                    className="preset-action-btn preset-action-btn--icon preset-action-btn--delete"
                    disabled={isBusy}
                    onClick={() => {
                      if (!requireSignedIn("delete products")) return;
                      setConfirmState({
                        kind: "delete",
                        preset,
                        isLocked,
                      });
                    }}
                    title={`Delete "${preset.name}"`}
                    aria-label={`Delete ${preset.name}`}
                  >
                    <TrashIcon aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {saveModal ? (
        <SavePresetModal
          title={
            saveModal.mode === "duplicate"
              ? `Duplicate "${saveModal.sourceName}"`
              : "New Product"
          }
          suggestedName={saveModal.suggestedName}
          existingPresets={sortedPresets}
          onCreate={(name) => void handleSaveModalCreate(name)}
          onOverwrite={handleSaveModalOverwrite}
          onCancel={() => setSaveModal(null)}
        />
      ) : null}

      {renamePreset ? (
        <RenamePresetModal
          preset={renamePreset}
          existingPresets={presets}
          onRename={(newName) => {
            const target = renamePreset;
            setRenamePreset(null);
            if (isItemLocked("products", target.id)) {
              setConfirmState({
                kind: "rename-locked",
                preset: target,
                newName,
              });
              return;
            }
            void performRenameProduct(target, newName, false);
          }}
          onCancel={() => setRenamePreset(null)}
        />
      ) : null}

      {confirmState?.kind === "load" ? (
        <ConfirmModal
          title="Load Product"
          message={`Load "${confirmState.preset.name}"? Any unsaved changes to your current product setup will be replaced.`}
          confirmLabel="Load Product"
          cancelLabel="Cancel"
          onConfirm={() => void handleConfirmAction()}
          onCancel={() => setConfirmState(null)}
        />
      ) : null}

      {confirmState?.kind === "update" ? (
        <ConfirmModal
          title={
            confirmState.isLocked
              ? "Locked Product — Confirm Overwrite"
              : "Overwrite Product"
          }
          message={
            confirmState.isLocked
              ? `"${confirmState.preset.name}" is LOCKED to protect against accidental changes.\n\nConfirm that you want to overwrite it with your current product settings?`
              : `Overwrite "${confirmState.preset.name}" with your current product settings?`
          }
          confirmLabel={
            confirmState.isLocked ? "Overwrite Locked Product" : "Overwrite"
          }
          cancelLabel="Cancel"
          destructive={confirmState.isLocked}
          onConfirm={() => void handleConfirmAction()}
          onCancel={() => setConfirmState(null)}
        />
      ) : null}

      {confirmState?.kind === "overwrite-from-save" ? (
        <ConfirmModal
          title="Locked Product — Confirm Overwrite"
          message={`"${confirmState.preset.name}" is LOCKED to protect against accidental changes.\n\nConfirm that you want to overwrite it?`}
          confirmLabel="Overwrite Locked Product"
          cancelLabel="Cancel"
          destructive
          onConfirm={() => void handleConfirmAction()}
          onCancel={() => setConfirmState(null)}
        />
      ) : null}

      {confirmState?.kind === "rename-locked" ? (
        <ConfirmModal
          title="Locked Product — Confirm Rename"
          message={`"${confirmState.preset.name}" is LOCKED.\n\nConfirm renaming it to "${confirmState.newName}"?`}
          confirmLabel="Rename Locked Product"
          cancelLabel="Cancel"
          destructive
          onConfirm={() => void handleConfirmAction()}
          onCancel={() => setConfirmState(null)}
        />
      ) : null}

      {confirmState?.kind === "set-default" ? (
        <ConfirmModal
          title={
            confirmState.isLocked
              ? "Locked DEFAULT — Confirm Overwrite"
              : "Overwrite DEFAULT Product"
          }
          message={
            confirmState.isLocked
              ? `DEFAULT is LOCKED to protect against accidental changes.\n\nCopy all settings from "${confirmState.preset.name}" into DEFAULT anyway?`
              : `Copy all settings from "${confirmState.preset.name}" into DEFAULT?\n\n"${confirmState.preset.name}" will remain in your product list.`
          }
          confirmLabel={
            confirmState.isLocked ? "Overwrite Locked DEFAULT" : "Set as DEFAULT"
          }
          cancelLabel="Cancel"
          destructive={confirmState.isLocked}
          onConfirm={() => void handleConfirmAction()}
          onCancel={() => setConfirmState(null)}
        />
      ) : null}

      {confirmState?.kind === "delete" ? (
        <ConfirmModal
          title={
            confirmState.isLocked
              ? "Locked Product — Confirm Deletion"
              : "Delete Product"
          }
          message={
            confirmState.isLocked
              ? `"${confirmState.preset.name}" is LOCKED to protect against accidental deletion.\n\nAre you sure you want to permanently delete this locked product?`
              : `Delete product "${confirmState.preset.name}"? This cannot be undone.`
          }
          confirmLabel={confirmState.isLocked ? "Delete Locked Product" : "Delete"}
          cancelLabel="Cancel"
          destructive
          onConfirm={() => void handleConfirmAction()}
          onCancel={() => setConfirmState(null)}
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
    </section>
  );
}

