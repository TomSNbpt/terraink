import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ensureFont } from "@/core/services";
import type { PosterForm } from "@/features/poster/application/posterReducer";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import type { Route } from "@/features/routes/domain/types";
import type { OverlayGradientsConfig } from "@/features/poster/domain/overlayGradient";
import type { ElevationProfileConfig } from "@/features/poster/domain/elevationProfile";
import {
  DEFAULT_POSTER_TEXT_SCALE,
  MAX_POSTER_TEXT_SCALE,
  MAX_POSTER_TEXT_STROKE_WIDTH,
  MIN_POSTER_TEXT_SCALE,
  MIN_POSTER_TEXT_STROKE_WIDTH,
  resolvePosterTextStrokeColor,
} from "@/features/poster/domain/textLayout";
import type { FontOption } from "@/core/config";
import {
  PLACEHOLDER_EXAMPLE_CITY,
  PLACEHOLDER_EXAMPLE_COUNTRY,
} from "@/features/location/ui/constants";
import ColorPicker from "@/features/theme/ui/ColorPicker";
import InlineThemeColorPicker, {
  resolveThemeColorKeyValue,
} from "@/features/theme/ui/InlineThemeColorPicker";
import { useEyedropper } from "@/features/theme/ui/EyedropperContext";
import { EyedropperIcon, ResetIcon } from "@/shared/ui/Icons";
import { normalizeHexColor, toUniqueHexColors } from "@/shared/utils/color";
import RoutesSection from "@/features/routes/ui/RoutesSection";
import RouteStylingSection from "@/features/routes/ui/RouteStylingSection";
import OverlayGradientEditor from "./OverlayGradientEditor";
import ElevationProfileEditor from "./ElevationProfileEditor";
import TextBoxesSection from "./TextBoxesSection";
import type {
  PosterTextBox,
  PosterTextMode,
} from "@/features/poster/domain/textBoxes";

