import { useMemo } from "react";
import {
  DISPLAY_PALETTE_KEYS,
  PALETTE_COLOR_LABELS,
  type ResolvedTheme,
  type ThemeColorKey,
} from "@/features/theme/domain/types";
import { getThemeColorByPath } from "@/features/theme/domain/colorPaths";
import { buildDynamicColorChoices } from "@/features/theme/domain/colorSuggestions";
import { normalizeHexColor } from "@/shared/utils/color";
import ColorPicker from "./ColorPicker";

const FALLBACK_COLOR = "#000000";

interface InlineThemeColorPickerProps {
  colorKey: ThemeColorKey;
  label?: string;
  selectedTheme: ResolvedTheme;
  customColors: Record<string, string>;
  onColorChange: (key: string, value: string) => void;
  onClose?: () => void;
}

export function resolveThemeColorKeyValue(
  selectedTheme: ResolvedTheme,
  customColors: Record<string, string>,
  colorKey: ThemeColorKey,
): {
  currentColor: string;
  originalColor: string;
  isModified: boolean;
} {
  const original =
    normalizeHexColor(getThemeColorByPath(selectedTheme, colorKey)) ||
    FALLBACK_COLOR;
  const override = normalizeHexColor(customColors[colorKey]);
  const current = override || original;
  return {
    currentColor: current,
    originalColor: original,
    isModified: Boolean(override && override !== original),
  };
}

export default function InlineThemeColorPicker({
  colorKey,
  label,
  selectedTheme,
  customColors,
  onColorChange,
  onClose,
}: InlineThemeColorPickerProps) {
  const displayLabel = label ?? PALETTE_COLOR_LABELS[colorKey] ?? colorKey;

  const currentPalette = useMemo(
    () =>
      DISPLAY_PALETTE_KEYS.map((key) => {
        const base = getThemeColorByPath(selectedTheme, key) || FALLBACK_COLOR;
        return customColors[key] ?? base;
      }),
    [customColors, selectedTheme],
  );

  const { currentColor, originalColor, isModified } = useMemo(
    () => resolveThemeColorKeyValue(selectedTheme, customColors, colorKey),
    [colorKey, customColors, selectedTheme],
  );

  const choices = useMemo(
    () => buildDynamicColorChoices(currentColor, currentPalette),
    [currentColor, currentPalette],
  );

  return (
    <div className="data-layer-picker-card">
      <div className="data-layer-picker-header">
        <span className="terrain-color-label">{displayLabel} color</span>
        {onClose ? (
          <button
            type="button"
            className="terrain-color-reset-btn"
            onClick={onClose}
          >
            Done
          </button>
        ) : null}
      </div>
      <ColorPicker
        currentColor={currentColor}
        suggestedColors={choices.suggestedColors}
        moreColors={choices.moreColors}
        onChange={(hex: string) => onColorChange(colorKey, hex)}
        onResetColor={() => onColorChange(colorKey, originalColor)}
        canResetColor={isModified}
        eyedropperLabel={displayLabel}
      />
    </div>
  );
}
