import { useEffect, useState } from "react";
import type { ResolvedTheme, ThemeColorKey } from "@/features/theme/domain/types";
import {
  MAX_PLACE_NAME_DETAIL,
  MAX_POLITICAL_BOUNDARY_DETAIL,
  MIN_PLACE_NAME_DETAIL,
  MIN_POLITICAL_BOUNDARY_DETAIL,
  PLACE_NAME_DETAIL_LABELS,
  POLITICAL_BOUNDARY_DETAIL_LABELS,
  normalizePlaceNameDetail,
  normalizePoliticalBoundaryDetail,
} from "@/features/map/infrastructure/maplibreStyle";
import InlineThemeColorPicker, {
  resolveThemeColorKeyValue,
} from "@/features/theme/ui/InlineThemeColorPicker";
import MarkersSection from "@/features/markers/ui/MarkersSection";
import { ChevronDownIcon } from "@/shared/ui/Icons";

interface LayerForm {
  includeLandcover: boolean;
  includeBuildings: boolean;
  includeWater: boolean;
  includeWaterways: boolean;
  includeParks: boolean;
  includeAeroway: boolean;
  includePlaceNames: boolean;
  placeNameDetail: string;
  placeNamesPolitical: boolean;
  placeNamesPeaks: boolean;
  placeNamesParks: boolean;
  placeNamesWater: boolean;
  includePoliticalBoundaries: boolean;
  politicalBoundaryDetail: string;
  politicalBoundariesCounty: boolean;
  includeRail: boolean;
  includeRoads: boolean;
  includeRoadPath: boolean;
  includeRoadMinorLow: boolean;
  includeRoadOutline: boolean;
  includeTerrain3d: boolean;
  includeSatelliteLand: boolean;
  includePapercut: boolean;
  includeWatercolor: boolean;
}

