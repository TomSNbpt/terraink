import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import {
  DEFAULT_EDGE_GRADIENT,
  areEdgeGradientsEqual,
  buildEdgeCssGradient,
  cloneEdgeGradient,
  isEdgeGradientDefault,
  resolveEdgeGradientColor,
  updateEdgeGradientStop,
  type EdgeGradientConfig,
  type OverlayGradientEdgeKey,
  type OverlayGradientStopKey,
  type OverlayGradientsConfig,
} from "@/features/poster/domain/overlayGradient";
import ColorPicker from "@/features/theme/ui/ColorPicker";
import { useEyedropper } from "@/features/theme/ui/EyedropperContext";
import { EyedropperIcon, ResetIcon } from "@/shared/ui/Icons";
import { normalizeHexColor, toUniqueHexColors } from "@/shared/utils/color";

type OverlayGradientTabKey = OverlayGradientEdgeKey | "both";

interface OverlayGradientEditorProps {
  value: OverlayGradientsConfig;
  effectiveTheme: ResolvedTheme;
  onChange: (next: OverlayGradientsConfig) => void;
}

const STOP_META: Record<
  OverlayGradientStopKey,
  { label: string; shortLabel: string; hint: string }
> = {
  start: {
    label: "Start",
    shortLabel: "S",
    hint: "Where the solid overlay begins from the edge",
  },
  middle: {
    label: "Middle",
    shortLabel: "M",
    hint: "Where the solid section ends and the fade begins",
  },
  end: {
    label: "End",
    shortLabel: "E",
    hint: "Where the fade becomes fully transparent",
  },
};

