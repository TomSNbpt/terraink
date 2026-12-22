import { useEffect, useMemo, useRef, useState } from "react";
import { usePosterContext } from "@/features/poster/ui/PosterContext";
import { useCatalog } from "@/features/db/ui/CatalogContext";
import { useAuth } from "@/features/auth/ui/AuthContext";
import {
  createCustomLayoutOption,
  defaultLayoutId,
  formatLayoutDimensions,
  mergeLayoutGroups,
} from "@/features/layout/infrastructure/layoutRepository";
import {
  DISPLAY_PALETTE_KEYS,
  type ResolvedTheme,
  type SavedTheme,
  type ThemeColors,
  type ThemeOption,
} from "@/features/theme/domain/types";
import { getThemeColorByPath } from "@/features/theme/domain/colorPaths";
import { createFallbackThemeOption } from "@/features/theme/domain/colorSuggestions";
import { normalizeHexColor } from "@/shared/utils/color";
import LayoutCard from "@/features/layout/ui/LayoutCard";
import LayoutGuidesSection from "@/features/layout/ui/LayoutGuidesSection";
import CreateTemplateForm from "@/features/layout/ui/CreateTemplateForm";
import ThemeCard from "@/features/theme/ui/ThemeCard";
import ThemePickerView from "@/features/theme/ui/ThemePickerView";
import ThemeDesignerPanel from "@/features/theme-designer/ui/ThemeDesignerPanel";
import SaveThemeModal from "@/features/theme/ui/SaveThemeModal";
import SaveChoiceModal from "@/features/theme/ui/SaveChoiceModal";
import ConfirmModal from "@/shared/ui/ConfirmModal";
import { AddIcon, DesignerIcon } from "@/shared/ui/Icons";
import type {
  DesignerMessage,
  GeneratedTheme,
  ResolvedRouteOverlay,
  ThemeDesignerSession,
} from "@/features/theme-designer/domain/types";
import type {
  CustomTemplate,
  Layout,
  LayoutGroup,
} from "@/features/layout/domain/types";
import type { PosterForm } from "@/features/poster/application/posterReducer";
import { COLOR_ADJUST_DEFAULTS } from "@/features/poster/application/colorAdjustFields";
import type { ElevationProfileConfig } from "@/features/poster/domain/elevationProfile";
import MapDimensionFields from "./MapDimensionFields";
import RenderingSection from "./RenderingSection";
import TerrainSection from "./TerrainSection";

