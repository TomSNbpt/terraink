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
import { useEyedropper } from "@/features/theme/ui/EyedropperContext";
import { EyedropperIcon, ResetIcon } from "@/shared/ui/Icons";
import { normalizeHexColor, toUniqueHexColors } from "@/shared/utils/color";
import OverlayGradientEditor from "./OverlayGradientEditor";
import ElevationProfileEditor from "./ElevationProfileEditor";

interface TypographySectionProps {
  form: PosterForm;
  effectiveTheme: ResolvedTheme;
  routes: Route[];
  onChange: (
    event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => void;
  onPosterTextScaleChange: (scale: number) => void;
  onPosterTextStrokeColorChange: (color: string) => void;
  onOverlayGradientsChange: (next: OverlayGradientsConfig) => void;
  onElevationProfileChange: (next: ElevationProfileConfig) => void;
  fontOptions: FontOption[];
}

const TEXT_STROKE_EYEDROPPER_SOURCE_ID = "poster-text:stroke";

export default function TypographySection({
  form,
  effectiveTheme,
  routes,
  onChange,
  onPosterTextScaleChange,
  onPosterTextStrokeColorChange,
  onOverlayGradientsChange,
  onElevationProfileChange,
  fontOptions,
}: TypographySectionProps) {
  const previewsRequested = useRef(false);
  const [isStrokeColorPickerOpen, setIsStrokeColorPickerOpen] = useState(false);
  const { activeSourceId, startEyedropper, cancelEyedropper } = useEyedropper();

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

  // Each <option> previews itself in its own typeface, which means every family
  // has to be loaded for the dropdown to look right. That is a lot of bytes for
  // the many users who never change the font, so hold off until they actually
  // reach for the control rather than paying it on mount.
  const preloadFontPreviews = useCallback(() => {
    if (previewsRequested.current) return;
    previewsRequested.current = true;

    const families = fontOptions
      .map((option) => String(option.value || "").trim())
      .filter(Boolean);

    void Promise.allSettled(families.map((family) => ensureFont(family)));
  }, [fontOptions]);

  return (
    <>
      <section className="panel-block">
        <p className="section-summary-label">LAYOUT</p>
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

        <div className="elevation-profile-range-field">
          <div className="elevation-profile-range-header">
            <span>Units</span>
          </div>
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
                  <span>{unit === "ft" ? "Feet (ft)" : "Meters (m)"}</span>
                </button>
              );
            })}
          </div>
        </div>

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

        <label className="toggle-field">
          <span>Overlay layer</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="showMarkers"
              checked={Boolean(form.showMarkers)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        {form.showMarkers ? (
          <OverlayGradientEditor
            value={form.overlayGradients}
            effectiveTheme={effectiveTheme}
            onChange={onOverlayGradientsChange}
          />
        ) : null}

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
                    ? `"${fontOption.value}", "Space Grotesk", sans-serif`
                    : `"Space Grotesk", sans-serif`,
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

      </section>
    </>
  );
}