interface LayersSectionProps {
  form: LayerForm;
  selectedTheme: ResolvedTheme;
  customColors: Record<string, string>;
  onChange: (
    event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => void;
  onColorChange: (key: string, value: string) => void;
}

const ROAD_SUB_KEYS: ThemeColorKey[] = [
  "map.roads.major",
  "map.roads.minor_high",
  "map.roads.minor_mid",
  "map.roads.minor_low",
  "map.roads.outline",
];

export default function LayersSection({
  form,
  selectedTheme,
  customColors,
  onChange,
  onColorChange,
}: LayersSectionProps) {
  const [activeColorKey, setActiveColorKey] = useState<ThemeColorKey | null>(
    null,
  );
  const [isRoadsExpanded, setIsRoadsExpanded] = useState(false);

  const toggleColorKey = (key: ThemeColorKey) => {
    setActiveColorKey((prev) => (prev === key ? null : key));
  };

  // Close the active color picker if its owning layer gets turned off
  useEffect(() => {
    if (!activeColorKey) return;
    const baseLandReplaced =
      form.includeSatelliteLand ||
      form.includePapercut ||
      form.includeWatercolor;
    const disabledMap: Partial<Record<ThemeColorKey, boolean>> = {
      "map.landcover": !form.includeLandcover || baseLandReplaced,
      "map.water": !form.includeWater,
      "map.waterway": !form.includeWaterways,
      "map.parks": !form.includeParks || baseLandReplaced,
      "map.buildings": !form.includeBuildings,
      "map.aeroway": !form.includeAeroway,
      "map.rail": !form.includeRail,
      "map.roads.path": !form.includeRoadPath,
      "map.roads.major": !form.includeRoads,
      "map.roads.minor_high": !form.includeRoads,
      "map.roads.minor_mid": !form.includeRoads,
      "map.roads.minor_low": !form.includeRoads || !form.includeRoadMinorLow,
      "map.roads.outline": !form.includeRoads || !form.includeRoadOutline,
    };
    if (disabledMap[activeColorKey]) {
      setActiveColorKey(null);
    }
  }, [
    activeColorKey,
    form.includeAeroway,
    form.includeBuildings,
    form.includeLandcover,
    form.includePapercut,
    form.includeParks,
    form.includeRail,
    form.includeRoadMinorLow,
    form.includeRoadOutline,
    form.includeRoadPath,
    form.includeRoads,
    form.includeSatelliteLand,
    form.includeWater,
    form.includeWatercolor,
    form.includeWaterways,
  ]);

  useEffect(() => {
    if (!form.includeRoads) {
      setIsRoadsExpanded(false);
    }
  }, [form.includeRoads]);

  const safePlaceNameDetail = normalizePlaceNameDetail(form.placeNameDetail);
  const placeNameDetailLabel =
    PLACE_NAME_DETAIL_LABELS[safePlaceNameDetail] ?? "Cities";

  const safePoliticalBoundaryDetail = normalizePoliticalBoundaryDetail(
    form.politicalBoundaryDetail,
  );
  const politicalBoundaryDetailLabel =
    POLITICAL_BOUNDARY_DETAIL_LABELS[safePoliticalBoundaryDetail] ??
    "Countries & states";

  const renderColorSwatchButton = (
    colorKey: ThemeColorKey,
    label: string,
    showHex: boolean = false,
  ) => {
    const { currentColor } = resolveThemeColorKeyValue(
      selectedTheme,
      customColors,
      colorKey,
    );
    const isOpen = activeColorKey === colorKey;
    return (
      <button
        type="button"
        className={`data-layer-swatch-btn${showHex ? "" : " data-layer-swatch-btn--compact"}${isOpen ? " is-open" : ""}`}
        onClick={() => toggleColorKey(colorKey)}
        aria-expanded={isOpen}
        aria-label={`Edit ${label} color (${currentColor.toUpperCase()})`}
        title={`Edit ${label} color (${currentColor.toUpperCase()})`}
      >
        <span
          className="data-layer-swatch"
          style={{ backgroundColor: currentColor }}
          aria-hidden="true"
        />
        {showHex ? (
          <span className="data-layer-hex">{currentColor.toUpperCase()}</span>
        ) : null}
      </button>
    );
  };

  const renderToggleColorRow = ({
    label,
    toggleName,
    checked,
    colorKey,
    disabled = false,
    disabledTitle,
    suffix,
  }: {
    label: string;
    toggleName: string;
    checked: boolean;
    colorKey: ThemeColorKey;
    disabled?: boolean;
    disabledTitle?: string;
    suffix?: string;
  }) => {
    const showColor = checked && !disabled;
    return (
      <div className="data-layer-entry" key={toggleName}>
        <div
          className="data-layer-row"
          style={disabled ? { opacity: 0.55 } : undefined}
          title={disabled ? disabledTitle : undefined}
        >
          <span className="data-layer-label">
            {label}
            {suffix ?? ""}
          </span>
          <div className="data-layer-actions">
            {showColor ? renderColorSwatchButton(colorKey, label) : null}
            <label className="theme-switch" aria-label={`Toggle ${label}`}>
              <input
                type="checkbox"
                name={toggleName}
                checked={checked}
                disabled={disabled}
                onChange={onChange}
              />
              <span className="theme-switch-track" aria-hidden="true" />
            </label>
          </div>
        </div>
        {showColor && activeColorKey === colorKey ? (
          <InlineThemeColorPicker
            colorKey={colorKey}
            label={label}
            selectedTheme={selectedTheme}
            customColors={customColors}
            onColorChange={onColorChange}
            onClose={() => setActiveColorKey(null)}
          />
        ) : null}
      </div>
    );
  };

  const renderRoadSubColorRow = (
    colorKey: ThemeColorKey,
    label: string,
    toggle?: { name: string; checked: boolean },
  ) => {
    const isEnabled = toggle ? toggle.checked : true;
    return (
      <div className="data-layer-subentry" key={colorKey}>
        <div className="data-layer-subrow">
          <span className="data-layer-sublabel">{label}</span>
          <div className="data-layer-actions">
            {isEnabled ? renderColorSwatchButton(colorKey, label, !toggle) : null}
            {toggle ? (
              <label
                className="theme-switch theme-switch--sm"
                aria-label={`Toggle ${label}`}
              >
                <input
                  type="checkbox"
                  name={toggle.name}
                  checked={toggle.checked}
                  onChange={onChange}
                />
                <span className="theme-switch-track" aria-hidden="true" />
              </label>
            ) : null}
          </div>
        </div>
        {isEnabled && activeColorKey === colorKey ? (
          <InlineThemeColorPicker
            colorKey={colorKey}
            label={label}
            selectedTheme={selectedTheme}
            customColors={customColors}
            onColorChange={onColorChange}
            onClose={() => setActiveColorKey(null)}
          />
        ) : null}
      </div>
    );
  };

  const isAnyRoadSubColorOpen =
    activeColorKey !== null && ROAD_SUB_KEYS.includes(activeColorKey);

  return (
    <div className="layers-panel-stack">
      <section className="panel-block">
        <p className="section-summary-label">DATA LAYERS</p>

        {/* Land (base background — color picker only, always visible) */}
        <div className="data-layer-entry">
          <div className="data-layer-row">
            <span className="data-layer-label">Land</span>
            <div className="data-layer-actions">
              {renderColorSwatchButton("map.land", "Land", true)}
            </div>
          </div>
          {activeColorKey === "map.land" ? (
            <InlineThemeColorPicker
              colorKey="map.land"
              label="Land"
              selectedTheme={selectedTheme}
              customColors={customColors}
              onColorChange={onColorChange}
              onClose={() => setActiveColorKey(null)}
            />
          ) : null}
        </div>

        {renderToggleColorRow({
          label: "Landcover",
          toggleName: "includeLandcover",
          checked: Boolean(form.includeLandcover),
          colorKey: "map.landcover",
          disabled: Boolean(
            form.includeSatelliteLand ||
              form.includePapercut ||
              form.includeWatercolor,
          ),
          disabledTitle: form.includeWatercolor
            ? "Ignored while watercolor terrain is active"
            : form.includePapercut
              ? "Ignored while papercut terrain is active"
              : "Ignored while satellite land coloring is active",
          suffix: form.includeWatercolor
            ? " (watercolor)"
            : form.includePapercut
              ? " (papercut)"
              : form.includeSatelliteLand
                ? " (satellite)"
                : "",
        })}

        {renderToggleColorRow({
          label: "Water",
          toggleName: "includeWater",
          checked: Boolean(form.includeWater),
          colorKey: "map.water",
        })}

        {renderToggleColorRow({
          label: "Waterways",
          toggleName: "includeWaterways",
          checked: Boolean(form.includeWaterways),
          colorKey: "map.waterway",
        })}

        {renderToggleColorRow({
          label: "Parks",
          toggleName: "includeParks",
          checked: Boolean(form.includeParks),
          colorKey: "map.parks",
          disabled: Boolean(
            form.includeSatelliteLand ||
              form.includePapercut ||
              form.includeWatercolor,
          ),
          disabledTitle: form.includeWatercolor
            ? "Ignored while watercolor terrain is active"
            : form.includePapercut
              ? "Ignored while papercut terrain is active"
              : "Ignored while satellite land coloring is active",
          suffix: form.includeWatercolor
            ? " (watercolor)"
            : form.includePapercut
              ? " (papercut)"
              : form.includeSatelliteLand
                ? " (satellite)"
                : "",
        })}

        {renderToggleColorRow({
          label: "Buildings",
          toggleName: "includeBuildings",
          checked: Boolean(form.includeBuildings),
          colorKey: "map.buildings",
        })}

        {/* Roads — toggle + collapsible sub-rows for the 5 road colors */}
        <div className="data-layer-entry">
          <div className="data-layer-row">
            <button
              type="button"
              className={`data-layer-expand-trigger${isRoadsExpanded ? " is-open" : ""}`}
              onClick={() => {
                if (form.includeRoads) {
                  setIsRoadsExpanded((open) => !open);
                }
              }}
              disabled={!form.includeRoads}
              aria-expanded={form.includeRoads && isRoadsExpanded}
            >
              <span className="data-layer-label">Roads</span>
              {form.includeRoads ? (
                <ChevronDownIcon className="data-layer-expand-chevron" />
              ) : null}
            </button>
            <div className="data-layer-actions">
              {form.includeRoads ? (
                <button
                  type="button"
                  className={`data-layer-subcount-btn${isRoadsExpanded || isAnyRoadSubColorOpen ? " is-open" : ""}`}
                  onClick={() => setIsRoadsExpanded((open) => !open)}
                  aria-expanded={isRoadsExpanded}
                  title="Edit road colors"
                >
                  <span className="data-layer-mini-swatches" aria-hidden="true">
                    {(
                      [
                        "map.roads.major",
                        "map.roads.minor_high",
                        "map.roads.minor_mid",
                      ] as ThemeColorKey[]
                    ).map((key) => (
                      <span
                        key={key}
                        className="data-layer-mini-swatch"
                        style={{
                          backgroundColor: resolveThemeColorKeyValue(
                            selectedTheme,
                            customColors,
                            key,
                          ).currentColor,
                        }}
                      />
                    ))}
                  </span>
                </button>
              ) : null}
              <label className="theme-switch" aria-label="Toggle Roads">
                <input
                  type="checkbox"
                  name="includeRoads"
                  checked={Boolean(form.includeRoads)}
                  onChange={onChange}
                />
                <span className="theme-switch-track" aria-hidden="true" />
              </label>
            </div>
          </div>

          {form.includeRoads && isRoadsExpanded ? (
            <div className="terrain-controls-card data-layer-roads-card">
              {renderRoadSubColorRow("map.roads.major", "Major")}
              {renderRoadSubColorRow("map.roads.minor_high", "Minor High")}
              {renderRoadSubColorRow("map.roads.minor_mid", "Minor Mid")}
              {renderRoadSubColorRow("map.roads.minor_low", "Minor Low", {
                name: "includeRoadMinorLow",
                checked: Boolean(form.includeRoadMinorLow),
              })}
              {renderRoadSubColorRow("map.roads.outline", "Road Outline", {
                name: "includeRoadOutline",
                checked: Boolean(form.includeRoadOutline),
              })}
            </div>
          ) : null}
        </div>

        {renderToggleColorRow({
          label: "Paths & trails",
          toggleName: "includeRoadPath",
          checked: Boolean(form.includeRoadPath),
          colorKey: "map.roads.path",
        })}

        {renderToggleColorRow({
          label: "Rail",
          toggleName: "includeRail",
          checked: Boolean(form.includeRail),
          colorKey: "map.rail",
        })}

        {renderToggleColorRow({
          label: "Aeroway",
          toggleName: "includeAeroway",
          checked: Boolean(form.includeAeroway),
          colorKey: "map.aeroway",
        })}

        {/* Placenames */}
        <label
          className="toggle-field"
          style={form.includeTerrain3d ? { opacity: 0.55 } : undefined}
          title={
            form.includeTerrain3d
              ? "Paused while 3D terrain is active"
              : undefined
          }
        >
          <span>
            Placenames{form.includeTerrain3d ? " (3D terrain)" : ""}
          </span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="includePlaceNames"
              checked={Boolean(form.includePlaceNames) && !form.includeTerrain3d}
              disabled={Boolean(form.includeTerrain3d)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>
        {form.includePlaceNames && !form.includeTerrain3d ? (
          <div className="terrain-controls-card">
            <label className="terrain-slider-field">
              <span className="terrain-slider-header">
                <span>Detail</span>
                <span className="terrain-slider-value">
                  {placeNameDetailLabel}
                </span>
              </span>
              <input
                type="range"
                name="placeNameDetail"
                min={String(MIN_PLACE_NAME_DETAIL)}
                max={String(MAX_PLACE_NAME_DETAIL)}
                step="1"
                value={String(safePlaceNameDetail)}
                onChange={onChange}
              />
              <span className="placenames-slider-scale" aria-hidden="true">
                <span>Countries</span>
                <span>More detail</span>
              </span>
            </label>

            <div className="placenames-checkbox-group">
              <span className="terrain-color-label">Include labels</span>
              <div className="placenames-checkbox-grid">
                <label className="placenames-checkbox-item">
                  <input
                    type="checkbox"
                    name="placeNamesPolitical"
                    checked={Boolean(form.placeNamesPolitical)}
                    onChange={onChange}
                  />
                  <span>Political places</span>
                </label>
                <label className="placenames-checkbox-item">
                  <input
                    type="checkbox"
                    name="placeNamesPeaks"
                    checked={Boolean(form.placeNamesPeaks)}
                    onChange={onChange}
                  />
                  <span>Mountain peaks</span>
                </label>
                <label className="placenames-checkbox-item">
                  <input
                    type="checkbox"
                    name="placeNamesParks"
                    checked={Boolean(form.placeNamesParks)}
                    onChange={onChange}
                  />
                  <span>Parks &amp; forests</span>
                </label>
                <label className="placenames-checkbox-item">
                  <input
                    type="checkbox"
                    name="placeNamesWater"
                    checked={Boolean(form.placeNamesWater)}
                    onChange={onChange}
                  />
                  <span>Lakes &amp; rivers</span>
                </label>
              </div>
            </div>
          </div>
        ) : null}

        {/* Political boundaries */}
        <label className="toggle-field">
          <span>Political boundaries</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="includePoliticalBoundaries"
              checked={Boolean(form.includePoliticalBoundaries)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>
        {form.includePoliticalBoundaries ? (
          <div className="terrain-controls-card">
            <label className="terrain-slider-field">
              <span className="terrain-slider-header">
                <span>Detail</span>
                <span className="terrain-slider-value">
                  {politicalBoundaryDetailLabel}
                </span>
              </span>
              <input
                type="range"
                name="politicalBoundaryDetail"
                min={String(MIN_POLITICAL_BOUNDARY_DETAIL)}
                max={String(MAX_POLITICAL_BOUNDARY_DETAIL)}
                step="1"
                value={String(safePoliticalBoundaryDetail)}
                onChange={onChange}
              />
              <span className="placenames-slider-scale" aria-hidden="true">
                <span>Countries</span>
                <span>States</span>
                <span>Cities</span>
              </span>
            </label>

            <label className="placenames-checkbox-item">
              <input
                type="checkbox"
                name="politicalBoundariesCounty"
                checked={Boolean(form.politicalBoundariesCounty)}
                onChange={onChange}
              />
              <span>Include county boundaries</span>
            </label>
          </div>
        ) : null}
      </section>

      <div className="layers-markers-subsection">
        <MarkersSection />
      </div>
    </div>
  );
}
