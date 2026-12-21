import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ensureFont } from "@/core/services";
import type { FontOption } from "@/core/config";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import {
  DEFAULT_POSTER_TEXT_STROKE_WIDTH,
  DEFAULT_TEXT_BOX_LETTER_SPACING,
  DEFAULT_TEXT_BOX_LINE_HEIGHT,
  MAX_POSTER_TEXT_STROKE_WIDTH,
  MAX_TEXT_BOX_FONT_SIZE,
  MAX_TEXT_BOX_LETTER_SPACING,
  MAX_TEXT_BOX_LINE_HEIGHT,
  MAX_TEXT_BOX_ROTATION,
  MIN_POSTER_TEXT_STROKE_WIDTH,
  MIN_TEXT_BOX_FONT_SIZE,
  MIN_TEXT_BOX_LETTER_SPACING,
  MIN_TEXT_BOX_LINE_HEIGHT,
  MIN_TEXT_BOX_ROTATION,
  TEXT_BOX_WEIGHT_OPTIONS,
  createDefaultTextBox,
  getTextBoxSummaryTitle,
  resolveTextBoxColor,
  resolveTextBoxStrokeColor,
  type PosterTextBox,
  type PosterTextBoxAlign,
} from "@/features/poster/domain/textBoxes";
import ColorPicker from "@/features/theme/ui/ColorPicker";
import { useEyedropper } from "@/features/theme/ui/EyedropperContext";
import {
  AddIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  EyedropperIcon,
  ResetIcon,
  TrashIcon,
} from "@/shared/ui/Icons";
import { normalizeHexColor, toUniqueHexColors } from "@/shared/utils/color";

const FONT_SIZE_SLIDER_STEPS = 1000;
const FONT_SIZE_LOG_RATIO = Math.log(
  MAX_TEXT_BOX_FONT_SIZE / MIN_TEXT_BOX_FONT_SIZE,
);

function fontSizeToSliderValue(fontSize: number): number {
  const clamped = Math.max(
    MIN_TEXT_BOX_FONT_SIZE,
    Math.min(MAX_TEXT_BOX_FONT_SIZE, fontSize),
  );
  return Math.round(
    (Math.log(clamped / MIN_TEXT_BOX_FONT_SIZE) / FONT_SIZE_LOG_RATIO) *
      FONT_SIZE_SLIDER_STEPS,
  );
}

function sliderValueToFontSize(sliderVal: number): number {
  const t = Math.max(0, Math.min(FONT_SIZE_SLIDER_STEPS, sliderVal)) / FONT_SIZE_SLIDER_STEPS;
  return Math.round(
    MIN_TEXT_BOX_FONT_SIZE * Math.exp(t * FONT_SIZE_LOG_RATIO),
  );
}

interface TextBoxesSectionProps {
  textBoxes: PosterTextBox[];
  activeTextBoxId: string | null;
  effectiveTheme: ResolvedTheme;
  fontOptions: FontOption[];
  onAddTextBox: (box: PosterTextBox) => void;
  onUpdateTextBox: (id: string, changes: Partial<PosterTextBox>) => void;
  onRemoveTextBox: (id: string) => void;
  onDuplicateTextBox: (id: string) => void;
  onSelectTextBox: (id: string | null) => void;
}

const ALIGN_OPTIONS: ReadonlyArray<{
  value: PosterTextBoxAlign;
  label: string;
}> = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];