interface OverlaysSectionProps {
  form: PosterForm;
  selectedTheme: ResolvedTheme;
  effectiveTheme: ResolvedTheme;
  customColors: Record<string, string>;
  routes: Route[];
  textBoxes: PosterTextBox[];
  activeTextBoxId: string | null;
  onChange: (
    event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => void;
  onColorChange: (key: string, value: string) => void;
  onPosterTextModeChange: (mode: PosterTextMode) => void;
  onAddTextBox: (box: PosterTextBox) => void;
  onUpdateTextBox: (id: string, changes: Partial<PosterTextBox>) => void;
  onRemoveTextBox: (id: string) => void;
  onDuplicateTextBox: (id: string) => void;
  onSelectTextBox: (id: string | null) => void;
  onPosterTextScaleChange: (scale: number) => void;
  onPosterTextStrokeColorChange: (color: string) => void;
  onOverlayGradientsChange: (next: OverlayGradientsConfig) => void;
  onElevationProfileChange: (next: ElevationProfileConfig) => void;
  fontOptions: FontOption[];
}

const TEXT_STROKE_EYEDROPPER_SOURCE_ID = "poster-text:stroke";

export default function OverlaysSection({
  form,
  selectedTheme,
  effectiveTheme,
  customColors,
  routes,
  textBoxes,
  activeTextBoxId,
  onChange,
  onColorChange,
  onPosterTextModeChange,
  onAddTextBox,
  onUpdateTextBox,
  onRemoveTextBox,
  onDuplicateTextBox,
  onSelectTextBox,
  onPosterTextScaleChange,
  onPosterTextStrokeColorChange,
  onOverlayGradientsChange,
  onElevationProfileChange,
  fontOptions,
}: OverlaysSectionProps) {
  const previewsRequested = useRef(false);
  const [isTextColorOpen, setIsTextColorOpen] = useState(false);
  const [isOverlayColorOpen, setIsOverlayColorOpen] = useState(false);
  const [isStrokeColorPickerOpen, setIsStrokeColorPickerOpen] = useState(false);
  const { activeSourceId, startEyedropper, cancelEyedropper } = useEyedropper();

  const textColorState = useMemo(
    () => resolveThemeColorKeyValue(selectedTheme, customColors, "ui.text"),
    [customColors, selectedTheme],
  );
  const overlayBgColorState = useMemo(
    () => resolveThemeColorKeyValue(selectedTheme, customColors, "ui.bg"),
    [customColors, selectedTheme],
  );

  const isStrokeEyedropperActive =
    activeSourceId === TEXT_STROKE_EYEDROPPER_SOURCE_ID;
  const resolvedStrokeColor = resolvePosterTextStrokeColor(
    form.posterTextStrokeColor,
    effectiveTheme.ui.bg,
  );
  const hasCustomStrokeColor = Boolean(
    normalizeHexColor(form.posterTextStrokeColor),
  );

  const strokeSuggestedColors = useMemo(
    () =>
      toUniqueHexColors([
        effectiveTheme.ui.bg,
        effectiveTheme.ui.text,
        effectiveTheme.map.land,
        effectiveTheme.map.water,
        effectiveTheme.map.parks,
        effectiveTheme.map.roads.major,
        "#000000",
        "#FFFFFF",
      ]),
    [effectiveTheme],
  );

  useEffect(() => {
    return () => {
      cancelEyedropper(TEXT_STROKE_EYEDROPPER_SOURCE_ID);
    };
  }, [cancelEyedropper]);

  useEffect(() => {
    if (!form.posterTextStrokeEnabled) {
      setIsStrokeColorPickerOpen(false);
      cancelEyedropper(TEXT_STROKE_EYEDROPPER_SOURCE_ID);
    }
  }, [cancelEyedropper, form.posterTextStrokeEnabled]);

  useEffect(() => {
    if (!form.showPosterText) {
      setIsTextColorOpen(false);
    }
  }, [form.showPosterText]);

  useEffect(() => {
    if (!form.showMarkers) {
      setIsOverlayColorOpen(false);
    }
  }, [form.showMarkers]);

  const handleStrokeEyedropper = useCallback(() => {
    if (isStrokeEyedropperActive) {
      cancelEyedropper(TEXT_STROKE_EYEDROPPER_SOURCE_ID);
      return;
    }
    startEyedropper({
      sourceId: TEXT_STROKE_EYEDROPPER_SOURCE_ID,
      label: "Text stroke",
      onPick: (hex) => {
        const normalized = normalizeHexColor(hex);
        if (!normalized) return;
        onPosterTextStrokeColorChange(normalized);
      },
    });
  }, [
    cancelEyedropper,
    isStrokeEyedropperActive,
    onPosterTextStrokeColorChange,
    startEyedropper,
  ]);

  const preloadFontPreviews = useCallback(() => {
    if (previewsRequested.current) return;
    previewsRequested.current = true;

    const families = fontOptions
      .map((option) => String(option.value || "").trim())
      .filter(Boolean);

    void Promise.allSettled(families.map((family) => ensureFont(family)));
  }, [fontOptions]);

  const isCustomTextMode = form.posterTextMode === "custom";

  return (
    <div className="overlays-section">
      {/* ── Title / Poster Text ── */}
      <section className="panel-block">
        <p className="section-summary-label">TITLE &amp; TEXT</p>

        <div
          className="text-mode-switch"
          role="tablist"
          aria-label="Poster text mode"
        >
          <button
            type="button"
            role="tab"
            aria-selected={!isCustomTextMode}
            className={`text-mode-switch__btn${!isCustomTextMode ? " is-active" : ""}`}
            onClick={() => onPosterTextModeChange("classic")}
          >
            City / State / Coords
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isCustomTextMode}
            className={`text-mode-switch__btn${isCustomTextMode ? " is-active" : ""}`}
            onClick={() => onPosterTextModeChange("custom")}
          >
            Custom Text Boxes
          </button>
        </div>

        {isCustomTextMode ? (
          <TextBoxesSection
            textBoxes={textBoxes}
            activeTextBoxId={activeTextBoxId}
            effectiveTheme={effectiveTheme}
            fontOptions={fontOptions}
            onAddTextBox={onAddTextBox}
            onUpdateTextBox={onUpdateTextBox}
            onRemoveTextBox={onRemoveTextBox}
            onDuplicateTextBox={onDuplicateTextBox}
            onSelectTextBox={onSelectTextBox}
          />
        ) : (
          <>
        <div className="field-grid keep-two-mobile">
          <label>
            Display city
            <input
              className="form-control-tall"
              name="displayCity"
              value={form.displayCity}
              onChange={onChange}
              placeholder={PLACEHOLDER_EXAMPLE_CITY}
            />
          </label>
          <label>
            Display state / country
            <input
              className="form-control-tall"
              name="displayCountry"
              value={form.displayCountry}
              onChange={onChange}
              placeholder={PLACEHOLDER_EXAMPLE_COUNTRY}
            />
          </label>
        </div>

        <label className="toggle-field">
          <span>City</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="showPosterCity"
              checked={Boolean(form.showPosterCity)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        <label className="toggle-field">
          <span>State / country</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="showPosterCountry"
              checked={Boolean(form.showPosterCountry)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        <label className="toggle-field">
          <span>Coordinates (Lat / Lon)</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="showPosterCoords"
              checked={Boolean(form.showPosterCoords)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        {form.showPosterText ? (
          <>
            <label>
              Font
              <select
                className="form-control-tall"
                name="fontFamily"
                value={form.fontFamily}
                onChange={onChange}
                onFocus={preloadFontPreviews}
                onMouseDown={preloadFontPreviews}
                onTouchStart={preloadFontPreviews}
              >
                {fontOptions.map((fontOption) => (
                  <option
                    key={fontOption.value || "default"}
                    value={fontOption.value}
                    style={{
                      fontFamily: fontOption.value
                        ? `"${fontOption.value}", "Open Sans", sans-serif`
                        : `"Open Sans", sans-serif`,
                    }}
                  >
                    {fontOption.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="elevation-profile-range-field">
              <div className="elevation-profile-range-header">
                <span>Font size</span>
                <span className="elevation-profile-range-value">
                  {form.posterTextScale}%
                  {form.posterTextScale !== DEFAULT_POSTER_TEXT_SCALE ? (
                    <button
                      type="button"
                      className="overlay-gradient-reset-btn"
                      style={{ marginLeft: 8 }}
                      onClick={() =>
                        onPosterTextScaleChange(DEFAULT_POSTER_TEXT_SCALE)
                      }
                      title="Reset font size to 100%"
                    >
                      <ResetIcon aria-hidden="true" />
                      <span>Reset</span>
                    </button>
                  ) : null}
                </span>
              </div>
              <input
                type="range"
                name="posterTextScale"
                aria-label="Poster text font size"
                min={MIN_POSTER_TEXT_SCALE}
                max={MAX_POSTER_TEXT_SCALE}
                step={1}
                value={form.posterTextScale}
                onChange={onChange}
              />
              <div className="elevation-profile-range-ends">
                <span>{MIN_POSTER_TEXT_SCALE}%</span>
                <span>100%</span>
                <span>{MAX_POSTER_TEXT_SCALE}%</span>
              </div>
            </div>

            <div className="data-layer-row data-layer-row--standalone">
              <span className="data-layer-label">Text color</span>
              <div className="data-layer-actions">
                <button
                  type="button"
                  className={`data-layer-swatch-btn${isTextColorOpen ? " is-open" : ""}`}
                  onClick={() => setIsTextColorOpen((open) => !open)}
                  aria-expanded={isTextColorOpen}
                  title={`Edit text color (${textColorState.currentColor.toUpperCase()})`}
                >
                  <span
                    className="data-layer-swatch"
                    style={{ backgroundColor: textColorState.currentColor }}
                    aria-hidden="true"
                  />
                  <span className="data-layer-hex">
                    {textColorState.currentColor.toUpperCase()}
                  </span>
                </button>
              </div>
            </div>

            {isTextColorOpen ? (
              <InlineThemeColorPicker
                colorKey="ui.text"
                label="Text"
                selectedTheme={selectedTheme}
                customColors={customColors}
                onColorChange={onColorChange}
                onClose={() => setIsTextColorOpen(false)}
              />
            ) : null}

            <label className="toggle-field">
              <span>Text stroke</span>
              <span className="theme-switch">
                <input
                  type="checkbox"
                  name="posterTextStrokeEnabled"
                  checked={Boolean(form.posterTextStrokeEnabled)}
                  onChange={onChange}
                />
                <span className="theme-switch-track" aria-hidden="true" />
              </span>
            </label>

            {form.posterTextStrokeEnabled ? (
              <div className="overlay-gradient-card elevation-profile-card">
                <label className="elevation-profile-range-field">
                  <div className="elevation-profile-range-header">
                    <span>Stroke size</span>
                    <span className="elevation-profile-range-value">
                      {form.posterTextStrokeWidth}
                    </span>
                  </div>
                  <input
                    type="range"
                    name="posterTextStrokeWidth"
                    aria-label="Poster text stroke size"
                    min={MIN_POSTER_TEXT_STROKE_WIDTH}
                    max={MAX_POSTER_TEXT_STROKE_WIDTH}
                    step={0.5}
                    value={form.posterTextStrokeWidth}
                    onChange={onChange}
                  />
                  <div className="elevation-profile-range-ends">
                    <span>Thin</span>
                    <span>Thick</span>
                  </div>
                </label>

                <div className="overlay-gradient-color-block">
                  <span className="terrain-color-label">Stroke color</span>
                  <div className="terrain-color-input-row">
                    <button
                      type="button"
                      className={`overlay-gradient-swatch-btn${isStrokeColorPickerOpen ? " is-open" : ""}`}
                      onClick={() => setIsStrokeColorPickerOpen((open) => !open)}
                      aria-expanded={isStrokeColorPickerOpen}
                    >
                      <span
                        className="terrain-color-swatch"
                        style={{ backgroundColor: resolvedStrokeColor }}
                        aria-hidden="true"
                      />
                      <span className="terrain-color-code">
                        {hasCustomStrokeColor
                          ? resolvedStrokeColor.toUpperCase()
                          : "Auto (Theme)"}
                      </span>
                    </button>
                    <button
                      type="button"
                      className={`terrain-color-eyedropper-btn${isStrokeEyedropperActive ? " is-active" : ""}`}
                      onClick={handleStrokeEyedropper}
                      title="Pick text stroke color from map"
                      aria-label="Pick text stroke color from map"
                      aria-pressed={isStrokeEyedropperActive}
                    >
                      <EyedropperIcon aria-hidden="true" />
                    </button>
                    {hasCustomStrokeColor ? (
                      <button
                        type="button"
                        className="terrain-color-reset-btn"
                        onClick={() => onPosterTextStrokeColorChange("")}
                        title="Reset stroke color to theme background"
                      >
                        Auto
                      </button>
                    ) : null}
                  </div>

                  {isStrokeColorPickerOpen ? (
                    <div className="overlay-gradient-picker-wrap">
                      <ColorPicker
                        currentColor={resolvedStrokeColor}
                        suggestedColors={strokeSuggestedColors}
                        onChange={onPosterTextStrokeColorChange}
                        onResetColor={() => onPosterTextStrokeColorChange("")}
                        canResetColor={hasCustomStrokeColor}
                        eyedropperLabel="Text stroke"
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            <label className="toggle-field">
              <span>Custom text position</span>
              <span className="theme-switch">
                <input
                  type="checkbox"
                  name="posterTextPositionEnabled"
                  checked={Boolean(form.posterTextPositionEnabled)}
                  onChange={onChange}
                />
                <span className="theme-switch-track" aria-hidden="true" />
              </span>
            </label>

            {form.posterTextPositionEnabled ? (
              <div className="overlay-gradient-card elevation-profile-card">
                <label className="elevation-profile-range-field">
                  <div className="elevation-profile-range-header">
                    <span>Vertical position</span>
                    <span className="elevation-profile-range-value">
                      {form.posterTextPositionY === 0
                        ? "Bottom (0%)"
                        : form.posterTextPositionY === 100
                          ? "Top (100%)"
                          : `${form.posterTextPositionY}%`}
                    </span>
                  </div>
                  <input
                    type="range"
                    name="posterTextPositionY"
                    min={0}
                    max={100}
                    step={1}
                    value={form.posterTextPositionY}
                    onChange={onChange}
                  />
                  <div className="elevation-profile-range-ends">
                    <span>Bottom</span>
                    <span>Top</span>
                  </div>
                </label>
              </div>
            ) : null}
          </>
        ) : null}
          </>
        )}
      </section>

      {/* ── Gradients (Overlay) ── */}
      <section className="panel-block overlays-subsection">
        <p className="section-summary-label">GRADIENTS (OVERLAY)</p>

        <div className="data-layer-row">
          <label className="data-layer-toggle-label">
            <span>Overlay layer</span>
          </label>
          <div className="data-layer-actions">
            {form.showMarkers ? (
              <button
                type="button"
                className={`data-layer-swatch-btn data-layer-swatch-btn--compact${isOverlayColorOpen ? " is-open" : ""}`}
                onClick={() => setIsOverlayColorOpen((open) => !open)}
                aria-expanded={isOverlayColorOpen}
                title={`Theme overlay color (${overlayBgColorState.currentColor.toUpperCase()})`}
              >
                <span
                  className="data-layer-swatch"
                  style={{ backgroundColor: overlayBgColorState.currentColor }}
                  aria-hidden="true"
                />
              </button>
            ) : null}
            <label className="theme-switch" aria-label="Toggle overlay layer">
              <input
                type="checkbox"
                name="showMarkers"
                checked={Boolean(form.showMarkers)}
                onChange={onChange}
              />
              <span className="theme-switch-track" aria-hidden="true" />
            </label>
          </div>
        </div>

        {form.showMarkers && isOverlayColorOpen ? (
          <InlineThemeColorPicker
            colorKey="ui.bg"
            label="Overlay (Theme)"
            selectedTheme={selectedTheme}
            customColors={customColors}
            onColorChange={onColorChange}
            onClose={() => setIsOverlayColorOpen(false)}
          />
        ) : null}

        {form.showMarkers ? (
          <OverlayGradientEditor
            value={form.overlayGradients}
            effectiveTheme={effectiveTheme}
            onChange={onOverlayGradientsChange}
          />
        ) : null}
      </section>

      {/* ── Elevation Profile ── */}
      <section className="panel-block overlays-subsection">
        <p className="section-summary-label">ELEVATION PROFILE</p>

        <label className="toggle-field">
          <span>Elevation profile</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              checked={Boolean(form.elevationProfile.enabled)}
              onChange={(event) =>
                onElevationProfileChange({
                  ...form.elevationProfile,
                  enabled: event.target.checked,
                })
              }
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        {form.elevationProfile.enabled ? (
          <ElevationProfileEditor
            value={form.elevationProfile}
            effectiveTheme={effectiveTheme}
            routes={routes}
            onChange={onElevationProfileChange}
          />
        ) : null}
      </section>

      {/* ── GPS Routes / GPX File ── */}
      <div className="overlays-subsection overlays-routes-block">
        <RoutesSection />
        <RouteStylingSection />
      </div>
    </div>
  );
}
