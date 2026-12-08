import { useCallback, useEffect, useMemo, useState } from "react";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import type { Route } from "@/features/routes/domain/types";
import {
  DEFAULT_ELEVATION_PROFILE,
  formatElevationNumber,
  isElevationProfileDefault,
  resolveElevationProfileColors,
  type ElevationProfileConfig,
} from "@/features/poster/domain/elevationProfile";
import { useElevationProfileData } from "@/features/poster/application/useElevationProfileData";
import ColorPicker from "@/features/theme/ui/ColorPicker";
import { useEyedropper } from "@/features/theme/ui/EyedropperContext";
import { EyedropperIcon, ResetIcon } from "@/shared/ui/Icons";
import { normalizeHexColor, toUniqueHexColors } from "@/shared/utils/color";

interface ElevationProfileEditorProps {
  value: ElevationProfileConfig;
  effectiveTheme: ResolvedTheme;
  routes: Route[];
  showPosterText: boolean;
  onChange: (next: ElevationProfileConfig) => void;
}

type ActiveColorTarget = "fill" | "line" | null;

export default function ElevationProfileEditor({
  value,
  effectiveTheme,
  routes,
  showPosterText,
  onChange,
}: ElevationProfileEditorProps) {
  const [openPicker, setOpenPicker] = useState<ActiveColorTarget>(null);
  const { activeSourceId, startEyedropper, cancelEyedropper } = useEyedropper();

  const { primaryRoute, data, isLoadingDem } = useElevationProfileData(
    routes,
    value,
    value.enabled,
  );

  const { fillColor, lineColor } = useMemo(
    () => resolveElevationProfileColors(value, effectiveTheme, primaryRoute),
    [value, effectiveTheme, primaryRoute],
  );

  const hasCustomFill = Boolean(normalizeHexColor(value.fillColor));
  const hasCustomLine = Boolean(normalizeHexColor(value.lineColor));
  const isDefault = isElevationProfileDefault(value);

  const suggestedColors = useMemo(
    () =>
      toUniqueHexColors([
        primaryRoute?.color ?? "",
        primaryRoute?.outlineColor ?? "",
        effectiveTheme.ui.text,
        effectiveTheme.ui.bg,
        effectiveTheme.map.land,
        effectiveTheme.map.water,
        effectiveTheme.map.parks,
        effectiveTheme.map.roads.major,
        "#FFFFFF",
        "#000000",
      ]),
    [effectiveTheme, primaryRoute],
  );

  useEffect(() => {
    return () => {
      cancelEyedropper("elevation-profile:fill");
      cancelEyedropper("elevation-profile:line");
    };
  }, [cancelEyedropper]);

  const patch = useCallback(
    (partial: Partial<ElevationProfileConfig>) => {
      onChange({ ...value, ...partial });
    },
    [onChange, value],
  );

  const handleEyedropper = useCallback(
    (target: "fill" | "line") => {
      const sourceId = `elevation-profile:${target}`;
      if (activeSourceId === sourceId) {
        cancelEyedropper(sourceId);
        return;
      }
      startEyedropper({
        sourceId,
        label: target === "fill" ? "Elevation fill" : "Elevation line",
        onPick: (hex) => {
          const normalized = normalizeHexColor(hex);
          if (!normalized) return;
          if (target === "fill") {
            patch({ fillColor: normalized });
          } else {
            patch({ lineColor: normalized });
          }
        },
      });
    },
    [activeSourceId, cancelEyedropper, patch, startEyedropper],
  );

  const unitSuffix = value.unit === "ft" ? "ft" : "m";
  const allDetailsOff =
    !value.showStartFinish &&
    !value.showAxis &&
    !value.showMileDots &&
    !value.showStats;

  return (
    <div className="overlay-gradient-card elevation-profile-card">
      <div className="overlay-gradient-header">
        <div
          className="overlay-gradient-tabs elevation-profile-unit-tabs"
          role="tablist"
          aria-label="Elevation units"
        >
          {(["ft", "m"] as const).map((unit) => {
            const isSelected = value.unit === unit;
            return (
              <button
                key={unit}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`overlay-gradient-tab${isSelected ? " is-active" : ""}`}
                onClick={() => patch({ unit })}
              >
                <span>{unit === "ft" ? "Feet (ft)" : "Meters (m)"}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="overlay-gradient-reset-btn"
          onClick={() => {
            onChange({
              ...DEFAULT_ELEVATION_PROFILE,
              enabled: value.enabled,
            });
            setOpenPicker(null);
          }}
          disabled={isDefault}
          title="Reset elevation profile settings to default"
        >
          <ResetIcon aria-hidden="true" />
          <span>Reset</span>
        </button>
      </div>

      {showPosterText ? (
        <p className="overlay-gradient-mixed-note">
          Poster text is on — turn off <strong>City</strong>,{" "}
          <strong>State / country</strong>, and{" "}
          <strong>Coordinates (Lat / Lon)</strong> above to display the
          elevation profile.
        </p>
      ) : null}

      {!primaryRoute ? (
        <p className="overlay-gradient-mixed-note">
          Load a GPX route in the Routes section to generate an elevation
          profile.
        </p>
      ) : null}

      <div className="elevation-profile-sliders">
        <label className="elevation-profile-range-field">
          <div className="elevation-profile-range-header">
            <span>Vertical position</span>
            <span className="elevation-profile-range-value">
              {value.positionY === 0
                ? "Bottom (0%)"
                : value.positionY === 100
                  ? "Top (100%)"
                  : `${value.positionY}%`}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={value.positionY}
            onChange={(event) =>
              patch({ positionY: Number(event.target.value) })
            }
          />
          <div className="elevation-profile-range-ends">
            <span>Bottom</span>
            <span>Top</span>
          </div>
        </label>

        <label className="elevation-profile-range-field">
          <div className="elevation-profile-range-header">
            <span>Profile height</span>
            <span className="elevation-profile-range-value">
              {value.heightPercent}%
            </span>
          </div>
          <input
            type="range"
            min={6}
            max={32}
            step={1}
            value={value.heightPercent}
            onChange={(event) =>
              patch({ heightPercent: Number(event.target.value) })
            }
          />
        </label>

        <label className="elevation-profile-range-field">
          <div className="elevation-profile-range-header">
            <span>Fill opacity</span>
            <span className="elevation-profile-range-value">
              {Math.round(value.fillOpacity * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={10}
            max={100}
            step={2}
            value={Math.round(value.fillOpacity * 100)}
            onChange={(event) =>
              patch({
                fillOpacity:
                  Math.round(Number(event.target.value)) / 100,
              })
            }
          />
        </label>
      </div>

      {/* Fill color */}
      <div className="overlay-gradient-color-block">
        <span className="terrain-color-label">Fill color</span>
        <div className="terrain-color-input-row">
          <button
            type="button"
            className={`overlay-gradient-swatch-btn${openPicker === "fill" ? " is-open" : ""}`}
            onClick={() =>
              setOpenPicker((prev) => (prev === "fill" ? null : "fill"))
            }
            aria-expanded={openPicker === "fill"}
          >
            <span
              className="terrain-color-swatch"
              style={{ backgroundColor: fillColor }}
              aria-hidden="true"
            />
            <span className="terrain-color-code">
              {hasCustomFill ? fillColor.toUpperCase() : "Auto (Route)"}
            </span>
          </button>
          <button
            type="button"
            className={`terrain-color-eyedropper-btn${activeSourceId === "elevation-profile:fill" ? " is-active" : ""}`}
            onClick={() => handleEyedropper("fill")}
            title="Pick fill color from map"
            aria-label="Pick fill color from map"
            aria-pressed={activeSourceId === "elevation-profile:fill"}
          >
            <EyedropperIcon aria-hidden="true" />
          </button>
          {hasCustomFill ? (
            <button
              type="button"
              className="terrain-color-reset-btn"
              onClick={() => patch({ fillColor: "" })}
              title="Reset fill color to route / theme color"
            >
              Auto
            </button>
          ) : null}
        </div>
        {openPicker === "fill" ? (
          <div className="overlay-gradient-picker-wrap">
            <ColorPicker
              currentColor={fillColor}
              suggestedColors={suggestedColors}
              onChange={(color) => patch({ fillColor: color })}
              onResetColor={() => patch({ fillColor: "" })}
              canResetColor={hasCustomFill}
              eyedropperLabel="Elevation fill"
            />
          </div>
        ) : null}
      </div>

      {/* Line color */}
      <div className="overlay-gradient-color-block">
        <span className="terrain-color-label">Line color</span>
        <div className="terrain-color-input-row">
          <button
            type="button"
            className={`overlay-gradient-swatch-btn${openPicker === "line" ? " is-open" : ""}`}
            onClick={() =>
              setOpenPicker((prev) => (prev === "line" ? null : "line"))
            }
            aria-expanded={openPicker === "line"}
          >
            <span
              className="terrain-color-swatch"
              style={{ backgroundColor: lineColor }}
              aria-hidden="true"
            />
            <span className="terrain-color-code">
              {hasCustomLine ? lineColor.toUpperCase() : "Auto (Theme)"}
            </span>
          </button>
          <button
            type="button"
            className={`terrain-color-eyedropper-btn${activeSourceId === "elevation-profile:line" ? " is-active" : ""}`}
            onClick={() => handleEyedropper("line")}
            title="Pick line color from map"
            aria-label="Pick line color from map"
            aria-pressed={activeSourceId === "elevation-profile:line"}
          >
            <EyedropperIcon aria-hidden="true" />
          </button>
          {hasCustomLine ? (
            <button
              type="button"
              className="terrain-color-reset-btn"
              onClick={() => patch({ lineColor: "" })}
              title="Reset line color to theme color"
            >
              Auto
            </button>
          ) : null}
        </div>
        {openPicker === "line" ? (
          <div className="overlay-gradient-picker-wrap">
            <ColorPicker
              currentColor={lineColor}
              suggestedColors={suggestedColors}
              onChange={(color) => patch({ lineColor: color })}
              onResetColor={() => patch({ lineColor: "" })}
              canResetColor={hasCustomLine}
              eyedropperLabel="Elevation line"
            />
          </div>
        ) : null}
      </div>

      {/* Detail toggles */}
      <div className="elevation-profile-details">
        <div className="elevation-profile-details-header">
          <span className="terrain-color-label">Profile details</span>
          <button
            type="button"
            className="elevation-profile-mode-btn"
            onClick={() => {
              if (allDetailsOff) {
                patch({
                  showStartFinish: true,
                  showAxis: true,
                  showMileDots: true,
                  showStats: true,
                });
              } else {
                patch({
                  showStartFinish: false,
                  showAxis: false,
                  showMileDots: false,
                  showStats: false,
                });
              }
            }}
          >
            {allDetailsOff ? "Show all" : "Silhouette only"}
          </button>
        </div>

        <label className="elevation-profile-check">
          <input
            type="checkbox"
            checked={value.showStartFinish}
            onChange={(e) => patch({ showStartFinish: e.target.checked })}
          />
          <span>Start &amp; finish elevation labels</span>
        </label>

        <label className="elevation-profile-check">
          <input
            type="checkbox"
            checked={value.showAxis}
            onChange={(e) => patch({ showAxis: e.target.checked })}
          />
          <span>Elevation Y-axis scale ticks</span>
        </label>

        <label className="elevation-profile-check">
          <input
            type="checkbox"
            checked={value.showMileDots}
            onChange={(e) => patch({ showMileDots: e.target.checked })}
          />
          <span>
            {value.unit === "ft" ? "Mile marker dots" : "Kilometer marker dots"}
          </span>
        </label>

        <label className="elevation-profile-check">
          <input
            type="checkbox"
            checked={value.showStats}
            onChange={(e) => patch({ showStats: e.target.checked })}
          />
          <span>Total elevation gain &amp; max stats</span>
        </label>
      </div>

      {/* Elevation gain summary & optional official override */}
      {primaryRoute ? (
        <div className="elevation-profile-gain-block">
          <div className="elevation-profile-range-header">
            <span className="terrain-color-label">
              Elevation gain ({unitSuffix})
            </span>
            <span className="elevation-profile-range-value">
              {isLoadingDem
                ? "Sampling DEM…"
                : data
                  ? `Auto: ${formatElevationNumber(data.computedElevationGain)} ${unitSuffix} (${data.source === "gpx" ? "GPX" : "DEM"})`
                  : "—"}
            </span>
          </div>
          <div className="terrain-color-input-row">
            <input
              type="text"
              inputMode="numeric"
              className="elevation-profile-gain-input"
              value={value.gainOverride}
              onChange={(event) =>
                patch({
                  gainOverride: event.target.value.replace(/[^0-9,]/g, ""),
                })
              }
              placeholder={
                data
                  ? `Auto (${formatElevationNumber(data.computedElevationGain)})`
                  : "Auto"
              }
              aria-label="Optional official elevation gain override"
            />
            {value.gainOverride.trim() ? (
              <button
                type="button"
                className="terrain-color-reset-btn"
                onClick={() => patch({ gainOverride: "" })}
                title="Use automatically calculated elevation gain"
              >
                Auto
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