interface MapSettingsSectionProps {
  mode: "layout" | "theme";
  activeMobileTab?: string;
  form: PosterForm;
  onChange: (
    event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => void;
  onSetField: (name: string, value: string) => void;
  onNumericFieldBlur: (event: React.FocusEvent<HTMLInputElement>) => void;
  onThemeChange: (themeId: string) => void;
  onLayoutChange: (layoutId: string) => void;
  onResetColors: () => void;
  onElevationProfileChange: (next: ElevationProfileConfig) => void;
  selectedTheme: ResolvedTheme;
  effectiveTheme: ResolvedTheme;
  themeOptions: ThemeOption[];
  layoutGroups: LayoutGroup[];
  minPosterCm: number;
  maxPosterCm: number;
  customColors: Record<string, string>;
  savedThemes: SavedTheme[];
  deletedBuiltinThemeIds: string[];
  onAddSavedTheme: (theme: SavedTheme) => void;
  onUpdateSavedTheme: (themeId: string, changes: Partial<SavedTheme>) => void;
  onRemoveSavedTheme: (themeId: string) => void;
  onDeleteBuiltinTheme: (themeId: string) => void;
  onSetCustomColors: (colors: Record<string, string>) => void;
  themeDesigner: ThemeDesignerSession;
  onAddDesignerMessage: (message: DesignerMessage) => void;
  onAddDesignerResponse: (
    message: DesignerMessage,
    themes: GeneratedTheme[],
  ) => void;
  onAddAiRouteOverlay: (overlay: ResolvedRouteOverlay) => void;
  onSelectGeneratedTheme: (themeId: string | null) => void;
  onMarkGeneratedThemeSaved: (
    generatedThemeId: string,
    savedThemeId: string,
  ) => void;
  onClearThemeDesigner: () => void;
}

export default function MapSettingsSection({
  mode,
  activeMobileTab,
  form,
  onChange,
  onSetField,
  onNumericFieldBlur,
  onThemeChange,
  onLayoutChange,
  onResetColors,
  onElevationProfileChange,
  selectedTheme,
  effectiveTheme,
  themeOptions,
  layoutGroups,
  minPosterCm,
  maxPosterCm,
  customColors,
  savedThemes,
  deletedBuiltinThemeIds,
  onAddSavedTheme,
  onUpdateSavedTheme,
  onRemoveSavedTheme,
  onDeleteBuiltinTheme,
  onSetCustomColors,
  themeDesigner,
  onAddDesignerMessage,
  onAddDesignerResponse,
  onAddAiRouteOverlay,
  onSelectGeneratedTheme,
  onMarkGeneratedThemeSaved,
  onClearThemeDesigner,
}: MapSettingsSectionProps) {
  const { state, dispatch, setPreviewThemeId, isThemeDesignDirty } =
    usePosterContext();
  const {
    dbThemes,
    isItemLocked,
    saveLayoutToDb,
    deleteLayoutFromDb,
    saveThemeToDb,
    updateThemeInDb,
    dbLayouts,
  } = useCatalog();
  const { user, signInWithGoogle } = useAuth();

  const [isThemePickerOpen, setIsThemePickerOpen] = useState(false);
  const [isThemeDesignerOpen, setIsThemeDesignerOpen] = useState(false);
  const [isTemplatePickerOpen, setIsTemplatePickerOpen] = useState(false);
  const [isCreatingTemplate, setIsCreatingTemplate] = useState(false);
  const [pendingLoadTemplate, setPendingLoadTemplate] = useState<Layout | null>(
    null,
  );
  const [pendingDeleteTemplate, setPendingDeleteTemplate] =
    useState<Layout | null>(null);
  const [isSaveModalOpen, setIsSaveModalOpen] = useState(false);
  const [isSaveChoiceModalOpen, setIsSaveChoiceModalOpen] = useState(false);
  const [isLockedOverwriteConfirmOpen, setIsLockedOverwriteConfirmOpen] =
    useState(false);
  const [authPromptMessage, setAuthPromptMessage] = useState<string | null>(
    null,
  );
  const [actionError, setActionError] = useState<string | null>(null);

  const layoutGroupsRef = useRef<HTMLDivElement | null>(null);
  const themeBeforePickerRef = useRef<{
    themeId: string;
    customColors: Record<string, string>;
    activeGeneratedThemeId: string | null;
  } | null>(null);

  const mergedLayoutGroups = useMemo(
    () => mergeLayoutGroups(layoutGroups, state.customTemplates),
    [layoutGroups, state.customTemplates],
  );

  const layoutOptions = useMemo(
    () => mergedLayoutGroups.flatMap((g) => g.options),
    [mergedLayoutGroups],
  );

  const existingTemplateIds = useMemo(
    () => new Set(layoutOptions.map((option) => option.id)),
    [layoutOptions],
  );

  const selectedLayoutOption = useMemo(() => {
    const match = layoutOptions.find((lo) => lo.id === form.layout);
    if (match) return match;
    return createCustomLayoutOption(
      Number(form.width),
      Number(form.height),
      form.customSizeUnit ?? "in",
    );
  }, [
    form.customSizeUnit,
    form.height,
    form.layout,
    form.width,
    layoutOptions,
  ]);

  const selectedLayoutDescription =
    selectedLayoutOption.id === "custom"
      ? "Your custom template."
      : selectedLayoutOption.description?.trim() || "No description available.";

  const visibleThemeOptions = useMemo(() => {
    if (deletedBuiltinThemeIds.length === 0) return themeOptions;
    const deletedSet = new Set(deletedBuiltinThemeIds);
    return themeOptions.filter((option) => !deletedSet.has(option.id));
  }, [deletedBuiltinThemeIds, themeOptions]);

  const activeGeneratedTheme = useMemo(
    () =>
      themeDesigner.activeGeneratedThemeId
        ? (themeDesigner.generatedThemes.find(
            (t) => t.id === themeDesigner.activeGeneratedThemeId,
          ) ?? null)
        : null,
    [themeDesigner.activeGeneratedThemeId, themeDesigner.generatedThemes],
  );

  const selectedThemeOption = useMemo(() => {
    if (activeGeneratedTheme) {
      const palette = DISPLAY_PALETTE_KEYS.map(
        (key) => getThemeColorByPath(activeGeneratedTheme.colors, key) || "",
      );
      return {
        id: activeGeneratedTheme.id,
        name: activeGeneratedTheme.name,
        description: activeGeneratedTheme.description,
        palette,
      };
    }
    const matchingOption = visibleThemeOptions.find(
      (t) => t.id === form.theme,
    );
    if (matchingOption) return matchingOption;
    const matchingSaved = savedThemes.find((t) => t.id === form.theme);
    if (matchingSaved) {
      const palette = DISPLAY_PALETTE_KEYS.map(
        (key) => getThemeColorByPath(matchingSaved.colors, key) || "",
      );
      return {
        id: matchingSaved.id,
        name: matchingSaved.name,
        description: matchingSaved.description,
        palette,
      };
    }
    return createFallbackThemeOption(form.theme, selectedTheme);
  }, [
    activeGeneratedTheme,
    form.theme,
    savedThemes,
    selectedTheme,
    visibleThemeOptions,
  ]);

  const hasCustomColors = useMemo(
    () =>
      DISPLAY_PALETTE_KEYS.some((key) => {
        const override = normalizeHexColor(customColors[key]);
        if (!override) return false;
        const original = normalizeHexColor(
          getThemeColorByPath(selectedTheme, key),
        );
        return override !== original;
      }),
    [customColors, selectedTheme],
  );

  const isOnSavedTheme = savedThemes.some((t) => t.id === form.theme);
  const isOnDbTheme = dbThemes.some((t) => t.id === form.theme);

  useEffect(() => {
    if (activeMobileTab && activeMobileTab !== "layout") {
      setIsTemplatePickerOpen(false);
      setIsCreatingTemplate(false);
    }
    if (activeMobileTab && activeMobileTab !== "theme") {
      setIsThemePickerOpen(false);
      setIsThemeDesignerOpen(false);
    }
  }, [activeMobileTab]);

  useEffect(() => {
    if (!isTemplatePickerOpen || isCreatingTemplate) {
      return;
    }
    const frameId = window.requestAnimationFrame(() => {
      const selectedLayoutCard =
        layoutGroupsRef.current?.querySelector<HTMLElement>(
          ".layout-card.is-selected",
        );
      selectedLayoutCard?.scrollIntoView({
        behavior: "auto",
        block: "nearest",
        inline: "start",
      });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [isTemplatePickerOpen, isCreatingTemplate]);

  async function handleSaveGeneratedTheme(
    generatedTheme: GeneratedTheme,
    name: string,
    description: string,
  ) {
    const colorsSnapshot: ThemeColors = {
      ui: { ...generatedTheme.colors.ui },
      map: {
        ...generatedTheme.colors.map,
        roads: { ...generatedTheme.colors.map.roads },
      },
    };
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48);
    const id = slug
      ? `${slug}_${Math.random().toString(36).slice(2, 6)}`
      : `saved-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    if (user) {
      setActionError(null);
      try {
        const saved = await saveThemeToDb({
          id,
          name,
          description,
          colors: colorsSnapshot,
        });
        onMarkGeneratedThemeSaved(generatedTheme.id, saved.id);
        return;
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : "Could not save theme.",
        );
      }
    }

    const newTheme: SavedTheme = {
      id,
      name,
      description,
      colors: colorsSnapshot,
      savedAt: new Date().toISOString(),
    };
    onAddSavedTheme(newTheme);
    onMarkGeneratedThemeSaved(generatedTheme.id, id);
  }

  function buildSuggestedThemeName(): string {
    const baseName = (
      selectedThemeOption.name ||
      selectedTheme.name ||
      "Theme"
    ).trim();
    const now = new Date();
    const pad = (n: number, width = 2) => String(n).padStart(width, "0");
    const stamp =
      `${now.getFullYear()}` +
      `${pad(now.getMonth() + 1)}` +
      `${pad(now.getDate())}` +
      `${pad(now.getHours())}` +
      `${pad(now.getMinutes())}` +
      `${pad(now.getSeconds())}`;
    return `${baseName}-${stamp}`;
  }

  function buildThemeColorsSnapshot(): ThemeColors {
    const primaryRoute = state.routes[0] ?? state.routeDefaults;
    const routeColor = normalizeHexColor(primaryRoute?.color) || "";
    const routeOutlineColor = primaryRoute?.outlineEnabled
      ? normalizeHexColor(primaryRoute.outlineColor) || ""
      : "";
    const hillshadeShadow =
      normalizeHexColor(state.form.hillshadeShadowColor) || "";
    const hillshadeHighlight =
      normalizeHexColor(state.form.hillshadeHighlightColor) || "";

    return {
      ui: { ...effectiveTheme.ui },
      map: {
        ...effectiveTheme.map,
        roads: { ...effectiveTheme.map.roads },
      },
      ...(routeColor || routeOutlineColor
        ? {
            route: {
              ...(routeColor ? { color: routeColor } : {}),
              ...(routeOutlineColor
                ? { outlineColor: routeOutlineColor }
                : {}),
            },
          }
        : {}),
      ...(hillshadeShadow || hillshadeHighlight
        ? {
            hillshade: {
              ...(hillshadeShadow ? { shadow: hillshadeShadow } : {}),
              ...(hillshadeHighlight ? { highlight: hillshadeHighlight } : {}),
            },
          }
        : {}),
    };
  }

  function handleOpenSaveThemeModal() {
    setActionError(null);
    if (!user) {
      setAuthPromptMessage(
        "Sign in with Google to save or update themes in the database.",
      );
      return;
    }
    if (isOnSavedTheme || isOnDbTheme) {
      setIsSaveChoiceModalOpen(true);
      return;
    }
    setIsSaveModalOpen(true);
  }

  async function executeOverwriteTheme(confirmLocked: boolean) {
    const colorsSnapshot = buildThemeColorsSnapshot();
    setActionError(null);
    try {
      if (isOnDbTheme) {
        await updateThemeInDb(
          form.theme,
          { colors: colorsSnapshot },
          confirmLocked,
        );
      } else {
        onUpdateSavedTheme(form.theme, {
          colors: colorsSnapshot,
          savedAt: new Date().toISOString(),
        });
      }
      onResetColors();
      dispatch({ type: "SET_FORM_FIELDS", fields: COLOR_ADJUST_DEFAULTS });
      setIsSaveChoiceModalOpen(false);
      setIsLockedOverwriteConfirmOpen(false);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not update theme.",
      );
    }
  }

  function handleChooseSaveOverwrite() {
    if (isOnDbTheme && isItemLocked("themes", form.theme)) {
      setIsSaveChoiceModalOpen(false);
      setIsLockedOverwriteConfirmOpen(true);
      return;
    }
    void executeOverwriteTheme(false);
  }

  async function handleConfirmSaveTheme(name: string, description: string) {
    const colorsSnapshot = buildThemeColorsSnapshot();
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48);
    const uniqueSuffix = Math.random().toString(36).slice(2, 6);
    const id =
      slug && !dbThemes.some((t) => t.id === slug)
        ? slug
        : `${slug || "theme"}_${uniqueSuffix}`;
    setActionError(null);
    try {
      const saved = await saveThemeToDb({
        id,
        name,
        description,
        colors: colorsSnapshot,
      });
      onThemeChange(saved.id);
      onResetColors();
      dispatch({ type: "SET_FORM_FIELDS", fields: COLOR_ADJUST_DEFAULTS });
      setIsSaveModalOpen(false);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not save theme.",
      );
    }
  }

  function handleRequestLoadTemplate(layoutOption: Layout) {
    if (layoutOption.id === form.layout) {
      setIsTemplatePickerOpen(false);
      return;
    }
    setPendingLoadTemplate(layoutOption);
  }

  function handleConfirmLoadTemplate() {
    if (!pendingLoadTemplate) return;
    const targetId = pendingLoadTemplate.id;
    setPendingLoadTemplate(null);
    onLayoutChange(targetId);
    setIsTemplatePickerOpen(false);
  }

  async function handleCreateCustomTemplate(template: CustomTemplate) {
    if (!user) {
      setAuthPromptMessage(
        "Sign in with Google to save new layouts to the database.",
      );
      return;
    }
    setActionError(null);
    try {
      await saveLayoutToDb({
        id: template.id,
        categoryId: template.categoryId || "custom",
        categoryName: template.categoryName || "Custom",
        name: template.name,
        description: template.description ?? "",
        width: template.width,
        height: template.height,
        unit: template.unit,
        posterWidthCm: template.widthCm,
        posterHeightCm: template.heightCm,
        guides: null,
      });
      setIsCreatingTemplate(false);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not save layout.",
      );
    }
  }

  async function handleConfirmDeleteTemplate() {
    if (!pendingDeleteTemplate) return;
    const templateId = pendingDeleteTemplate.id;
    const inDb = dbLayouts.some((l) => l.id === templateId);
    if (inDb) {
      if (!user) {
        setPendingDeleteTemplate(null);
        setAuthPromptMessage(
          "Sign in with Google to delete layouts from the database.",
        );
        return;
      }
      setActionError(null);
      try {
        await deleteLayoutFromDb(
          templateId,
          isItemLocked("layouts", templateId),
        );
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : "Could not delete layout.",
        );
        setPendingDeleteTemplate(null);
        return;
      }
    }
    if (form.layout === templateId) {
      onLayoutChange(defaultLayoutId);
    }
    dispatch({ type: "REMOVE_CUSTOM_TEMPLATE", templateId });
    setPendingDeleteTemplate(null);
  }

  function handleOpenThemePicker() {
    themeBeforePickerRef.current = {
      themeId: form.theme,
      customColors: { ...customColors },
      activeGeneratedThemeId: themeDesigner.activeGeneratedThemeId,
    };
    setIsThemeDesignerOpen(false);
    setIsThemePickerOpen(true);
  }

  function handleDoneThemePicker() {
    setPreviewThemeId(null);
    themeBeforePickerRef.current = null;
    setIsThemeDesignerOpen(false);
    setIsThemePickerOpen(false);
  }

  function handleCancelThemePicker() {
    setPreviewThemeId(null);
    const snapshot = themeBeforePickerRef.current;
    themeBeforePickerRef.current = null;
    if (snapshot) {
      if (form.theme !== snapshot.themeId) {
        onThemeChange(snapshot.themeId);
        onSetCustomColors(snapshot.customColors);
      }
      if (
        themeDesigner.activeGeneratedThemeId !==
        snapshot.activeGeneratedThemeId
      ) {
        onSelectGeneratedTheme(snapshot.activeGeneratedThemeId);
      }
    }
    setIsThemeDesignerOpen(false);
    setIsThemePickerOpen(false);
  }

  function handleOpenTemplatePicker() {
    setIsCreatingTemplate(false);
    setIsTemplatePickerOpen(true);
  }

  function handleCloseTemplatePicker() {
    setIsCreatingTemplate(false);
    setIsTemplatePickerOpen(false);
  }

  const generatedThemeCount = themeDesigner.generatedThemes.length;

  return (
    <section className="panel-block">
      {mode === "theme" ? (
        <div className="map-settings-theme-part">
          {isThemeDesignerOpen ? (
            <ThemeDesignerPanel
              session={themeDesigner}
              savedThemes={savedThemes}
              currentMapTheme={effectiveTheme}
              onClose={() => setIsThemeDesignerOpen(false)}
              onAddUserMessage={onAddDesignerMessage}
              onAddAssistantResponse={onAddDesignerResponse}
              onAddAiRouteOverlay={onAddAiRouteOverlay}
              onSelectGeneratedTheme={onSelectGeneratedTheme}
              onSaveGeneratedTheme={handleSaveGeneratedTheme}
              onClearSession={onClearThemeDesigner}
            />
          ) : isThemePickerOpen ? (
            <>
              <div className="template-picker-header">
                <div className="layout-summary-copy">
                  <p className="section-summary-label">THEME</p>
                </div>
                <div className="theme-picker-header-actions">
                  <button
                    type="button"
                    className="theme-picker-cancel-btn"
                    onClick={handleCancelThemePicker}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="theme-edit-done-btn"
                    onClick={handleDoneThemePicker}
                  >
                    Done
                  </button>
                </div>
              </div>

              <div className="theme-designer-launch-row">
                <button
                  type="button"
                  className="theme-designer-launch-btn"
                  onClick={() => setIsThemeDesignerOpen(true)}
                >
                  <DesignerIcon aria-hidden="true" />
                  <span>
                    Theme Designer
                    {generatedThemeCount > 0 ? ` · ${generatedThemeCount}` : ""}
                  </span>
                </button>
              </div>

              <ThemePickerView
                isActive={activeMobileTab === "theme" && isThemePickerOpen}
                themeId={form.theme}
                selectedTheme={selectedTheme}
                themeOptions={themeOptions}
                savedThemes={savedThemes}
                deletedBuiltinThemeIds={deletedBuiltinThemeIds}
                themeDesigner={themeDesigner}
                onThemeChange={onThemeChange}
                onRemoveSavedTheme={onRemoveSavedTheme}
                onDeleteBuiltinTheme={onDeleteBuiltinTheme}
                onSetCustomColors={onSetCustomColors}
              />
            </>
          ) : (
            <>
              {actionError ? (
                <p className="routes-section__error" role="alert">
                  {actionError}
                </p>
              ) : null}

              <div className="design-color-editor-header map-style-theme-header">
                <p className="section-summary-label">THEME</p>
                <div className="theme-edit-actions">
                  <button
                    type="button"
                    className="theme-save-btn"
                    onClick={handleOpenSaveThemeModal}
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    className="theme-reset-all-btn"
                    onClick={onResetColors}
                    disabled={!hasCustomColors}
                  >
                    Reset All
                  </button>
                </div>
              </div>

              <div className="template-current-card-wrap map-style-current-theme-wrap">
                <ThemeCard
                  themeOption={selectedThemeOption}
                  isSelected
                  outlineState={isThemeDesignDirty ? "red" : "green"}
                  isLocked={isItemLocked("themes", selectedThemeOption.id)}
                  onClick={handleOpenThemePicker}
                  title="Click to browse and switch themes"
                />
                <p className="template-current-description">
                  {selectedThemeOption.description?.trim() ||
                    "Click to browse and switch themes."}
                </p>
              </div>

              <div className="terrain-layers-group map-style-units-block">
                <h3 className="map-details-subtitle">Units</h3>
                <div
                  className="overlay-gradient-tabs elevation-profile-unit-tabs"
                  role="tablist"
                  aria-label="Distance and elevation units"
                >
                  {(["ft", "m"] as const).map((unit) => {
                    const isSelected = form.elevationProfile.unit === unit;
                    return (
                      <button
                        key={unit}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        className={`overlay-gradient-tab${isSelected ? " is-active" : ""}`}
                        onClick={() =>
                          onElevationProfileChange({
                            ...form.elevationProfile,
                            unit,
                          })
                        }
                      >
                        <span>
                          {unit === "ft" ? "Feet (ft)" : "Meters (m)"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <RenderingSection
                config={form.artisticRendering}
                includePapercut={form.includePapercut}
                includeWatercolor={form.includeWatercolor}
                onChange={(artisticRendering) =>
                  dispatch({
                    type: "SET_ARTISTIC_RENDERING",
                    artisticRendering,
                  })
                }
              />

              <TerrainSection
                form={form}
                effectiveTheme={effectiveTheme}
                unit={form.elevationProfile.unit}
                onChange={onChange}
                onSetField={onSetField}
              />
            </>
          )}
        </div>
      ) : null}

      {mode === "layout" ? (
        <div className="map-settings-layout-part">
          <h2>Layout</h2>

          {actionError ? (
            <p className="routes-section__error" role="alert">
              {actionError}
            </p>
          ) : null}

          {isTemplatePickerOpen ? (
            isCreatingTemplate ? (
              <CreateTemplateForm
                layoutGroups={mergedLayoutGroups}
                existingTemplateIds={existingTemplateIds}
                onCreateTemplate={(template) =>
                  void handleCreateCustomTemplate(template)
                }
                onCancel={() => setIsCreatingTemplate(false)}
              />
            ) : (
              <>
                <div className="template-picker-header">
                  <div className="layout-summary-copy">
                    <p className="section-summary-label">TEMPLATE</p>
                    <p className="theme-interaction-hint">
                      Double-click a template to load
                    </p>
                  </div>
                  <button
                    type="button"
                    className="theme-edit-done-btn"
                    onClick={handleCloseTemplatePicker}
                  >
                    Done
                  </button>
                </div>

                <div className="layout-inline-groups" ref={layoutGroupsRef}>
                  {mergedLayoutGroups.map((group) => (
                    <section key={group.id} className="layout-inline-group">
                      <h3>{group.name}</h3>
                      <div className="layout-inline-list card-scroll-list">
                        {group.options.map((layoutOption) => (
                          <LayoutCard
                            key={layoutOption.id}
                            layoutOption={layoutOption}
                            isSelected={layoutOption.id === form.layout}
                            onDoubleClick={() =>
                              handleRequestLoadTemplate(layoutOption)
                            }
                            onDelete={
                              layoutOption.isCustom
                                ? () => setPendingDeleteTemplate(layoutOption)
                                : undefined
                            }
                            title={
                              layoutOption.id === form.layout
                                ? `${layoutOption.name} (active)`
                                : `Double-click to load ${layoutOption.name}`
                            }
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>

                <div className="template-picker-create-row">
                  <button
                    type="button"
                    className="create-template-submit-btn"
                    onClick={() => setIsCreatingTemplate(true)}
                  >
                    <AddIcon aria-hidden="true" />
                    <span>CREATE NEW TEMPLATE</span>
                  </button>
                </div>
              </>
            )
          ) : (
            <>
              <p className="section-summary-label">TEMPLATE</p>

              <div className="template-current-card-wrap">
                <LayoutCard
                  layoutOption={selectedLayoutOption}
                  isSelected
                  onClick={handleOpenTemplatePicker}
                />
                <p className="template-current-description">
                  {selectedLayoutDescription}
                </p>
              </div>

              <LayoutGuidesSection />

              <div className="map-details-section">
                <h3 className="map-details-subtitle">Map Details</h3>
                <div className="map-details-card">
                  <MapDimensionFields
                    form={form}
                    minPosterCm={minPosterCm}
                    maxPosterCm={maxPosterCm}
                    onChange={onChange}
                    onNumericFieldBlur={onNumericFieldBlur}
                    showSizeFields={false}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      ) : null}

      {pendingLoadTemplate ? (
        <ConfirmModal
          title="Load Template"
          message={`Load "${pendingLoadTemplate.name}" (${formatLayoutDimensions(pendingLoadTemplate)})? This will update your map dimensions and guides.`}
          confirmLabel="Load Template"
          cancelLabel="Cancel"
          onConfirm={handleConfirmLoadTemplate}
          onCancel={() => setPendingLoadTemplate(null)}
        />
      ) : null}

      {pendingDeleteTemplate ? (
        <ConfirmModal
          title={
            isItemLocked("layouts", pendingDeleteTemplate.id)
              ? "Locked Layout — Confirm Deletion"
              : "Delete Template"
          }
          message={
            isItemLocked("layouts", pendingDeleteTemplate.id)
              ? `"${pendingDeleteTemplate.name}" is LOCKED to protect against accidental deletion.\n\nConfirm permanently deleting this layout?`
              : `Delete template "${pendingDeleteTemplate.name}"? This cannot be undone.`
          }
          confirmLabel={
            isItemLocked("layouts", pendingDeleteTemplate.id)
              ? "Delete Locked Layout"
              : "Delete Template"
          }
          cancelLabel="Cancel"
          destructive
          onConfirm={() => void handleConfirmDeleteTemplate()}
          onCancel={() => setPendingDeleteTemplate(null)}
        />
      ) : null}

      {isSaveChoiceModalOpen ? (
        <SaveChoiceModal
          themeName={selectedThemeOption.name}
          onSave={handleChooseSaveOverwrite}
          onSaveAsCopy={() => {
            setIsSaveChoiceModalOpen(false);
            setIsSaveModalOpen(true);
          }}
          onCancel={() => setIsSaveChoiceModalOpen(false)}
        />
      ) : null}

      {isSaveModalOpen ? (
        <SaveThemeModal
          suggestedName={buildSuggestedThemeName()}
          suggestedDescription={selectedThemeOption.description ?? ""}
          existingNames={[
            ...dbThemes.map((t) => t.name),
            ...savedThemes.map((t) => t.name),
          ]}
          onConfirm={(name, description) =>
            void handleConfirmSaveTheme(name, description)
          }
          onCancel={() => setIsSaveModalOpen(false)}
        />
      ) : null}

      {isLockedOverwriteConfirmOpen ? (
        <ConfirmModal
          title="Locked Theme — Confirm Overwrite"
          message={`"${selectedThemeOption.name}" is LOCKED to protect against accidental changes.\n\nConfirm overwriting its colors in the database?`}
          confirmLabel="Overwrite Locked Theme"
          cancelLabel="Cancel"
          destructive
          onConfirm={() => void executeOverwriteTheme(true)}
          onCancel={() => setIsLockedOverwriteConfirmOpen(false)}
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