export default function TextBoxesSection({
  textBoxes,
  activeTextBoxId,
  effectiveTheme,
  fontOptions,
  onAddTextBox,
  onUpdateTextBox,
  onRemoveTextBox,
  onDuplicateTextBox,
  onSelectTextBox,
}: TextBoxesSectionProps) {
  const previewsRequested = useRef(false);
  const [expandedBoxId, setExpandedBoxId] = useState<string | null>(
    activeTextBoxId,
  );
  const [openColorPicker, setOpenColorPicker] = useState<{
    boxId: string;
    target: "fill" | "stroke";
  } | null>(null);
  const { activeSourceId, startEyedropper, cancelEyedropper } = useEyedropper();

  // Keep expanded sidebar card synced when user clicks a box directly on the poster
  useEffect(() => {
    if (activeTextBoxId) {
      setExpandedBoxId(activeTextBoxId);
    }
  }, [activeTextBoxId]);

  // Close color picker if its box was deleted
  useEffect(() => {
    if (
      openColorPicker &&
      !textBoxes.some((b) => b.id === openColorPicker.boxId)
    ) {
      setOpenColorPicker(null);
    }
  }, [openColorPicker, textBoxes]);

  useEffect(() => {
    return () => {
      for (const box of textBoxes) {
        cancelEyedropper(`textbox:${box.id}:fill`);
        cancelEyedropper(`textbox:${box.id}:stroke`);
      }
    };
  }, [cancelEyedropper, textBoxes]);

  const suggestedColors = useMemo(
    () =>
      toUniqueHexColors([
        effectiveTheme.ui.text,
        effectiveTheme.ui.bg,
        effectiveTheme.map.land,
        effectiveTheme.map.water,
        effectiveTheme.map.parks,
        effectiveTheme.map.roads.major,
        "#FFFFFF",
        "#000000",
      ]),
    [effectiveTheme],
  );

  const preloadFontPreviews = useCallback(() => {
    if (previewsRequested.current) return;
    previewsRequested.current = true;
    const families = fontOptions
      .map((option) => String(option.value || "").trim())
      .filter(Boolean);
    void Promise.allSettled(families.map((family) => ensureFont(family)));
  }, [fontOptions]);

  const handleAddBox = () => {
    const nextBox = createDefaultTextBox(textBoxes.length);
    onAddTextBox(nextBox);
    setExpandedBoxId(nextBox.id);
    setOpenColorPicker(null);
  };

  const toggleBoxExpanded = (boxId: string) => {
    setExpandedBoxId((current) => {
      const next = current === boxId ? null : boxId;
      onSelectTextBox(next);
      return next;
    });
  };

  const handleEyedropper = (boxId: string, target: "fill" | "stroke") => {
    const sourceId = `textbox:${boxId}:${target}`;
    if (activeSourceId === sourceId) {
      cancelEyedropper(sourceId);
      return;
    }
    startEyedropper({
      sourceId,
      label: target === "fill" ? "Text box color" : "Text box stroke",
      onPick: (hex) => {
        const normalized = normalizeHexColor(hex);
        if (!normalized) return;
        if (target === "fill") {
          onUpdateTextBox(boxId, { color: normalized });
        } else {
          onUpdateTextBox(boxId, { strokeColor: normalized });
        }
      },
    });
  };

  return (
    <div className="textbox-section">
      <div className="textbox-section__header">
        <span className="textbox-section__count">
          {textBoxes.length === 0
            ? "No text boxes yet"
            : `${textBoxes.length} ${textBoxes.length === 1 ? "text box" : "text boxes"}`}
        </span>
        <button
          type="button"
          className="textbox-add-btn"
          onClick={handleAddBox}
        >
          <AddIcon aria-hidden="true" />
          <span>Add Text Box</span>
        </button>
      </div>

      {textBoxes.length === 0 ? (
        <p className="textbox-empty-hint">
          Add one or more multi-line text boxes, then click any box on the
          poster to drag, scale from corners, rotate, or double-click to type.
        </p>
      ) : (
        <div className="textbox-list">
          {textBoxes.map((box, index) => {
            const isExpanded = expandedBoxId === box.id;
            const isSelected = activeTextBoxId === box.id;
            const summaryTitle = getTextBoxSummaryTitle(box, index);
            const resolvedColor = resolveTextBoxColor(
              box.color,
              effectiveTheme.ui.text,
            );
            const hasCustomColor = Boolean(normalizeHexColor(box.color));
            const resolvedStrokeColor = resolveTextBoxStrokeColor(
              box.strokeColor,
              effectiveTheme.ui.bg,
            );
            const hasCustomStrokeColor = Boolean(
              normalizeHexColor(box.strokeColor),
            );
            const isFillPickerOpen =
              openColorPicker?.boxId === box.id &&
              openColorPicker.target === "fill";
            const isStrokePickerOpen =
              openColorPicker?.boxId === box.id &&
              openColorPicker.target === "stroke";
            const fillEyedropperActive =
              activeSourceId === `textbox:${box.id}:fill`;
            const strokeEyedropperActive =
              activeSourceId === `textbox:${box.id}:stroke`;

            return (
              <div
                key={box.id}
                className={`textbox-card${isSelected ? " is-selected" : ""}${!box.visible ? " is-hidden" : ""}`}
              >
                <div className="textbox-card__header">
                  <button
                    type="button"
                    className="textbox-card__toggle"
                    onClick={() => toggleBoxExpanded(box.id)}
                    aria-expanded={isExpanded}
                    title={summaryTitle}
                  >
                    <span
                      className="textbox-card__swatch"
                      style={{ backgroundColor: resolvedColor }}
                      aria-hidden="true"
                    />
                    <span className="textbox-card__title">{summaryTitle}</span>
                    <span className="textbox-card__chevron" aria-hidden="true">
                      {isExpanded ? <ChevronUpIcon /> : <ChevronDownIcon />}
                    </span>
                  </button>

                  <div className="textbox-card__actions">
                    <button
                      type="button"
                      className={`route-card__icon-btn${!box.visible ? " is-muted" : ""}`}
                      onClick={() =>
                        onUpdateTextBox(box.id, { visible: !box.visible })
                      }
                      title={box.visible ? "Hide text box" : "Show text box"}
                      aria-label={
                        box.visible
                          ? `Hide ${summaryTitle}`
                          : `Show ${summaryTitle}`
                      }
                    >
                      {box.visible ? <EyeIcon /> : <EyeOffIcon />}
                    </button>
                    <button
                      type="button"
                      className="route-card__icon-btn"
                      onClick={() => onDuplicateTextBox(box.id)}
                      title="Duplicate text box"
                      aria-label={`Duplicate ${summaryTitle}`}
                    >
                      <CopyIcon />
                    </button>
                    <button
                      type="button"
                      className="route-card__icon-btn textbox-card__delete-btn"
                      onClick={() => onRemoveTextBox(box.id)}
                      title="Delete text box"
                      aria-label={`Delete ${summaryTitle}`}
                    >
                      <TrashIcon />
                    </button>
                  </div>
                </div>

                {isExpanded ? (
                  <div className="textbox-card__body">
                    <label className="textbox-field">
                      <span>Text (multi-line)</span>
                      <textarea
                        className="textbox-textarea"
                        rows={3}
                        value={box.text}
                        onFocus={() => onSelectTextBox(box.id)}
                        onChange={(e) =>
                          onUpdateTextBox(box.id, { text: e.target.value })
                        }
                        placeholder="Enter one or more lines of text..."
                      />
                    </label>

                    <label className="textbox-field">
                      <span>Font</span>
                      <select
                        className="form-control-tall"
                        value={box.fontFamily}
                        onFocus={preloadFontPreviews}
                        onMouseDown={preloadFontPreviews}
                        onTouchStart={preloadFontPreviews}
                        onChange={(e) => {
                          const nextFamily = e.target.value;
                          onUpdateTextBox(box.id, { fontFamily: nextFamily });
                          if (nextFamily.trim()) {
                            void ensureFont(nextFamily.trim());
                          }
                        }}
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

                    <div className="textbox-field">
                      <span>Weight</span>
                      <div className="textbox-segmented textbox-segmented--4">
                        {TEXT_BOX_WEIGHT_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            className={`textbox-segmented__btn${box.fontWeight === opt.value ? " is-active" : ""}`}
                            onClick={() =>
                              onUpdateTextBox(box.id, { fontWeight: opt.value })
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="elevation-profile-range-field">
                      <div className="elevation-profile-range-header">
                        <span>Font size</span>
                        <span className="elevation-profile-range-value">
                          {box.fontSize}px
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Text box font size"
                        min={0}
                        max={FONT_SIZE_SLIDER_STEPS}
                        step={1}
                        value={fontSizeToSliderValue(box.fontSize)}
                        onChange={(e) =>
                          onUpdateTextBox(box.id, {
                            fontSize: sliderValueToFontSize(
                              Number(e.target.value),
                            ),
                          })
                        }
                      />
                    </div>

                    <div className="overlay-gradient-color-block">
                      <span className="terrain-color-label">Text color</span>
                      <div className="terrain-color-input-row">
                        <button
                          type="button"
                          className={`overlay-gradient-swatch-btn${isFillPickerOpen ? " is-open" : ""}`}
                          onClick={() =>
                            setOpenColorPicker((prev) =>
                              prev?.boxId === box.id && prev.target === "fill"
                                ? null
                                : { boxId: box.id, target: "fill" },
                            )
                          }
                          aria-expanded={isFillPickerOpen}
                        >
                          <span
                            className="terrain-color-swatch"
                            style={{ backgroundColor: resolvedColor }}
                            aria-hidden="true"
                          />
                          <span className="terrain-color-code">
                            {hasCustomColor
                              ? resolvedColor.toUpperCase()
                              : "Auto (Theme)"}
                          </span>
                        </button>
                        <button
                          type="button"
                          className={`terrain-color-eyedropper-btn${fillEyedropperActive ? " is-active" : ""}`}
                          onClick={() => handleEyedropper(box.id, "fill")}
                          title="Pick text color from map"
                          aria-label="Pick text color from map"
                          aria-pressed={fillEyedropperActive}
                        >
                          <EyedropperIcon aria-hidden="true" />
                        </button>
                        {hasCustomColor ? (
                          <button
                            type="button"
                            className="terrain-color-reset-btn"
                            onClick={() =>
                              onUpdateTextBox(box.id, { color: "" })
                            }
                            title="Reset text color to theme"
                          >
                            Auto
                          </button>
                        ) : null}
                      </div>

                      {isFillPickerOpen ? (
                        <div className="overlay-gradient-picker-wrap">
                          <ColorPicker
                            currentColor={resolvedColor}
                            suggestedColors={suggestedColors}
                            onChange={(hex) =>
                              onUpdateTextBox(box.id, { color: hex })
                            }
                            onResetColor={() =>
                              onUpdateTextBox(box.id, { color: "" })
                            }
                            canResetColor={hasCustomColor}
                            eyedropperLabel="Text box color"
                          />
                        </div>
                      ) : null}
                    </div>

                    <div className="elevation-profile-range-field">
                      <div className="elevation-profile-range-header">
                        <span>Opacity</span>
                        <span className="elevation-profile-range-value">
                          {Math.round(box.opacity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Text box opacity"
                        min={10}
                        max={100}
                        step={1}
                        value={Math.round(box.opacity * 100)}
                        onChange={(e) =>
                          onUpdateTextBox(box.id, {
                            opacity: Number(e.target.value) / 100,
                          })
                        }
                      />
                    </div>

                    <div className="textbox-field">
                      <span>Alignment</span>
                      <div className="textbox-segmented textbox-segmented--3">
                        {ALIGN_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            className={`textbox-segmented__btn${box.align === opt.value ? " is-active" : ""}`}
                            onClick={() =>
                              onUpdateTextBox(box.id, { align: opt.value })
                            }
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="textbox-two-col">
                      <div className="elevation-profile-range-field">
                        <div className="elevation-profile-range-header">
                          <span>Line height</span>
                          <span className="elevation-profile-range-value">
                            {box.lineHeight.toFixed(2)}
                          </span>
                        </div>
                        <input
                          type="range"
                          aria-label="Line height"
                          min={MIN_TEXT_BOX_LINE_HEIGHT}
                          max={MAX_TEXT_BOX_LINE_HEIGHT}
                          step={0.05}
                          value={box.lineHeight}
                          onChange={(e) =>
                            onUpdateTextBox(box.id, {
                              lineHeight: Number(e.target.value),
                            })
                          }
                        />
                      </div>

                      <div className="elevation-profile-range-field">
                        <div className="elevation-profile-range-header">
                          <span>Letter spacing</span>
                          <span className="elevation-profile-range-value">
                            {box.letterSpacing.toFixed(2)}em
                          </span>
                        </div>
                        <input
                          type="range"
                          aria-label="Letter spacing"
                          min={MIN_TEXT_BOX_LETTER_SPACING}
                          max={MAX_TEXT_BOX_LETTER_SPACING}
                          step={0.01}
                          value={box.letterSpacing}
                          onChange={(e) =>
                            onUpdateTextBox(box.id, {
                              letterSpacing: Number(e.target.value),
                            })
                          }
                        />
                      </div>
                    </div>

                    {(box.lineHeight !== DEFAULT_TEXT_BOX_LINE_HEIGHT ||
                      box.letterSpacing !== DEFAULT_TEXT_BOX_LETTER_SPACING) && (
                      <div className="textbox-inline-reset-row">
                        <button
                          type="button"
                          className="overlay-gradient-reset-btn"
                          onClick={() =>
                            onUpdateTextBox(box.id, {
                              lineHeight: DEFAULT_TEXT_BOX_LINE_HEIGHT,
                              letterSpacing: DEFAULT_TEXT_BOX_LETTER_SPACING,
                            })
                          }
                        >
                          <ResetIcon aria-hidden="true" />
                          <span>Reset spacing</span>
                        </button>
                      </div>
                    )}

                    <label className="toggle-field">
                      <span>Uppercase</span>
                      <span className="theme-switch theme-switch--sm">
                        <input
                          type="checkbox"
                          checked={box.uppercase}
                          onChange={(e) =>
                            onUpdateTextBox(box.id, {
                              uppercase: e.target.checked,
                            })
                          }
                        />
                        <span
                          className="theme-switch-track"
                          aria-hidden="true"
                        />
                      </span>
                    </label>

                    <label className="toggle-field">
                      <span>Text stroke</span>
                      <span className="theme-switch theme-switch--sm">
                        <input
                          type="checkbox"
                          checked={box.strokeEnabled}
                          onChange={(e) => {
                            const enabled = e.target.checked;
                            onUpdateTextBox(box.id, {
                              strokeEnabled: enabled,
                              strokeWidth:
                                box.strokeWidth ||
                                DEFAULT_POSTER_TEXT_STROKE_WIDTH,
                            });
                            if (!enabled && isStrokePickerOpen) {
                              setOpenColorPicker(null);
                            }
                          }}
                        />
                        <span
                          className="theme-switch-track"
                          aria-hidden="true"
                        />
                      </span>
                    </label>

                    {box.strokeEnabled ? (
                      <div className="textbox-stroke-subpanel">
                        <div className="elevation-profile-range-field">
                          <div className="elevation-profile-range-header">
                            <span>Stroke size</span>
                            <span className="elevation-profile-range-value">
                              {box.strokeWidth}
                            </span>
                          </div>
                          <input
                            type="range"
                            aria-label="Text box stroke size"
                            min={MIN_POSTER_TEXT_STROKE_WIDTH}
                            max={MAX_POSTER_TEXT_STROKE_WIDTH}
                            step={0.5}
                            value={box.strokeWidth}
                            onChange={(e) =>
                              onUpdateTextBox(box.id, {
                                strokeWidth: Number(e.target.value),
                              })
                            }
                          />
                        </div>

                        <div className="overlay-gradient-color-block">
                          <span className="terrain-color-label">
                            Stroke color
                          </span>
                          <div className="terrain-color-input-row">
                            <button
                              type="button"
                              className={`overlay-gradient-swatch-btn${isStrokePickerOpen ? " is-open" : ""}`}
                              onClick={() =>
                                setOpenColorPicker((prev) =>
                                  prev?.boxId === box.id &&
                                  prev.target === "stroke"
                                    ? null
                                    : { boxId: box.id, target: "stroke" },
                                )
                              }
                              aria-expanded={isStrokePickerOpen}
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
                              className={`terrain-color-eyedropper-btn${strokeEyedropperActive ? " is-active" : ""}`}
                              onClick={() => handleEyedropper(box.id, "stroke")}
                              title="Pick stroke color from map"
                              aria-label="Pick stroke color from map"
                              aria-pressed={strokeEyedropperActive}
                            >
                              <EyedropperIcon aria-hidden="true" />
                            </button>
                            {hasCustomStrokeColor ? (
                              <button
                                type="button"
                                className="terrain-color-reset-btn"
                                onClick={() =>
                                  onUpdateTextBox(box.id, { strokeColor: "" })
                                }
                                title="Reset stroke color to theme background"
                              >
                                Auto
                              </button>
                            ) : null}
                          </div>

                          {isStrokePickerOpen ? (
                            <div className="overlay-gradient-picker-wrap">
                              <ColorPicker
                                currentColor={resolvedStrokeColor}
                                suggestedColors={suggestedColors}
                                onChange={(hex) =>
                                  onUpdateTextBox(box.id, { strokeColor: hex })
                                }
                                onResetColor={() =>
                                  onUpdateTextBox(box.id, { strokeColor: "" })
                                }
                                canResetColor={hasCustomStrokeColor}
                                eyedropperLabel="Text box stroke"
                              />
                            </div>
                          ) : null}
                        </div>
                      </div>
                    ) : null}

                    {/* Transform controls (synced with direct poster drag/scale/rotate) */}
                    <div className="textbox-transform-panel">
                      <div className="textbox-transform-header">
                        <span>Position &amp; Rotation</span>
                        <div className="textbox-transform-quick">
                          <button
                            type="button"
                            className="overlay-gradient-reset-btn"
                            onClick={() =>
                              onUpdateTextBox(box.id, { x: 0.5 })
                            }
                            title="Center horizontally"
                          >
                            Center X
                          </button>
                          {box.rotation !== 0 ? (
                            <button
                              type="button"
                              className="overlay-gradient-reset-btn"
                              onClick={() =>
                                onUpdateTextBox(box.id, { rotation: 0 })
                              }
                              title="Reset rotation to 0°"
                            >
                              0°
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="textbox-two-col">
                        <div className="elevation-profile-range-field">
                          <div className="elevation-profile-range-header">
                            <span>X</span>
                            <span className="elevation-profile-range-value">
                              {Math.round(box.x * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            aria-label="Horizontal position"
                            min={0}
                            max={100}
                            step={0.5}
                            value={Math.round(box.x * 1000) / 10}
                            onChange={(e) =>
                              onUpdateTextBox(box.id, {
                                x: Number(e.target.value) / 100,
                              })
                            }
                          />
                        </div>

                        <div className="elevation-profile-range-field">
                          <div className="elevation-profile-range-header">
                            <span>Y</span>
                            <span className="elevation-profile-range-value">
                              {Math.round(box.y * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            aria-label="Vertical position"
                            min={0}
                            max={100}
                            step={0.5}
                            value={Math.round(box.y * 1000) / 10}
                            onChange={(e) =>
                              onUpdateTextBox(box.id, {
                                y: Number(e.target.value) / 100,
                              })
                            }
                          />
                        </div>
                      </div>

                      <div className="elevation-profile-range-field">
                        <div className="elevation-profile-range-header">
                          <span>Rotation</span>
                          <span className="elevation-profile-range-value">
                            {Math.round(box.rotation)}°
                          </span>
                        </div>
                        <input
                          type="range"
                          aria-label="Rotation angle"
                          min={MIN_TEXT_BOX_ROTATION}
                          max={MAX_TEXT_BOX_ROTATION}
                          step={1}
                          value={Math.round(box.rotation)}
                          onChange={(e) =>
                            onUpdateTextBox(box.id, {
                              rotation: Number(e.target.value),
                            })
                          }
                        />
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
