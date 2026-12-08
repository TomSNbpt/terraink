import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ResolvedTheme } from "@/features/theme/domain/types";
import {
  CONTOUR_DENSITY_OPTIONS,
  HILLSHADE_METHOD_OPTIONS,
  MAX_TERRAIN_EXAGGERATION,
  MIN_TERRAIN_EXAGGERATION,
  deriveTerrainColors,
  formatCompassDirection,
  normalizeTerrainExaggeration,
  type ContourDensity,
  type HillshadeMethod,
} from "@/features/map/infrastructure/terrainDem";
import {
  GOOGLE_TERRAIN_3D_MODE_OPTIONS,
  MIN_SATELLITE_COLOR_BANDS,
  SATELLITE_COLOR_MODE_OPTIONS,
  SATELLITE_IMAGERY_SOURCE_OPTIONS,
  SMOOTH_SATELLITE_COLOR_BANDS,
  normalizeSatelliteColorBands,
  normalizeSatelliteOpacity,
  normalizeSatelliteSaturation,
  normalizeSatelliteSimplification,
  type GoogleTerrain3dMode,
  type SatelliteColorMode,
  type SatelliteImagerySource,
} from "@/features/map/infrastructure/satelliteImagery";
import {
  MAX_PLACE_NAME_DETAIL,
  MAX_POLITICAL_BOUNDARY_DETAIL,
  MAX_ROAD_PATH_THICKNESS,
  MIN_PLACE_NAME_DETAIL,
  MIN_POLITICAL_BOUNDARY_DETAIL,
  MIN_ROAD_PATH_THICKNESS,
  PLACE_NAME_DETAIL_LABELS,
  POLITICAL_BOUNDARY_DETAIL_LABELS,
  ROAD_PATH_STYLE_OPTIONS,
  normalizePlaceNameDetail,
  normalizePoliticalBoundaryDetail,
  normalizeRoadPathThickness,
  type RoadPathStyle,
} from "@/features/map/infrastructure/maplibreStyle";
import { normalizeHexColor } from "@/shared/utils/color";
import { EyedropperIcon } from "@/shared/ui/Icons";
import { useEyedropper } from "@/features/theme/ui/EyedropperContext";
import MapDimensionFields from "./MapDimensionFields";

interface LayerForm {
  width: string;
  height: string;
  distance: string;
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
  roadPathStyle: RoadPathStyle;
  roadPathThickness: string;
  includeRoadMinorLow: boolean;
  includeRoadOutline: boolean;
  includeTerrain3d: boolean;
  googleTerrain3dMode: GoogleTerrain3dMode;
  includeHillshade: boolean;
  terrainExaggeration: string;
  hillshadeExaggeration: string;
  hillshadeDirection: string;
  hillshadeMethod: HillshadeMethod;
  hillshadeShadowColor: string;
  hillshadeHighlightColor: string;
  includeContours: boolean;
  contourDensity: ContourDensity;
  contourOpacity: string;
  contourColor: string;
  includeSatelliteLand: boolean;
  satelliteImagerySource: SatelliteImagerySource;
  satelliteSeamlessColor: boolean;
  satelliteColorMode: SatelliteColorMode;
  satelliteOpacity: string;
  satelliteSimplification: string;
  satelliteColorBands: string;
  satelliteSaturation: string;
}

