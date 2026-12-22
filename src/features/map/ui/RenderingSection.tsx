import { useCallback, useEffect, useRef, useState } from "react";
import {
  ARTISTIC_BLEND_MODE_DEFINITIONS,
  ARTISTIC_BLEND_MODE_OPTIONS,
  ARTISTIC_STYLE_DEFINITIONS,
  ARTISTIC_STYLE_OPTIONS,
  DEFAULT_ARTISTIC_BLEND_STRENGTH,
  createArtisticConfigForStyle,
  type ArtisticBlendMode,
  type ArtisticLineStyle,
  type ArtisticRenderingConfig,
  type MapRenderingMode,
} from "@/features/map/domain/artisticRendering";

interface RenderingSectionProps {
  config: ArtisticRenderingConfig;
  includePapercut?: boolean;
  includeWatercolor?: boolean;
  onChange: (next: ArtisticRenderingConfig) => void;
}

type SliderKey =
  | "variation"
  | "texture"
  | "bleed"
  | "lineWeight"
  | "blendStrength";

const RENDERING_MODES: { value: MapRenderingMode; label: string }[] = [
  { value: "standard", label: "Standard" },
  { value: "artistic", label: "Artistic" },
];

export default function RenderingSection({
  config,
  includePapercut = false,
  includeWatercolor = false,
  onChange,
}: RenderingSectionProps) {
  const [localValues, setLocalValues] = useState<{
    variation: number;
    texture: number;
    bleed: number;
    lineWeight: number;
    blendStrength: number;
  }>({
    variation: config.variation,
    texture: config.texture,
    bleed: config.bleed,
    lineWeight: config.lineWeight,
    blendStrength: config.blendStrength,
  });

  const commitTimerRef = useRef<number | null>(null);
  const pendingConfigRef = useRef<ArtisticRenderingConfig | null>(null);

  useEffect(() => {
    setLocalValues({
      variation: config.variation,
      texture: config.texture,
      bleed: config.bleed,
      lineWeight: config.lineWeight,
      blendStrength: config.blendStrength,
    });
  }, [
    config.variation,
    config.texture,
    config.bleed,
    config.lineWeight,
    config.blendStrength,
  ]);

  useEffect(() => {
    return () => {
      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current);
      }
    };
  }, []);

  const clearPendingCommit = useCallback(() => {
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    pendingConfigRef.current = null;
  }, []);

  const flushPendingCommit = useCallback(() => {
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    if (pendingConfigRef.current) {
      const next = pendingConfigRef.current;
      pendingConfigRef.current = null;
      onChange(next);
    }
  }, [onChange]);

  const handleModeSelect = useCallback(
    (mode: MapRenderingMode) => {
      if (config.mode === mode) return;
      clearPendingCommit();
      onChange({
        ...config,
        mode,
      });
    },
    [clearPendingCommit, config, onChange],
  );

  const handleStyleSelect = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const nextStyle = event.target.value as ArtisticLineStyle;
      clearPendingCommit();
      onChange(
        createArtisticConfigForStyle(
          nextStyle,
          "artistic",
          config.blendMode,
          localValues.blendStrength,
        ),
      );
    },
    [clearPendingCommit, config.blendMode, localValues.blendStrength, onChange],
  );

  const handleBlendModeSelect = useCallback(
    (event: React.ChangeEvent<HTMLSelectElement>) => {
      const nextBlend = event.target.value as ArtisticBlendMode;
      if (config.blendMode === nextBlend) return;
      clearPendingCommit();
      onChange({
        ...config,
        variation: localValues.variation,
        texture: localValues.texture,
        bleed: localValues.bleed,
        lineWeight: localValues.lineWeight,
        blendMode: nextBlend,
        blendStrength: localValues.blendStrength,
      });
    },
    [clearPendingCommit, config, localValues, onChange],
  );

  const handleSliderChange = useCallback(
    (key: SliderKey, rawValue: string) => {
      const numeric = Number(rawValue);
      if (!Number.isFinite(numeric)) return;

      setLocalValues((prev) => ({
        ...prev,
        [key]: numeric,
      }));

      const nextConfig: ArtisticRenderingConfig = {
        ...config,
        variation: key === "variation" ? numeric : localValues.variation,
        texture: key === "texture" ? numeric : localValues.texture,
        bleed: key === "bleed" ? numeric : localValues.bleed,
        lineWeight: key === "lineWeight" ? numeric : localValues.lineWeight,
        blendStrength:
          key === "blendStrength" ? numeric : localValues.blendStrength,
      };
      pendingConfigRef.current = nextConfig;

      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current);
      }
      commitTimerRef.current = window.setTimeout(() => {
        commitTimerRef.current = null;
        if (pendingConfigRef.current) {
          const toCommit = pendingConfigRef.current;
          pendingConfigRef.current = null;
          onChange(toCommit);
        }
      }, 120);
    },
    [config, localValues, onChange],
  );

  const isArtistic = config.mode === "artistic";
  const activeStyleDef = ARTISTIC_STYLE_DEFINITIONS[config.style];
  const activeBlendDef = ARTISTIC_BLEND_MODE_DEFINITIONS[config.blendMode];
  const isModifiedFromDefaults =
    localValues.variation !== activeStyleDef.defaults.variation ||
    localValues.texture !== activeStyleDef.defaults.texture ||
    localValues.bleed !== activeStyleDef.defaults.bleed ||
    Math.abs(localValues.lineWeight - activeStyleDef.defaults.lineWeight) >
      0.001 ||
    (config.blendMode !== "normal" &&
      localValues.blendStrength !== DEFAULT_ARTISTIC_BLEND_STRENGTH);

  const handleResetStyle = useCallback(() => {
    clearPendingCommit();
    onChange(
      createArtisticConfigForStyle(
        config.style,
        "artistic",
        config.blendMode,
        DEFAULT_ARTISTIC_BLEND_STRENGTH,
      ),
    );
  }, [clearPendingCommit, config.blendMode, config.style, onChange]);

  return (
    <div className="terrain-layers-group map-style-rendering-block">
      <h3 className="map-details-subtitle">Rendering</h3>

      <div className="rendering-mode-row">
        <div
          className="overlay-gradient-tabs elevation-profile-unit-tabs rendering-mode-tabs"
          role="tablist"
          aria-label="Map line rendering mode"
        >
          {RENDERING_MODES.map((entry) => {
            const isSelected = config.mode === entry.value;
            return (
              <button
                key={entry.value}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`overlay-gradient-tab${isSelected ? " is-active" : ""}`}
                onClick={() => handleModeSelect(entry.value)}
              >
                <span>{entry.label}</span>
              </button>
            );
          })}
        </div>

        <select
          className={`terrain-select rendering-blend-select${
            !isArtistic ? " is-disabled" : ""
          }`}
          name="artisticBlendMode"
          aria-label="Artistic line blend mode"
          value={config.blendMode}
          disabled={!isArtistic}
          onChange={handleBlendModeSelect}
          title={
            isArtistic
              ? `Blend mode: ${activeBlendDef.label} — ${activeBlendDef.description}`
              : "Switch to Artistic mode to choose how lines blend with underlying map layers"
          }
        >
          {ARTISTIC_BLEND_MODE_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      {isArtistic ? (
        <div className="terrain-controls-card rendering-controls-card">
          {config.blendMode !== "normal" ? (
            <div className="rendering-blend-box">
              <label
                className="terrain-slider-field"
                title="Adjusts how strongly the blend or papercut step shadow affects roads, paths, trails, rail, and waterways"
              >
                <span className="terrain-slider-header">
                  <span>Blend Strength</span>
                  <span className="terrain-slider-value">
                    {`${Math.round(localValues.blendStrength)}%`}
                  </span>
                </span>
                <input
                  type="range"
                  name="artistic-blendStrength"
                  min="0"
                  max="100"
                  step="5"
                  value={String(localValues.blendStrength)}
                  onChange={(event) =>
                    handleSliderChange("blendStrength", event.target.value)
                  }
                  onPointerUp={flushPendingCommit}
                  onKeyUp={flushPendingCommit}
                  onBlur={flushPendingCommit}
                />
              </label>

              <p className="rendering-style-description">
                {activeBlendDef.description}
              </p>

              {activeBlendDef.usesPapercutShadow &&
              !includePapercut &&
              !includeWatercolor ? (
                <p className="rendering-blend-hint">
                  Choose Papercut in Terrain below to cast step-edge shadows
                  across lines.
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="rendering-style-select-row">
            <label className="terrain-select-field rendering-style-select-field">
              <span>Line style</span>
              <select
                className="terrain-select"
                name="artisticLineStyle"
                value={config.style}
                onChange={handleStyleSelect}
              >
                {ARTISTIC_STYLE_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            {isModifiedFromDefaults ? (
              <button
                type="button"
                className="terrain-color-reset-btn rendering-style-reset-btn"
                onClick={handleResetStyle}
                title={`Reset ${activeStyleDef.label} defaults`}
              >
                Reset
              </button>
            ) : null}
          </div>

          <p className="rendering-style-description">
            {activeStyleDef.description}
          </p>

          {activeStyleDef.sliders.map((slider) => {
            const val = localValues[slider.key];
            const formattedValue =
              slider.unit === "x"
                ? `${val.toFixed(2).replace(/\.?0+$/, "")}x`
                : `${Math.round(val)}%`;

            return (
              <label
                key={`${config.style}-${slider.key}`}
                className="terrain-slider-field"
                title={slider.hint}
              >
                <span className="terrain-slider-header">
                  <span>{slider.label}</span>
                  <span className="terrain-slider-value">{formattedValue}</span>
                </span>
                <input
                  type="range"
                  name={`artistic-${slider.key}`}
                  min={String(slider.min)}
                  max={String(slider.max)}
                  step={String(slider.step)}
                  value={String(val)}
                  onChange={(event) =>
                    handleSliderChange(slider.key, event.target.value)
                  }
                  onPointerUp={flushPendingCommit}
                  onKeyUp={flushPendingCommit}
                  onBlur={flushPendingCommit}
                />
              </label>
            );
          })}

          <p className="rendering-style-footnote">
            Transforms roads, paths, trails, rail, and waterways.
          </p>
        </div>
      ) : null}
    </div>
  );
}