export default function OverlayGradientEditor({
  value,
  effectiveTheme,
  onChange,
}: OverlayGradientEditorProps) {
  const [activeTab, setActiveTab] = useState<OverlayGradientTabKey>(() =>
    areEdgeGradientsEqual(value.top, value.bottom) ? "both" : "top",
  );
  const [selectedStop, setSelectedStop] =
    useState<OverlayGradientStopKey>("middle");
  const [draggingStop, setDraggingStop] =
    useState<OverlayGradientStopKey | null>(null);
  const [isColorPickerOpen, setIsColorPickerOpen] = useState(false);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const { activeSourceId, startEyedropper, cancelEyedropper } = useEyedropper();

  const isBothMode = activeTab === "both";
  const edgesDiffer = !areEdgeGradientsEqual(value.top, value.bottom);

  // In Both mode, preview from Top (or Bottom if only Bottom is enabled).
  const edge: EdgeGradientConfig = isBothMode
    ? !value.top.enabled && value.bottom.enabled
      ? value.bottom
      : value.top
    : value[activeTab];

  const isEdgeEnabled = isBothMode
    ? value.top.enabled || value.bottom.enabled
    : edge.enabled;

  const fallbackColor = effectiveTheme.ui.bg || "#ffffff";
  const resolvedColor = resolveEdgeGradientColor(edge, fallbackColor);
  const topNormColor = normalizeHexColor(value.top.color) || "";
  const bottomNormColor = normalizeHexColor(value.bottom.color) || "";
  const hasMixedColor = isBothMode && topNormColor !== bottomNormColor;
  const hasCustomColor = isBothMode
    ? Boolean(topNormColor || bottomNormColor)
    : Boolean(normalizeHexColor(edge.color));

  const isDefault = isBothMode
    ? isEdgeGradientDefault(value.top) && isEdgeGradientDefault(value.bottom)
    : isEdgeGradientDefault(edge);

  const eyedropperSourceId = `overlay-gradient:${activeTab}`;
  const isInlineEyedropperActive = activeSourceId === eyedropperSourceId;
  const activeTargetLabel =
    activeTab === "both"
      ? "Top & bottom gradients"
      : activeTab === "top"
        ? "Top gradient"
        : "Bottom gradient";

  useEffect(() => {
    return () => {
      cancelEyedropper("overlay-gradient:top");
      cancelEyedropper("overlay-gradient:bottom");
      cancelEyedropper("overlay-gradient:both");
    };
  }, [cancelEyedropper]);

  const suggestedColors = useMemo(
    () =>
      toUniqueHexColors([
        effectiveTheme.ui.bg,
        effectiveTheme.map.land,
        effectiveTheme.map.water,
        effectiveTheme.ui.text,
        effectiveTheme.map.parks,
        effectiveTheme.map.roads.major,
        effectiveTheme.map.roads.minor_high,
        effectiveTheme.map.buildings,
        "#FFFFFF",
        "#000000",
      ]),
    [effectiveTheme],
  );

  const updateTargetEdges = useCallback(
    (updater: (current: EdgeGradientConfig) => EdgeGradientConfig) => {
      if (activeTab === "both") {
        onChange({
          top: updater(value.top),
          bottom: updater(value.bottom),
        });
        return;
      }
      onChange({
        ...value,
        [activeTab]: updater(value[activeTab]),
      });
    },
    [activeTab, onChange, value],
  );

  const setStopPercent = useCallback(
    (stopKey: OverlayGradientStopKey, percent: number) => {
      updateTargetEdges((current) =>
        updateEdgeGradientStop(current, stopKey, percent),
      );
    },
    [updateTargetEdges],
  );

  const clientXToPercent = useCallback((clientX: number): number => {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const ratio = (clientX - rect.left) / rect.width;
    return Math.max(0, Math.min(100, Math.round(ratio * 100)));
  }, []);

  const handleStopPointerDown = useCallback(
    (stopKey: OverlayGradientStopKey) =>
      (event: ReactPointerEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.stopPropagation();
        setSelectedStop(stopKey);
        setDraggingStop(stopKey);
        event.currentTarget.setPointerCapture(event.pointerId);
      },
    [],
  );

  const handleStopPointerMove = useCallback(
    (stopKey: OverlayGradientStopKey) =>
      (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (draggingStop !== stopKey) return;
        const pct = clientXToPercent(event.clientX);
        setStopPercent(stopKey, pct);
      },
    [clientXToPercent, draggingStop, setStopPercent],
  );

  const handleStopPointerUp = useCallback(
    (stopKey: OverlayGradientStopKey) =>
      (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (draggingStop !== stopKey) return;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        setDraggingStop(null);
      },
    [draggingStop],
  );

  const handleTrackPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const pct = clientXToPercent(event.clientX);
      const stops: OverlayGradientStopKey[] = ["start", "middle", "end"];
      let nearest: OverlayGradientStopKey = selectedStop;
      let bestDist = Infinity;
      for (const stop of stops) {
        const dist = Math.abs(edge[stop] - pct);
        if (
          dist < bestDist ||
          (dist === bestDist && stop === selectedStop)
        ) {
          bestDist = dist;
          nearest = stop;
        }
      }
      setSelectedStop(nearest);
      setStopPercent(nearest, pct);
    },
    [clientXToPercent, edge, selectedStop, setStopPercent],
  );

  const handleStopKeyDown = useCallback(
    (stopKey: OverlayGradientStopKey) =>
      (event: ReactKeyboardEvent<HTMLButtonElement>) => {
        const step = event.shiftKey ? 5 : 1;
        if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
          event.preventDefault();
          setStopPercent(stopKey, edge[stopKey] - step);
        } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
          event.preventDefault();
          setStopPercent(stopKey, edge[stopKey] + step);
        } else if (event.key === "Home") {
          event.preventDefault();
          setStopPercent(stopKey, 0);
        } else if (event.key === "End") {
          event.preventDefault();
          setStopPercent(stopKey, 100);
        }
      },
    [edge, setStopPercent],
  );

  const handleInlineEyedropper = useCallback(() => {
    if (isInlineEyedropperActive) {
      cancelEyedropper(eyedropperSourceId);
      return;
    }
    startEyedropper({
      sourceId: eyedropperSourceId,
      label: activeTargetLabel,
      onPick: (hex) => {
        const normalized = normalizeHexColor(hex);
        if (!normalized) return;
        updateTargetEdges((current) => ({ ...current, color: normalized }));
      },
    });
  }, [
    activeTargetLabel,
    cancelEyedropper,
    eyedropperSourceId,
    isInlineEyedropperActive,
    startEyedropper,
    updateTargetEdges,
  ]);

  const previewBarGradient = useMemo(
    () => buildEdgeCssGradient(edge, fallbackColor, "to right"),
    [edge, fallbackColor],
  );

  const getStopZIndex = (stopKey: OverlayGradientStopKey): number => {
    if (draggingStop === stopKey) return 20;
    if (selectedStop === stopKey) return 15;
    if (stopKey === "middle") return 12;
    if (stopKey === "end") return 11;
    return 10;
  };

  const tabItems: {
    key: OverlayGradientTabKey;
    label: string;
    dotState: "on" | "partial" | "off";
  }[] = [
    {
      key: "top",
      label: "Top",
      dotState: value.top.enabled ? "on" : "off",
    },
    {
      key: "bottom",
      label: "Bottom",
      dotState: value.bottom.enabled ? "on" : "off",
    },
    {
      key: "both",
      label: "Both",
      dotState:
        value.top.enabled && value.bottom.enabled
          ? "on"
          : value.top.enabled || value.bottom.enabled
            ? "partial"
            : "off",
    },
  ];

  const colorCodeLabel = hasMixedColor
    ? "Mixed"
    : hasCustomColor
      ? resolvedColor.toUpperCase()
      : "Auto (Theme)";

  return (
    <div className="overlay-gradient-card">
      <div className="overlay-gradient-header">
        <div
          className="overlay-gradient-tabs"
          role="tablist"
          aria-label="Overlay gradient edge"
        >
          {tabItems.map((tab) => {
            const isSelected = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`overlay-gradient-tab${isSelected ? " is-active" : ""}`}
                onClick={() => {
                  setActiveTab(tab.key);
                  setIsColorPickerOpen(false);
                }}
              >
                <span
                  className={`overlay-gradient-tab-dot${
                    tab.dotState === "on"
                      ? " is-on"
                      : tab.dotState === "partial"
                        ? " is-partial"
                        : ""
                  }`}
                  aria-hidden="true"
                />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          className="overlay-gradient-reset-btn"
          onClick={() => {
            updateTargetEdges(() => cloneEdgeGradient(DEFAULT_EDGE_GRADIENT));
            setIsColorPickerOpen(false);
          }}
          disabled={isDefault}
          title={
            isBothMode
              ? "Reset top and bottom gradients to default"
              : `Reset ${activeTab} gradient to default`
          }
        >
          <ResetIcon aria-hidden="true" />
          <span>Reset</span>
        </button>
      </div>

      {isBothMode && edgesDiffer ? (
        <p className="overlay-gradient-mixed-note">
          Top &amp; bottom differ — editing a setting applies it to both.
        </p>
      ) : null}

      <label className="toggle-field overlay-gradient-enable-toggle">
        <span>{activeTargetLabel}</span>
        <span className="theme-switch">
          <input
            type="checkbox"
            checked={isEdgeEnabled}
            onChange={(event) =>
              updateTargetEdges((current) => ({
                ...current,
                enabled: event.target.checked,
              }))
            }
          />
          <span className="theme-switch-track" aria-hidden="true" />
        </span>
      </label>

      {isEdgeEnabled ? (
        <div className="overlay-gradient-body">
          <div className="overlay-gradient-color-block">
            <span className="terrain-color-label">Gradient color</span>
            <div className="terrain-color-input-row">
              <button
                type="button"
                className={`overlay-gradient-swatch-btn${isColorPickerOpen ? " is-open" : ""}`}
                onClick={() => setIsColorPickerOpen((open) => !open)}
                aria-expanded={isColorPickerOpen}
              >
                <span
                  className="terrain-color-swatch"
                  style={{ backgroundColor: resolvedColor }}
                  aria-hidden="true"
                />
                <span className="terrain-color-code">{colorCodeLabel}</span>
              </button>
              <button
                type="button"
                className={`terrain-color-eyedropper-btn${isInlineEyedropperActive ? " is-active" : ""}`}
                onClick={handleInlineEyedropper}
                title={`Pick ${activeTargetLabel.toLowerCase()} color from map`}
                aria-label={`Pick ${activeTargetLabel.toLowerCase()} color from map`}
                aria-pressed={isInlineEyedropperActive}
              >
                <EyedropperIcon aria-hidden="true" />
              </button>
              {hasCustomColor ? (
                <button
                  type="button"
                  className="terrain-color-reset-btn"
                  onClick={() =>
                    updateTargetEdges((current) => ({ ...current, color: "" }))
                  }
                  title="Reset to theme background color"
                >
                  Auto
                </button>
              ) : null}
            </div>

            {isColorPickerOpen ? (
              <div className="overlay-gradient-picker-wrap">
                <ColorPicker
                  currentColor={resolvedColor}
                  suggestedColors={suggestedColors}
                  onChange={(color) =>
                    updateTargetEdges((current) => ({ ...current, color }))
                  }
                  onResetColor={() =>
                    updateTargetEdges((current) => ({ ...current, color: "" }))
                  }
                  canResetColor={hasCustomColor}
                  eyedropperLabel={activeTargetLabel}
                />
              </div>
            ) : null}
          </div>

          <div className="overlay-gradient-bar-section">
            <div className="overlay-gradient-bar-caption">
              <span>
                {activeTab === "both"
                  ? "0% Edge"
                  : activeTab === "top"
                    ? "0% Top edge"
                    : "0% Bottom edge"}
              </span>
              <span>100%</span>
            </div>

            <div
              ref={trackRef}
              className="overlay-gradient-track"
              onPointerDown={handleTrackPointerDown}
            >
              <div
                className="overlay-gradient-track-fill"
                style={{
                  backgroundImage: previewBarGradient ?? "none",
                }}
              />
              <span
                className="overlay-gradient-guide-line is-start"
                style={{ left: `${edge.start}%` }}
                aria-hidden="true"
              />
              <span
                className="overlay-gradient-guide-line is-middle"
                style={{ left: `${edge.middle}%` }}
                aria-hidden="true"
              />
              <span
                className="overlay-gradient-guide-line is-end"
                style={{ left: `${edge.end}%` }}
                aria-hidden="true"
              />
            </div>

            <div className="overlay-gradient-handles-rail">
              {(["start", "middle", "end"] as const).map((stopKey) => {
                const pos = edge[stopKey];
                const isSelected = selectedStop === stopKey;
                const isDragging = draggingStop === stopKey;
                const meta = STOP_META[stopKey];
                return (
                  <button
                    key={stopKey}
                    type="button"
                    role="slider"
                    aria-label={`${activeTargetLabel} ${meta.label} stop`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pos}
                    aria-valuetext={`${pos}%`}
                    title={`${meta.label} (${pos}%) — ${meta.hint}`}
                    className={`overlay-gradient-handle is-${stopKey}${isSelected ? " is-selected" : ""}${isDragging ? " is-dragging" : ""}`}
                    style={{
                      left: `${pos}%`,
                      zIndex: getStopZIndex(stopKey),
                    }}
                    onPointerDown={handleStopPointerDown(stopKey)}
                    onPointerMove={handleStopPointerMove(stopKey)}
                    onPointerUp={handleStopPointerUp(stopKey)}
                    onPointerCancel={handleStopPointerUp(stopKey)}
                    onFocus={() => setSelectedStop(stopKey)}
                    onKeyDown={handleStopKeyDown(stopKey)}
                  >
                    <span className="overlay-gradient-handle-tip" aria-hidden="true" />
                    <span
                      className="overlay-gradient-handle-swatch"
                      style={
                        stopKey === "end"
                          ? undefined
                          : { backgroundColor: resolvedColor }
                      }
                      aria-hidden="true"
                    >
                      <span className="overlay-gradient-handle-letter">
                        {meta.shortLabel}
                      </span>
                    </span>
                    {isDragging ? (
                      <span className="overlay-gradient-handle-tooltip">
                        {meta.label} {pos}%
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className="overlay-gradient-inputs">
              {(["start", "middle", "end"] as const).map((stopKey) => {
                const meta = STOP_META[stopKey];
                return (
                  <label
                    key={stopKey}
                    className={`overlay-gradient-stop-field${selectedStop === stopKey ? " is-selected" : ""}`}
                    title={meta.hint}
                  >
                    <span>{meta.label}</span>
                    <div className="overlay-gradient-stop-input-wrap">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={edge[stopKey]}
                        onFocus={() => setSelectedStop(stopKey)}
                        onChange={(event) => {
                          const raw = event.target.value;
                          if (raw === "") return;
                          setStopPercent(stopKey, Number(raw));
                        }}
                      />
                      <span className="overlay-gradient-stop-unit">%</span>
                    </div>
                  </label>
                );
              })}
            </div>

            <p className="overlay-gradient-hint">
              Solid {edge.start}%–{edge.middle}% · Fade {edge.middle}%–{edge.end}%
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