interface LayersSectionProps {
  form: LayerForm;
  effectiveTheme: ResolvedTheme;
  onChange: (
    event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => void;
  onSetField: (name: string, value: string) => void;
  minPosterCm: number;
  maxPosterCm: number;
  onNumericFieldBlur: (event: React.FocusEvent<HTMLInputElement>) => void;
}

export default function LayersSection({
  form,
  effectiveTheme,
  onChange,
  onSetField,
  minPosterCm,
  maxPosterCm,
  onNumericFieldBlur,
}: LayersSectionProps) {
  const derivedColors = useMemo(
    () => deriveTerrainColors(effectiveTheme),
    [effectiveTheme],
  );
  const { activeSourceId, startEyedropper, cancelEyedropper } = useEyedropper();

  const handleTerrainEyedropper = useCallback(
    (fieldName: "hillshadeShadowColor" | "hillshadeHighlightColor" | "contourColor", label: string) => {
      const sourceId = `layers:${fieldName}`;
      if (activeSourceId === sourceId) {
        cancelEyedropper(sourceId);
        return;
      }
      startEyedropper({
        sourceId,
        label,
        onPick: (pickedHex) => {
          const normalized = normalizeHexColor(pickedHex);
          if (normalized) {
            onSetField(fieldName, normalized);
          }
        },
      });
    },
    [activeSourceId, cancelEyedropper, onSetField, startEyedropper],
  );

  useEffect(() => {
    return () => {
      cancelEyedropper("layers:hillshadeShadowColor");
      cancelEyedropper("layers:hillshadeHighlightColor");
      cancelEyedropper("layers:contourColor");
    };
  }, [cancelEyedropper]);

  const [satelliteCapabilities, setSatelliteCapabilities] = useState<{
    google: boolean;
    mapbox: boolean;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/satellite/capabilities")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { google?: boolean; mapbox?: boolean } | null) => {
        if (!cancelled && data) {
          setSatelliteCapabilities({
            google: Boolean(data.google),
            mapbox: Boolean(data.mapbox),
          });
        }
      })
      .catch(() => {
        // Non-blocking capability check.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isGooglePhotorealistic3d =
    Boolean(form.includeSatelliteLand) &&
    form.satelliteImagerySource === "google" &&
    Boolean(form.includeTerrain3d) &&
    form.googleTerrain3dMode === "photorealistic";

  const [localTerrainExaggeration, setLocalTerrainExaggeration] = useState(
    form.terrainExaggeration,
  );
  const exaggerationTimerRef = useRef<number | null>(null);
  const pendingExaggerationRef = useRef<string | null>(null);

  const [localSatelliteSimp, setLocalSatelliteSimp] = useState(
    form.satelliteSimplification,
  );
  const satSimpTimerRef = useRef<number | null>(null);
  const pendingSatSimpRef = useRef<string | null>(null);

  const [localSatelliteBands, setLocalSatelliteBands] = useState(
    form.satelliteColorBands,
  );
  const satBandsTimerRef = useRef<number | null>(null);
  const pendingSatBandsRef = useRef<string | null>(null);

  useEffect(() => {
    setLocalTerrainExaggeration(form.terrainExaggeration);
  }, [form.terrainExaggeration]);

  useEffect(() => {
    setLocalSatelliteSimp(form.satelliteSimplification);
  }, [form.satelliteSimplification]);

  useEffect(() => {
    setLocalSatelliteBands(form.satelliteColorBands);
  }, [form.satelliteColorBands]);

  useEffect(() => {
    return () => {
      if (exaggerationTimerRef.current !== null) {
        window.clearTimeout(exaggerationTimerRef.current);
      }
      if (satSimpTimerRef.current !== null) {
        window.clearTimeout(satSimpTimerRef.current);
      }
      if (satBandsTimerRef.current !== null) {
        window.clearTimeout(satBandsTimerRef.current);
      }
    };
  }, []);

  const flushTerrainExaggeration = useCallback(() => {
    if (exaggerationTimerRef.current !== null) {
      window.clearTimeout(exaggerationTimerRef.current);
      exaggerationTimerRef.current = null;
    }
    if (pendingExaggerationRef.current !== null) {
      const nextVal = pendingExaggerationRef.current;
      pendingExaggerationRef.current = null;
      onSetField("terrainExaggeration", nextVal);
    }
  }, [onSetField]);

  const handleTerrainExaggerationChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalTerrainExaggeration(nextVal);
      pendingExaggerationRef.current = nextVal;
      if (exaggerationTimerRef.current !== null) {
        window.clearTimeout(exaggerationTimerRef.current);
      }
      exaggerationTimerRef.current = window.setTimeout(() => {
        exaggerationTimerRef.current = null;
        if (pendingExaggerationRef.current !== null) {
          const valToCommit = pendingExaggerationRef.current;
          pendingExaggerationRef.current = null;
          onSetField("terrainExaggeration", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushSatelliteSimp = useCallback(() => {
    if (satSimpTimerRef.current !== null) {
      window.clearTimeout(satSimpTimerRef.current);
      satSimpTimerRef.current = null;
    }
    if (pendingSatSimpRef.current !== null) {
      const nextVal = pendingSatSimpRef.current;
      pendingSatSimpRef.current = null;
      onSetField("satelliteSimplification", nextVal);
    }
  }, [onSetField]);

  const handleSatelliteSimpChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalSatelliteSimp(nextVal);
      pendingSatSimpRef.current = nextVal;
      if (satSimpTimerRef.current !== null) {
        window.clearTimeout(satSimpTimerRef.current);
      }
      satSimpTimerRef.current = window.setTimeout(() => {
        satSimpTimerRef.current = null;
        if (pendingSatSimpRef.current !== null) {
          const valToCommit = pendingSatSimpRef.current;
          pendingSatSimpRef.current = null;
          onSetField("satelliteSimplification", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushSatelliteBands = useCallback(() => {
    if (satBandsTimerRef.current !== null) {
      window.clearTimeout(satBandsTimerRef.current);
      satBandsTimerRef.current = null;
    }
    if (pendingSatBandsRef.current !== null) {
      const nextVal = pendingSatBandsRef.current;
      pendingSatBandsRef.current = null;
      onSetField("satelliteColorBands", nextVal);
    }
  }, [onSetField]);

  const handleSatelliteBandsChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalSatelliteBands(nextVal);
      pendingSatBandsRef.current = nextVal;
      if (satBandsTimerRef.current !== null) {
        window.clearTimeout(satBandsTimerRef.current);
      }
      satBandsTimerRef.current = window.setTimeout(() => {
        satBandsTimerRef.current = null;
        if (pendingSatBandsRef.current !== null) {
          const valToCommit = pendingSatBandsRef.current;
          pendingSatBandsRef.current = null;
          onSetField("satelliteColorBands", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const safeTerrainExaggeration = normalizeTerrainExaggeration(
    localTerrainExaggeration,
  );
  const formattedTerrainExaggeration = Number.isInteger(safeTerrainExaggeration)
    ? `${safeTerrainExaggeration}x`
    : `${safeTerrainExaggeration.toFixed(1)}x`;

  const safeSatelliteOpacity = normalizeSatelliteOpacity(form.satelliteOpacity);
  const safeSatelliteSimp = normalizeSatelliteSimplification(localSatelliteSimp);
  const safeSatelliteBands = normalizeSatelliteColorBands(localSatelliteBands);
  const safeSatelliteSaturation = normalizeSatelliteSaturation(
    form.satelliteSaturation,
  );
  const formattedSatelliteBands =
    safeSatelliteBands >= SMOOTH_SATELLITE_COLOR_BANDS
      ? "Smooth"
      : `${safeSatelliteBands} bands`;

  const safeRoadPathThickness = normalizeRoadPathThickness(
    form.roadPathThickness,
  );
  const formattedRoadPathThickness = Number.isInteger(safeRoadPathThickness)
    ? `${safeRoadPathThickness}x`
    : `${safeRoadPathThickness}x`;

  const safePlaceNameDetail = normalizePlaceNameDetail(form.placeNameDetail);
  const placeNameDetailLabel =
    PLACE_NAME_DETAIL_LABELS[safePlaceNameDetail] ?? "Cities";

  const safePoliticalBoundaryDetail = normalizePoliticalBoundaryDetail(
    form.politicalBoundaryDetail,
  );
  const politicalBoundaryDetailLabel =
    POLITICAL_BOUNDARY_DETAIL_LABELS[safePoliticalBoundaryDetail] ??
    "Countries & states";

  const exaggerationVal = Number(form.hillshadeExaggeration);
  const safeExaggeration = Number.isFinite(exaggerationVal)
    ? exaggerationVal
    : 0.55;
  const directionVal = Number(form.hillshadeDirection);
  const safeDirection = Number.isFinite(directionVal) ? directionVal : 315;
  const contourOpacityVal = Number(form.contourOpacity);
  const safeContourOpacity = Number.isFinite(contourOpacityVal)
    ? contourOpacityVal
    : 0.45;

  const activeShadowColor =
    normalizeHexColor(form.hillshadeShadowColor) || derivedColors.shadow;
  const activeHighlightColor =
    normalizeHexColor(form.hillshadeHighlightColor) || derivedColors.highlight;
  const activeContourColor =
    normalizeHexColor(form.contourColor) || derivedColors.contour;

  const hasCustomShadow = Boolean(normalizeHexColor(form.hillshadeShadowColor));
  const hasCustomHighlight = Boolean(
    normalizeHexColor(form.hillshadeHighlightColor),
  );
  const hasCustomContourColor = Boolean(normalizeHexColor(form.contourColor));

  const exaggerationSlider = (
    <label className="terrain-slider-field">
      <span className="terrain-slider-header">
        <span>Exaggeration</span>
        <span className="terrain-slider-value">
          {formattedTerrainExaggeration}
        </span>
      </span>
      <input
        type="range"
        name="terrainExaggeration"
        min={String(MIN_TERRAIN_EXAGGERATION)}
        max={String(MAX_TERRAIN_EXAGGERATION)}
        step="0.5"
        value={String(safeTerrainExaggeration)}
        onChange={handleTerrainExaggerationChange}
        onPointerUp={flushTerrainExaggeration}
        onKeyUp={flushTerrainExaggeration}
        onBlur={flushTerrainExaggeration}
      />
    </label>
  );

  return (
    <section className="panel-block">
      <p className="section-summary-label">LAYERS</p>
      <label
        className="toggle-field"
        style={form.includeSatelliteLand ? { opacity: 0.55 } : undefined}
        title={
          form.includeSatelliteLand
            ? "Ignored while satellite land coloring is active"
            : undefined
        }
      >
        <span>
          Show landcover{form.includeSatelliteLand ? " (satellite)" : ""}
        </span>
        <span className="theme-switch">
          <input
            type="checkbox"
            name="includeLandcover"
            checked={Boolean(form.includeLandcover)}
            disabled={Boolean(form.includeSatelliteLand)}
            onChange={onChange}
          />
          <span className="theme-switch-track" aria-hidden="true" />
        </span>
      </label>
      <label className="toggle-field">
        <span>Show buildings</span>
        <span className="theme-switch">
          <input
            type="checkbox"
            name="includeBuildings"
            checked={Boolean(form.includeBuildings)}
            onChange={onChange}
          />
          <span className="theme-switch-track" aria-hidden="true" />
        </span>
      </label>
      <label className="toggle-field">
        <span>Show water</span>
        <span className="theme-switch">
          <input
            type="checkbox"
            name="includeWater"
            checked={Boolean(form.includeWater)}
            onChange={onChange}
          />
          <span className="theme-switch-track" aria-hidden="true" />
        </span>
      </label>
      <label className="toggle-field">
        <span>Show waterways</span>
        <span className="theme-switch">
          <input
            type="checkbox"
            name="includeWaterways"
            checked={Boolean(form.includeWaterways)}
            onChange={onChange}
          />
          <span className="theme-switch-track" aria-hidden="true" />
        </span>
      </label>
      <label
        className="toggle-field"
        style={form.includeSatelliteLand ? { opacity: 0.55 } : undefined}
        title={
          form.includeSatelliteLand
            ? "Ignored while satellite land coloring is active"
            : undefined
        }
      >
        <span>Show parks{form.includeSatelliteLand ? " (satellite)" : ""}</span>
        <span className="theme-switch">
          <input
            type="checkbox"
            name="includeParks"
            checked={Boolean(form.includeParks)}
            disabled={Boolean(form.includeSatelliteLand)}
            onChange={onChange}
          />
          <span className="theme-switch-track" aria-hidden="true" />
        </span>
      </label>
      <label className="toggle-field">
        <span>Show roads</span>
        <span className="theme-switch">
          <input
            type="checkbox"
            name="includeRoads"
            checked={Boolean(form.includeRoads)}
            onChange={onChange}
          />
          <span className="theme-switch-track" aria-hidden="true" />
        </span>
      </label>
      <label className="toggle-field">
        <span>Show paths &amp; trails</span>
        <span className="theme-switch">
          <input
            type="checkbox"
            name="includeRoadPath"
            checked={Boolean(form.includeRoadPath)}
            onChange={onChange}
          />
          <span className="theme-switch-track" aria-hidden="true" />
        </span>
      </label>
      {form.includeRoadPath ? (
        <div className="terrain-controls-card">
          <label className="terrain-select-field">
            <span>Line style</span>
            <select
              className="terrain-select"
              name="roadPathStyle"
              value={form.roadPathStyle}
              onChange={onChange}
            >
              {ROAD_PATH_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="terrain-slider-field">
            <span className="terrain-slider-header">
              <span>Thickness</span>
              <span className="terrain-slider-value">
                {formattedRoadPathThickness}
              </span>
            </span>
            <input
              type="range"
              name="roadPathThickness"
              min={String(MIN_ROAD_PATH_THICKNESS)}
              max={String(MAX_ROAD_PATH_THICKNESS)}
              step="0.25"
              value={String(safeRoadPathThickness)}
              onChange={onChange}
            />
          </label>
        </div>
      ) : null}
      <label className="toggle-field">
        <span>Show rail</span>
        <span className="theme-switch">
          <input
            type="checkbox"
            name="includeRail"
            checked={Boolean(form.includeRail)}
            onChange={onChange}
          />
          <span className="theme-switch-track" aria-hidden="true" />
        </span>
      </label>
      <label className="toggle-field">
        <span>Show aeroway</span>
        <span className="theme-switch">
          <input
            type="checkbox"
            name="includeAeroway"
            checked={Boolean(form.includeAeroway)}
            onChange={onChange}
          />
          <span className="theme-switch-track" aria-hidden="true" />
        </span>
      </label>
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
          Show placenames{form.includeTerrain3d ? " (3D terrain)" : ""}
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

      <label className="toggle-field">
        <span>Show political boundaries</span>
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

      <div className="terrain-layers-group">
        <h3 className="map-details-subtitle">Terrain</h3>

        <label className="toggle-field">
          <span>Satellite land coloring</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="includeSatelliteLand"
              checked={Boolean(form.includeSatelliteLand)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        {form.includeSatelliteLand ? (
          <div className="terrain-controls-card">
            <label className="terrain-select-field">
              <span>Imagery source</span>
              <select
                className="terrain-select"
                name="satelliteImagerySource"
                value={form.satelliteImagerySource}
                onChange={onChange}
              >
                {SATELLITE_IMAGERY_SOURCE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            {form.satelliteImagerySource === "mapbox" &&
            satelliteCapabilities &&
            !satelliteCapabilities.mapbox ? (
              <p className="terrain-inline-note">
                Add <code>MAPBOX_ACCESS_TOKEN</code> in Settings &gt; Secrets to
                enable Mapbox Satellite tiles.
              </p>
            ) : null}

            {form.satelliteImagerySource === "highres" ? (
              <label className="toggle-field">
                <span>Seamless color match</span>
                <span className="theme-switch">
                  <input
                    type="checkbox"
                    name="satelliteSeamlessColor"
                    checked={Boolean(form.satelliteSeamlessColor)}
                    onChange={onChange}
                  />
                  <span className="theme-switch-track" aria-hidden="true" />
                </span>
              </label>
            ) : null}

            <label className="terrain-select-field">
              <span>Color mapping</span>
              <select
                className="terrain-select"
                name="satelliteColorMode"
                value={form.satelliteColorMode}
                onChange={onChange}
              >
                {SATELLITE_COLOR_MODE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="terrain-slider-field">
              <span className="terrain-slider-header">
                <span>Opacity</span>
                <span className="terrain-slider-value">
                  {Math.round(safeSatelliteOpacity * 100)}%
                </span>
              </span>
              <input
                type="range"
                name="satelliteOpacity"
                min="0.1"
                max="1"
                step="0.05"
                value={String(safeSatelliteOpacity)}
                onChange={onChange}
              />
            </label>

            <label className="terrain-slider-field">
              <span className="terrain-slider-header">
                <span>Simplification</span>
                <span className="terrain-slider-value">
                  {safeSatelliteSimp}%
                </span>
              </span>
              <input
                type="range"
                name="satelliteSimplification"
                min="0"
                max="100"
                step="5"
                value={String(safeSatelliteSimp)}
                onChange={handleSatelliteSimpChange}
                onPointerUp={flushSatelliteSimp}
                onKeyUp={flushSatelliteSimp}
                onBlur={flushSatelliteSimp}
              />
            </label>

            <label className="terrain-slider-field">
              <span className="terrain-slider-header">
                <span>Color bands</span>
                <span className="terrain-slider-value">
                  {formattedSatelliteBands}
                </span>
              </span>
              <input
                type="range"
                name="satelliteColorBands"
                min={String(MIN_SATELLITE_COLOR_BANDS)}
                max={String(SMOOTH_SATELLITE_COLOR_BANDS)}
                step="1"
                value={String(safeSatelliteBands)}
                onChange={handleSatelliteBandsChange}
                onPointerUp={flushSatelliteBands}
                onKeyUp={flushSatelliteBands}
                onBlur={flushSatelliteBands}
              />
            </label>

            <label className="terrain-slider-field">
              <span className="terrain-slider-header">
                <span>Saturation</span>
                <span className="terrain-slider-value">
                  {Math.round(safeSatelliteSaturation * 100)}%
                </span>
              </span>
              <input
                type="range"
                name="satelliteSaturation"
                min="0"
                max="1.5"
                step="0.05"
                value={String(safeSatelliteSaturation)}
                onChange={onChange}
              />
            </label>
          </div>
        ) : null}

        <label className="toggle-field">
          <span>Show 3D terrain</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="includeTerrain3d"
              checked={Boolean(form.includeTerrain3d)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        {form.includeTerrain3d &&
        form.includeSatelliteLand &&
        form.satelliteImagerySource === "google" ? (
          <div className="terrain-controls-card">
            <label className="terrain-select-field">
              <span>Google 3D view</span>
              <select
                className="terrain-select"
                name="googleTerrain3dMode"
                value={form.googleTerrain3dMode}
                onChange={onChange}
              >
                {GOOGLE_TERRAIN_3D_MODE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="terrain-inline-note">
              {isGooglePhotorealistic3d
                ? "Live Google 3D buildings & terrain. Switch to Draped 3D for vector layers and exact WYSIWYG poster export."
                : "Google Satellite draped on Terraink 3D relief with full vector styling and high-res poster export."}
            </p>
            {!isGooglePhotorealistic3d && !form.includeHillshade
              ? exaggerationSlider
              : null}
          </div>
        ) : form.includeTerrain3d && !form.includeHillshade ? (
          <div className="terrain-controls-card">{exaggerationSlider}</div>
        ) : null}

        <label className="toggle-field">
          <span>Show hillshading</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="includeHillshade"
              checked={Boolean(form.includeHillshade)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        {form.includeHillshade ? (
          <div className="terrain-controls-card">
            {exaggerationSlider}

            <label className="terrain-slider-field">
              <span className="terrain-slider-header">
                <span>Intensity</span>
                <span className="terrain-slider-value">
                  {Math.round(safeExaggeration * 100)}%
                </span>
              </span>
              <input
                type="range"
                name="hillshadeExaggeration"
                min="0.1"
                max="1"
                step="0.05"
                value={String(safeExaggeration)}
                onChange={onChange}
              />
            </label>

            <label className="terrain-slider-field">
              <span className="terrain-slider-header">
                <span>Sun angle</span>
                <span className="terrain-slider-value">
                  {formatCompassDirection(safeDirection)}
                </span>
              </span>
              <input
                type="range"
                name="hillshadeDirection"
                min="0"
                max="360"
                step="5"
                value={String(safeDirection)}
                onChange={onChange}
              />
            </label>

            <label className="terrain-select-field">
              <span>Shading style</span>
              <select
                className="terrain-select"
                name="hillshadeMethod"
                value={form.hillshadeMethod}
                onChange={onChange}
              >
                {HILLSHADE_METHOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="terrain-color-grid">
              <div className="terrain-color-control">
                <span className="terrain-color-label">Shadow</span>
                <div className="terrain-color-input-row">
                  <label className="terrain-color-swatch-wrap" title="Pick shadow color">
                    <input
                      type="color"
                      name="hillshadeShadowColor"
                      value={activeShadowColor}
                      onChange={onChange}
                    />
                    <span
                      className="terrain-color-swatch"
                      style={{ backgroundColor: activeShadowColor }}
                      aria-hidden="true"
                    />
                    <span className="terrain-color-code">
                      {hasCustomShadow ? activeShadowColor.toUpperCase() : "Auto"}
                    </span>
                  </label>
                  <button
                    type="button"
                    className={`terrain-color-eyedropper-btn${activeSourceId === "layers:hillshadeShadowColor" ? " is-active" : ""}`}
                    onClick={() =>
                      handleTerrainEyedropper(
                        "hillshadeShadowColor",
                        "Shadow",
                      )
                    }
                    title="Pick shadow color from map"
                    aria-label="Pick shadow color from map"
                    aria-pressed={activeSourceId === "layers:hillshadeShadowColor"}
                  >
                    <EyedropperIcon aria-hidden="true" />
                  </button>
                  {hasCustomShadow ? (
                    <button
                      type="button"
                      className="terrain-color-reset-btn"
                      onClick={() => onSetField("hillshadeShadowColor", "")}
                      title="Reset to theme color"
                    >
                      Auto
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="terrain-color-control">
                <span className="terrain-color-label">Highlight</span>
                <div className="terrain-color-input-row">
                  <label className="terrain-color-swatch-wrap" title="Pick highlight color">
                    <input
                      type="color"
                      name="hillshadeHighlightColor"
                      value={activeHighlightColor}
                      onChange={onChange}
                    />
                    <span
                      className="terrain-color-swatch"
                      style={{ backgroundColor: activeHighlightColor }}
                      aria-hidden="true"
                    />
                    <span className="terrain-color-code">
                      {hasCustomHighlight
                        ? activeHighlightColor.toUpperCase()
                        : "Auto"}
                    </span>
                  </label>
                  <button
                    type="button"
                    className={`terrain-color-eyedropper-btn${activeSourceId === "layers:hillshadeHighlightColor" ? " is-active" : ""}`}
                    onClick={() =>
                      handleTerrainEyedropper(
                        "hillshadeHighlightColor",
                        "Highlight",
                      )
                    }
                    title="Pick highlight color from map"
                    aria-label="Pick highlight color from map"
                    aria-pressed={activeSourceId === "layers:hillshadeHighlightColor"}
                  >
                    <EyedropperIcon aria-hidden="true" />
                  </button>
                  {hasCustomHighlight ? (
                    <button
                      type="button"
                      className="terrain-color-reset-btn"
                      onClick={() => onSetField("hillshadeHighlightColor", "")}
                      title="Reset to theme color"
                    >
                      Auto
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        <label className="toggle-field">
          <span>Show contour lines</span>
          <span className="theme-switch">
            <input
              type="checkbox"
              name="includeContours"
              checked={Boolean(form.includeContours)}
              onChange={onChange}
            />
            <span className="theme-switch-track" aria-hidden="true" />
          </span>
        </label>

        {form.includeContours ? (
          <div className="terrain-controls-card">
            {!form.includeHillshade && !form.includeTerrain3d
              ? exaggerationSlider
              : null}

            <label className="terrain-select-field">
              <span>Spacing</span>
              <select
                className="terrain-select"
                name="contourDensity"
                value={form.contourDensity}
                onChange={onChange}
              >
                {CONTOUR_DENSITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="terrain-slider-field">
              <span className="terrain-slider-header">
                <span>Opacity</span>
                <span className="terrain-slider-value">
                  {Math.round(safeContourOpacity * 100)}%
                </span>
              </span>
              <input
                type="range"
                name="contourOpacity"
                min="0.1"
                max="1"
                step="0.05"
                value={String(safeContourOpacity)}
                onChange={onChange}
              />
            </label>

            <div className="terrain-color-control">
              <span className="terrain-color-label">Line color</span>
              <div className="terrain-color-input-row">
                <label className="terrain-color-swatch-wrap" title="Pick contour line color">
                  <input
                    type="color"
                    name="contourColor"
                    value={activeContourColor}
                    onChange={onChange}
                  />
                  <span
                    className="terrain-color-swatch"
                    style={{ backgroundColor: activeContourColor }}
                    aria-hidden="true"
                  />
                  <span className="terrain-color-code">
                    {hasCustomContourColor
                      ? activeContourColor.toUpperCase()
                      : "Auto"}
                  </span>
                </label>
                <button
                  type="button"
                  className={`terrain-color-eyedropper-btn${activeSourceId === "layers:contourColor" ? " is-active" : ""}`}
                  onClick={() =>
                    handleTerrainEyedropper("contourColor", "Contour line")
                  }
                  title="Pick contour line color from map"
                  aria-label="Pick contour line color from map"
                  aria-pressed={activeSourceId === "layers:contourColor"}
                >
                  <EyedropperIcon aria-hidden="true" />
                </button>
                {hasCustomContourColor ? (
                  <button
                    type="button"
                    className="terrain-color-reset-btn"
                    onClick={() => onSetField("contourColor", "")}
                    title="Reset to theme color"
                  >
                    Auto
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>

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
    </section>
  );
}
