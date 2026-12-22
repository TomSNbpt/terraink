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
  MAX_PAPERCUT_BATHY_MIN_DEPTH_FEET,
  MAX_PAPERCUT_BATHY_MIN_DEPTH_METERS,
  MAX_PAPERCUT_STEPS,
  MIN_PAPERCUT_STEPS,
  PAPERCUT_BATHY_PALETTE_OPTIONS,
  PAPERCUT_PALETTE_OPTIONS,
  deriveThemePapercutBathyRamp,
  deriveThemePapercutRamp,
  normalizePapercutBathyMinDepth,
  normalizePapercutPaperGrain,
  normalizePapercutShadowDepth,
  normalizePapercutSmoothing,
  normalizePapercutSteps,
  resolvePapercutBathyRampColors,
  resolvePapercutRampColors,
  type PapercutBathyPalette,
  type PapercutPalette,
} from "@/features/map/infrastructure/papercutTerrain";
import {
  TERRAIN_STYLE_OPTIONS,
  WATERCOLOR_BRUSH_STYLE_OPTIONS,
  inferTerrainStyleFromFlags,
  normalizeWatercolorBrushStyle,
  normalizeWatercolorEdgeBleed,
  normalizeWatercolorPaperGrain,
  normalizeWatercolorPigmentPooling,
  type TerrainStyle,
  type WatercolorBrushStyle,
} from "@/features/map/infrastructure/watercolorTerrain";
import { normalizeHexColor } from "@/shared/utils/color";
import { EyedropperIcon } from "@/shared/ui/Icons";
import { useEyedropper } from "@/features/theme/ui/EyedropperContext";

export interface TerrainFormFields {
  terrainStyle: TerrainStyle;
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
  includePapercut: boolean;
  papercutPalette: PapercutPalette;
  papercutSteps: string;
  papercutSmoothing: string;
  papercutShadowDepth: string;
  papercutPaperGrain: string;
  papercutLowColor: string;
  papercutHighColor: string;
  includePapercutBathy: boolean;
  papercutBathyAutoFit: boolean;
  papercutBathyPalette: PapercutBathyPalette;
  papercutBathySteps: string;
  papercutBathySmoothing: string;
  papercutBathyShadowDepth: string;
  papercutBathyPaperGrain: string;
  papercutBathyMinDepth: string;
  papercutBathyShallowColor: string;
  papercutBathyDeepColor: string;
  includeWatercolor: boolean;
  includeWatercolorBathy: boolean;
  watercolorBrushStyle: WatercolorBrushStyle;
  watercolorEdgeBleed: string;
  watercolorPigmentPooling: string;
  watercolorPaperGrain: string;
}

interface TerrainSectionProps {
  form: TerrainFormFields;
  effectiveTheme: ResolvedTheme;
  unit?: "ft" | "m";
  onChange: (
    event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => void;
  onSetField: (name: string, value: string) => void;
}

const METERS_PER_FOOT = 0.3048;

export default function TerrainSection({
  form,
  effectiveTheme,
  unit = "ft",
  onChange,
  onSetField,
}: TerrainSectionProps) {
  const derivedColors = useMemo(
    () => deriveTerrainColors(effectiveTheme),
    [effectiveTheme],
  );
  const { activeSourceId, startEyedropper, cancelEyedropper } = useEyedropper();

  const handleTerrainEyedropper = useCallback(
    (
      fieldName:
        | "hillshadeShadowColor"
        | "hillshadeHighlightColor"
        | "contourColor"
        | "papercutLowColor"
        | "papercutHighColor"
        | "papercutBathyShallowColor"
        | "papercutBathyDeepColor",
      label: string,
    ) => {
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
      cancelEyedropper("layers:papercutLowColor");
      cancelEyedropper("layers:papercutHighColor");
      cancelEyedropper("layers:papercutBathyShallowColor");
      cancelEyedropper("layers:papercutBathyDeepColor");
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

  const [localPapercutSteps, setLocalPapercutSteps] = useState(
    form.papercutSteps,
  );
  const papercutStepsTimerRef = useRef<number | null>(null);
  const pendingPapercutStepsRef = useRef<string | null>(null);

  const [localPapercutSmoothing, setLocalPapercutSmoothing] = useState(
    form.papercutSmoothing,
  );
  const papercutSmoothTimerRef = useRef<number | null>(null);
  const pendingPapercutSmoothRef = useRef<string | null>(null);

  const [localPapercutShadow, setLocalPapercutShadow] = useState(
    form.papercutShadowDepth,
  );
  const papercutShadowTimerRef = useRef<number | null>(null);
  const pendingPapercutShadowRef = useRef<string | null>(null);

  const [localPapercutGrain, setLocalPapercutGrain] = useState(
    form.papercutPaperGrain,
  );
  const papercutGrainTimerRef = useRef<number | null>(null);
  const pendingPapercutGrainRef = useRef<string | null>(null);

  const [localBathySteps, setLocalBathySteps] = useState(
    form.papercutBathySteps,
  );
  const bathyStepsTimerRef = useRef<number | null>(null);
  const pendingBathyStepsRef = useRef<string | null>(null);

  const [localBathySmooth, setLocalBathySmooth] = useState(
    form.papercutBathySmoothing,
  );
  const bathySmoothTimerRef = useRef<number | null>(null);
  const pendingBathySmoothRef = useRef<string | null>(null);

  const [localBathyShadow, setLocalBathyShadow] = useState(
    form.papercutBathyShadowDepth,
  );
  const bathyShadowTimerRef = useRef<number | null>(null);
  const pendingBathyShadowRef = useRef<string | null>(null);

  const [localBathyGrain, setLocalBathyGrain] = useState(
    form.papercutBathyPaperGrain,
  );
  const bathyGrainTimerRef = useRef<number | null>(null);
  const pendingBathyGrainRef = useRef<string | null>(null);

  const [localBathyMinDepth, setLocalBathyMinDepth] = useState(
    form.papercutBathyMinDepth,
  );
  const bathyMinDepthTimerRef = useRef<number | null>(null);
  const pendingBathyMinDepthRef = useRef<string | null>(null);

  const [localWatercolorBleed, setLocalWatercolorBleed] = useState(
    form.watercolorEdgeBleed,
  );
  const watercolorBleedTimerRef = useRef<number | null>(null);
  const pendingWatercolorBleedRef = useRef<string | null>(null);

  const [localWatercolorPooling, setLocalWatercolorPooling] = useState(
    form.watercolorPigmentPooling,
  );
  const watercolorPoolingTimerRef = useRef<number | null>(null);
  const pendingWatercolorPoolingRef = useRef<string | null>(null);

  const [localWatercolorGrain, setLocalWatercolorGrain] = useState(
    form.watercolorPaperGrain,
  );
  const watercolorGrainTimerRef = useRef<number | null>(null);
  const pendingWatercolorGrainRef = useRef<string | null>(null);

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
    setLocalPapercutSteps(form.papercutSteps);
  }, [form.papercutSteps]);

  useEffect(() => {
    setLocalPapercutSmoothing(form.papercutSmoothing);
  }, [form.papercutSmoothing]);

  useEffect(() => {
    setLocalPapercutShadow(form.papercutShadowDepth);
  }, [form.papercutShadowDepth]);

  useEffect(() => {
    setLocalPapercutGrain(form.papercutPaperGrain);
  }, [form.papercutPaperGrain]);

  useEffect(() => {
    setLocalBathySteps(form.papercutBathySteps);
  }, [form.papercutBathySteps]);

  useEffect(() => {
    setLocalBathySmooth(form.papercutBathySmoothing);
  }, [form.papercutBathySmoothing]);

  useEffect(() => {
    setLocalBathyShadow(form.papercutBathyShadowDepth);
  }, [form.papercutBathyShadowDepth]);

  useEffect(() => {
    setLocalBathyGrain(form.papercutBathyPaperGrain);
  }, [form.papercutBathyPaperGrain]);

  useEffect(() => {
    setLocalBathyMinDepth(form.papercutBathyMinDepth);
  }, [form.papercutBathyMinDepth]);

  useEffect(() => {
    setLocalWatercolorBleed(form.watercolorEdgeBleed);
  }, [form.watercolorEdgeBleed]);

  useEffect(() => {
    setLocalWatercolorPooling(form.watercolorPigmentPooling);
  }, [form.watercolorPigmentPooling]);

  useEffect(() => {
    setLocalWatercolorGrain(form.watercolorPaperGrain);
  }, [form.watercolorPaperGrain]);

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
      if (papercutStepsTimerRef.current !== null) {
        window.clearTimeout(papercutStepsTimerRef.current);
      }
      if (papercutSmoothTimerRef.current !== null) {
        window.clearTimeout(papercutSmoothTimerRef.current);
      }
      if (papercutShadowTimerRef.current !== null) {
        window.clearTimeout(papercutShadowTimerRef.current);
      }
      if (papercutGrainTimerRef.current !== null) {
        window.clearTimeout(papercutGrainTimerRef.current);
      }
      if (bathyStepsTimerRef.current !== null) {
        window.clearTimeout(bathyStepsTimerRef.current);
      }
      if (bathySmoothTimerRef.current !== null) {
        window.clearTimeout(bathySmoothTimerRef.current);
      }
      if (bathyShadowTimerRef.current !== null) {
        window.clearTimeout(bathyShadowTimerRef.current);
      }
      if (bathyGrainTimerRef.current !== null) {
        window.clearTimeout(bathyGrainTimerRef.current);
      }
      if (bathyMinDepthTimerRef.current !== null) {
        window.clearTimeout(bathyMinDepthTimerRef.current);
      }
      if (watercolorBleedTimerRef.current !== null) {
        window.clearTimeout(watercolorBleedTimerRef.current);
      }
      if (watercolorPoolingTimerRef.current !== null) {
        window.clearTimeout(watercolorPoolingTimerRef.current);
      }
      if (watercolorGrainTimerRef.current !== null) {
        window.clearTimeout(watercolorGrainTimerRef.current);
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

  const flushPapercutSteps = useCallback(() => {
    if (papercutStepsTimerRef.current !== null) {
      window.clearTimeout(papercutStepsTimerRef.current);
      papercutStepsTimerRef.current = null;
    }
    if (pendingPapercutStepsRef.current !== null) {
      const nextVal = pendingPapercutStepsRef.current;
      pendingPapercutStepsRef.current = null;
      onSetField("papercutSteps", nextVal);
    }
  }, [onSetField]);

  const handlePapercutStepsChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalPapercutSteps(nextVal);
      pendingPapercutStepsRef.current = nextVal;
      if (papercutStepsTimerRef.current !== null) {
        window.clearTimeout(papercutStepsTimerRef.current);
      }
      papercutStepsTimerRef.current = window.setTimeout(() => {
        papercutStepsTimerRef.current = null;
        if (pendingPapercutStepsRef.current !== null) {
          const valToCommit = pendingPapercutStepsRef.current;
          pendingPapercutStepsRef.current = null;
          onSetField("papercutSteps", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushPapercutSmooth = useCallback(() => {
    if (papercutSmoothTimerRef.current !== null) {
      window.clearTimeout(papercutSmoothTimerRef.current);
      papercutSmoothTimerRef.current = null;
    }
    if (pendingPapercutSmoothRef.current !== null) {
      const nextVal = pendingPapercutSmoothRef.current;
      pendingPapercutSmoothRef.current = null;
      onSetField("papercutSmoothing", nextVal);
    }
  }, [onSetField]);

  const handlePapercutSmoothChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalPapercutSmoothing(nextVal);
      pendingPapercutSmoothRef.current = nextVal;
      if (papercutSmoothTimerRef.current !== null) {
        window.clearTimeout(papercutSmoothTimerRef.current);
      }
      papercutSmoothTimerRef.current = window.setTimeout(() => {
        papercutSmoothTimerRef.current = null;
        if (pendingPapercutSmoothRef.current !== null) {
          const valToCommit = pendingPapercutSmoothRef.current;
          pendingPapercutSmoothRef.current = null;
          onSetField("papercutSmoothing", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushPapercutShadow = useCallback(() => {
    if (papercutShadowTimerRef.current !== null) {
      window.clearTimeout(papercutShadowTimerRef.current);
      papercutShadowTimerRef.current = null;
    }
    if (pendingPapercutShadowRef.current !== null) {
      const nextVal = pendingPapercutShadowRef.current;
      pendingPapercutShadowRef.current = null;
      onSetField("papercutShadowDepth", nextVal);
    }
  }, [onSetField]);

  const handlePapercutShadowChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalPapercutShadow(nextVal);
      pendingPapercutShadowRef.current = nextVal;
      if (papercutShadowTimerRef.current !== null) {
        window.clearTimeout(papercutShadowTimerRef.current);
      }
      papercutShadowTimerRef.current = window.setTimeout(() => {
        papercutShadowTimerRef.current = null;
        if (pendingPapercutShadowRef.current !== null) {
          const valToCommit = pendingPapercutShadowRef.current;
          pendingPapercutShadowRef.current = null;
          onSetField("papercutShadowDepth", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushPapercutGrain = useCallback(() => {
    if (papercutGrainTimerRef.current !== null) {
      window.clearTimeout(papercutGrainTimerRef.current);
      papercutGrainTimerRef.current = null;
    }
    if (pendingPapercutGrainRef.current !== null) {
      const nextVal = pendingPapercutGrainRef.current;
      pendingPapercutGrainRef.current = null;
      onSetField("papercutPaperGrain", nextVal);
    }
  }, [onSetField]);

  const handlePapercutGrainChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalPapercutGrain(nextVal);
      pendingPapercutGrainRef.current = nextVal;
      if (papercutGrainTimerRef.current !== null) {
        window.clearTimeout(papercutGrainTimerRef.current);
      }
      papercutGrainTimerRef.current = window.setTimeout(() => {
        papercutGrainTimerRef.current = null;
        if (pendingPapercutGrainRef.current !== null) {
          const valToCommit = pendingPapercutGrainRef.current;
          pendingPapercutGrainRef.current = null;
          onSetField("papercutPaperGrain", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushBathySteps = useCallback(() => {
    if (bathyStepsTimerRef.current !== null) {
      window.clearTimeout(bathyStepsTimerRef.current);
      bathyStepsTimerRef.current = null;
    }
    if (pendingBathyStepsRef.current !== null) {
      const nextVal = pendingBathyStepsRef.current;
      pendingBathyStepsRef.current = null;
      onSetField("papercutBathySteps", nextVal);
    }
  }, [onSetField]);

  const handleBathyStepsChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalBathySteps(nextVal);
      pendingBathyStepsRef.current = nextVal;
      if (bathyStepsTimerRef.current !== null) {
        window.clearTimeout(bathyStepsTimerRef.current);
      }
      bathyStepsTimerRef.current = window.setTimeout(() => {
        bathyStepsTimerRef.current = null;
        if (pendingBathyStepsRef.current !== null) {
          const valToCommit = pendingBathyStepsRef.current;
          pendingBathyStepsRef.current = null;
          onSetField("papercutBathySteps", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushBathySmooth = useCallback(() => {
    if (bathySmoothTimerRef.current !== null) {
      window.clearTimeout(bathySmoothTimerRef.current);
      bathySmoothTimerRef.current = null;
    }
    if (pendingBathySmoothRef.current !== null) {
      const nextVal = pendingBathySmoothRef.current;
      pendingBathySmoothRef.current = null;
      onSetField("papercutBathySmoothing", nextVal);
    }
  }, [onSetField]);

  const handleBathySmoothChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalBathySmooth(nextVal);
      pendingBathySmoothRef.current = nextVal;
      if (bathySmoothTimerRef.current !== null) {
        window.clearTimeout(bathySmoothTimerRef.current);
      }
      bathySmoothTimerRef.current = window.setTimeout(() => {
        bathySmoothTimerRef.current = null;
        if (pendingBathySmoothRef.current !== null) {
          const valToCommit = pendingBathySmoothRef.current;
          pendingBathySmoothRef.current = null;
          onSetField("papercutBathySmoothing", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushBathyShadow = useCallback(() => {
    if (bathyShadowTimerRef.current !== null) {
      window.clearTimeout(bathyShadowTimerRef.current);
      bathyShadowTimerRef.current = null;
    }
    if (pendingBathyShadowRef.current !== null) {
      const nextVal = pendingBathyShadowRef.current;
      pendingBathyShadowRef.current = null;
      onSetField("papercutBathyShadowDepth", nextVal);
    }
  }, [onSetField]);

  const handleBathyShadowChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalBathyShadow(nextVal);
      pendingBathyShadowRef.current = nextVal;
      if (bathyShadowTimerRef.current !== null) {
        window.clearTimeout(bathyShadowTimerRef.current);
      }
      bathyShadowTimerRef.current = window.setTimeout(() => {
        bathyShadowTimerRef.current = null;
        if (pendingBathyShadowRef.current !== null) {
          const valToCommit = pendingBathyShadowRef.current;
          pendingBathyShadowRef.current = null;
          onSetField("papercutBathyShadowDepth", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushBathyGrain = useCallback(() => {
    if (bathyGrainTimerRef.current !== null) {
      window.clearTimeout(bathyGrainTimerRef.current);
      bathyGrainTimerRef.current = null;
    }
    if (pendingBathyGrainRef.current !== null) {
      const nextVal = pendingBathyGrainRef.current;
      pendingBathyGrainRef.current = null;
      onSetField("papercutBathyPaperGrain", nextVal);
    }
  }, [onSetField]);

  const handleBathyGrainChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalBathyGrain(nextVal);
      pendingBathyGrainRef.current = nextVal;
      if (bathyGrainTimerRef.current !== null) {
        window.clearTimeout(bathyGrainTimerRef.current);
      }
      bathyGrainTimerRef.current = window.setTimeout(() => {
        bathyGrainTimerRef.current = null;
        if (pendingBathyGrainRef.current !== null) {
          const valToCommit = pendingBathyGrainRef.current;
          pendingBathyGrainRef.current = null;
          onSetField("papercutBathyPaperGrain", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushBathyMinDepth = useCallback(() => {
    if (bathyMinDepthTimerRef.current !== null) {
      window.clearTimeout(bathyMinDepthTimerRef.current);
      bathyMinDepthTimerRef.current = null;
    }
    if (pendingBathyMinDepthRef.current !== null) {
      const nextVal = pendingBathyMinDepthRef.current;
      pendingBathyMinDepthRef.current = null;
      onSetField("papercutBathyMinDepth", nextVal);
    }
  }, [onSetField]);

  const handleBathyMinDepthChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const sliderVal = Number(event.target.value);
      const meters =
        unit === "ft"
          ? Number((sliderVal * METERS_PER_FOOT).toFixed(2))
          : Math.round(sliderVal);
      const nextVal = String(meters);
      setLocalBathyMinDepth(nextVal);
      pendingBathyMinDepthRef.current = nextVal;
      if (bathyMinDepthTimerRef.current !== null) {
        window.clearTimeout(bathyMinDepthTimerRef.current);
      }
      bathyMinDepthTimerRef.current = window.setTimeout(() => {
        bathyMinDepthTimerRef.current = null;
        if (pendingBathyMinDepthRef.current !== null) {
          const valToCommit = pendingBathyMinDepthRef.current;
          pendingBathyMinDepthRef.current = null;
          onSetField("papercutBathyMinDepth", valToCommit);
        }
      }, 120);
    },
    [onSetField, unit],
  );

  const flushWatercolorBleed = useCallback(() => {
    if (watercolorBleedTimerRef.current !== null) {
      window.clearTimeout(watercolorBleedTimerRef.current);
      watercolorBleedTimerRef.current = null;
    }
    if (pendingWatercolorBleedRef.current !== null) {
      const nextVal = pendingWatercolorBleedRef.current;
      pendingWatercolorBleedRef.current = null;
      onSetField("watercolorEdgeBleed", nextVal);
    }
  }, [onSetField]);

  const handleWatercolorBleedChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalWatercolorBleed(nextVal);
      pendingWatercolorBleedRef.current = nextVal;
      if (watercolorBleedTimerRef.current !== null) {
        window.clearTimeout(watercolorBleedTimerRef.current);
      }
      watercolorBleedTimerRef.current = window.setTimeout(() => {
        watercolorBleedTimerRef.current = null;
        if (pendingWatercolorBleedRef.current !== null) {
          const valToCommit = pendingWatercolorBleedRef.current;
          pendingWatercolorBleedRef.current = null;
          onSetField("watercolorEdgeBleed", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushWatercolorPooling = useCallback(() => {
    if (watercolorPoolingTimerRef.current !== null) {
      window.clearTimeout(watercolorPoolingTimerRef.current);
      watercolorPoolingTimerRef.current = null;
    }
    if (pendingWatercolorPoolingRef.current !== null) {
      const nextVal = pendingWatercolorPoolingRef.current;
      pendingWatercolorPoolingRef.current = null;
      onSetField("watercolorPigmentPooling", nextVal);
    }
  }, [onSetField]);

  const handleWatercolorPoolingChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalWatercolorPooling(nextVal);
      pendingWatercolorPoolingRef.current = nextVal;
      if (watercolorPoolingTimerRef.current !== null) {
        window.clearTimeout(watercolorPoolingTimerRef.current);
      }
      watercolorPoolingTimerRef.current = window.setTimeout(() => {
        watercolorPoolingTimerRef.current = null;
        if (pendingWatercolorPoolingRef.current !== null) {
          const valToCommit = pendingWatercolorPoolingRef.current;
          pendingWatercolorPoolingRef.current = null;
          onSetField("watercolorPigmentPooling", valToCommit);
        }
      }, 120);
    },
    [onSetField],
  );

  const flushWatercolorGrain = useCallback(() => {
    if (watercolorGrainTimerRef.current !== null) {
      window.clearTimeout(watercolorGrainTimerRef.current);
      watercolorGrainTimerRef.current = null;
    }
    if (pendingWatercolorGrainRef.current !== null) {
      const nextVal = pendingWatercolorGrainRef.current;
      pendingWatercolorGrainRef.current = null;
      onSetField("watercolorPaperGrain", nextVal);
    }
  }, [onSetField]);

  const handleWatercolorGrainChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const nextVal = event.target.value;
      setLocalWatercolorGrain(nextVal);
      pendingWatercolorGrainRef.current = nextVal;
      if (watercolorGrainTimerRef.current !== null) {
        window.clearTimeout(watercolorGrainTimerRef.current);
      }
      watercolorGrainTimerRef.current = window.setTimeout(() => {
        watercolorGrainTimerRef.current = null;
        if (pendingWatercolorGrainRef.current !== null) {
          const valToCommit = pendingWatercolorGrainRef.current;
          pendingWatercolorGrainRef.current = null;
          onSetField("watercolorPaperGrain", valToCommit);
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

  const safePapercutSteps = normalizePapercutSteps(localPapercutSteps);
  const safePapercutSmoothing = normalizePapercutSmoothing(
    localPapercutSmoothing,
  );
  const safePapercutShadow = normalizePapercutShadowDepth(localPapercutShadow);
  const safePapercutGrain = normalizePapercutPaperGrain(localPapercutGrain);

  const themePapercutRamp = useMemo(
    () => deriveThemePapercutRamp(effectiveTheme),
    [effectiveTheme],
  );
  const activePapercutRamp = useMemo(
    () =>
      resolvePapercutRampColors(
        effectiveTheme,
        form.papercutPalette,
        form.papercutLowColor,
        form.papercutHighColor,
      ),
    [
      effectiveTheme,
      form.papercutHighColor,
      form.papercutLowColor,
      form.papercutPalette,
    ],
  );
  const activePapercutLowColor =
    normalizeHexColor(form.papercutLowColor) || themePapercutRamp[0];
  const activePapercutHighColor =
    normalizeHexColor(form.papercutHighColor) ||
    themePapercutRamp[themePapercutRamp.length - 1];
  const hasCustomPapercutLow = Boolean(normalizeHexColor(form.papercutLowColor));
  const hasCustomPapercutHigh = Boolean(
    normalizeHexColor(form.papercutHighColor),
  );

  const safeBathySteps = normalizePapercutSteps(localBathySteps);
  const safeBathySmooth = normalizePapercutSmoothing(localBathySmooth);
  const safeBathyShadow = normalizePapercutShadowDepth(localBathyShadow);
  const safeBathyGrain = normalizePapercutPaperGrain(localBathyGrain);
  const safeBathyMinDepthMeters = normalizePapercutBathyMinDepth(
    localBathyMinDepth,
  );
  const hasBathyShallowBuffer = safeBathyMinDepthMeters > 0.05;
  const bathyMinDepthSliderMax =
    unit === "ft"
      ? MAX_PAPERCUT_BATHY_MIN_DEPTH_FEET
      : MAX_PAPERCUT_BATHY_MIN_DEPTH_METERS;
  const bathyMinDepthSliderValue =
    unit === "ft"
      ? Math.min(
          MAX_PAPERCUT_BATHY_MIN_DEPTH_FEET,
          Math.round(safeBathyMinDepthMeters / METERS_PER_FOOT),
        )
      : Math.min(
          MAX_PAPERCUT_BATHY_MIN_DEPTH_METERS,
          Math.round(safeBathyMinDepthMeters),
        );
  const formattedBathyMinDepth =
    bathyMinDepthSliderValue <= 0
      ? `0 ${unit} (shore)`
      : `${bathyMinDepthSliderValue} ${unit}`;

  const themeBathyRamp = useMemo(
    () => deriveThemePapercutBathyRamp(effectiveTheme, hasBathyShallowBuffer),
    [effectiveTheme, hasBathyShallowBuffer],
  );
  const activeBathyRamp = useMemo(
    () =>
      resolvePapercutBathyRampColors(
        effectiveTheme,
        form.papercutBathyPalette,
        form.papercutBathyShallowColor,
        form.papercutBathyDeepColor,
        hasBathyShallowBuffer,
      ),
    [
      effectiveTheme,
      form.papercutBathyDeepColor,
      form.papercutBathyPalette,
      form.papercutBathyShallowColor,
      hasBathyShallowBuffer,
    ],
  );
  const activeBathyShallowColor =
    normalizeHexColor(form.papercutBathyShallowColor) || themeBathyRamp[0];
  const activeBathyDeepColor =
    normalizeHexColor(form.papercutBathyDeepColor) ||
    themeBathyRamp[themeBathyRamp.length - 1];
  const hasCustomBathyShallow = Boolean(
    normalizeHexColor(form.papercutBathyShallowColor),
  );
  const hasCustomBathyDeep = Boolean(
    normalizeHexColor(form.papercutBathyDeepColor),
  );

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

  const activeTerrainStyle = inferTerrainStyleFromFlags({
    terrainStyle: form.terrainStyle,
    includeSatelliteLand: form.includeSatelliteLand,
    includePapercut: form.includePapercut,
    includePapercutBathy: form.includePapercutBathy,
    includeWatercolor: form.includeWatercolor,
    includeWatercolorBathy: form.includeWatercolorBathy,
  });

  const safeWatercolorBrush = normalizeWatercolorBrushStyle(
    form.watercolorBrushStyle,
  );
  const activeWatercolorBrushOption =
    WATERCOLOR_BRUSH_STYLE_OPTIONS.find(
      (opt) => opt.value === safeWatercolorBrush,
    ) ?? WATERCOLOR_BRUSH_STYLE_OPTIONS[1]!;
  const safeWatercolorBleed = normalizeWatercolorEdgeBleed(
    localWatercolorBleed,
  );
  const safeWatercolorPooling = normalizeWatercolorPigmentPooling(
    localWatercolorPooling,
  );
  const safeWatercolorGrain = normalizeWatercolorPaperGrain(
    localWatercolorGrain,
  );

  const renderLandElevationPaletteControls = (mode: "papercut" | "watercolor") => (
    <>
      <label className="terrain-select-field">
        <span>Color palette</span>
        <select
          className="terrain-select"
          name="papercutPalette"
          value={form.papercutPalette}
          onChange={onChange}
        >
          {PAPERCUT_PALETTE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>

      <div
        className="papercut-ramp-preview"
        aria-label={
          mode === "watercolor"
            ? "Watercolor elevation palette preview"
            : "Papercut elevation palette preview"
        }
      >
        {activePapercutRamp.map((hex, index) => (
          <span
            key={`${hex}-${index}`}
            className="papercut-ramp-step"
            style={{ backgroundColor: hex }}
          />
        ))}
      </div>

      {form.papercutPalette === "custom" ? (
        <div className="terrain-color-grid">
          <div className="terrain-color-control">
            <span className="terrain-color-label">Low elevation</span>
            <div className="terrain-color-input-row">
              <label
                className="terrain-color-swatch-wrap"
                title="Pick low elevation color"
              >
                <input
                  type="color"
                  name="papercutLowColor"
                  value={activePapercutLowColor}
                  onChange={onChange}
                />
                <span
                  className="terrain-color-swatch"
                  style={{ backgroundColor: activePapercutLowColor }}
                  aria-hidden="true"
                />
                <span className="terrain-color-code">
                  {hasCustomPapercutLow
                    ? activePapercutLowColor.toUpperCase()
                    : "Auto"}
                </span>
              </label>
              <button
                type="button"
                className={`terrain-color-eyedropper-btn${activeSourceId === "layers:papercutLowColor" ? " is-active" : ""}`}
                onClick={() =>
                  handleTerrainEyedropper("papercutLowColor", "Low elevation")
                }
                title="Pick low elevation color from map"
                aria-label="Pick low elevation color from map"
                aria-pressed={activeSourceId === "layers:papercutLowColor"}
              >
                <EyedropperIcon aria-hidden="true" />
              </button>
              {hasCustomPapercutLow ? (
                <button
                  type="button"
                  className="terrain-color-reset-btn"
                  onClick={() => onSetField("papercutLowColor", "")}
                  title="Reset to theme color"
                >
                  Auto
                </button>
              ) : null}
            </div>
          </div>

          <div className="terrain-color-control">
            <span className="terrain-color-label">High elevation</span>
            <div className="terrain-color-input-row">
              <label
                className="terrain-color-swatch-wrap"
                title="Pick high elevation color"
              >
                <input
                  type="color"
                  name="papercutHighColor"
                  value={activePapercutHighColor}
                  onChange={onChange}
                />
                <span
                  className="terrain-color-swatch"
                  style={{ backgroundColor: activePapercutHighColor }}
                  aria-hidden="true"
                />
                <span className="terrain-color-code">
                  {hasCustomPapercutHigh
                    ? activePapercutHighColor.toUpperCase()
                    : "Auto"}
                </span>
              </label>
              <button
                type="button"
                className={`terrain-color-eyedropper-btn${activeSourceId === "layers:papercutHighColor" ? " is-active" : ""}`}
                onClick={() =>
                  handleTerrainEyedropper("papercutHighColor", "High elevation")
                }
                title="Pick high elevation color from map"
                aria-label="Pick high elevation color from map"
                aria-pressed={activeSourceId === "layers:papercutHighColor"}
              >
                <EyedropperIcon aria-hidden="true" />
              </button>
              {hasCustomPapercutHigh ? (
                <button
                  type="button"
                  className="terrain-color-reset-btn"
                  onClick={() => onSetField("papercutHighColor", "")}
                  title="Reset to theme color"
                >
                  Auto
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <label className="terrain-slider-field">
        <span className="terrain-slider-header">
          <span>{mode === "watercolor" ? "Wash bands" : "Elevation steps"}</span>
          <span className="terrain-slider-value">{safePapercutSteps}</span>
        </span>
        <input
          type="range"
          name="papercutSteps"
          min={String(MIN_PAPERCUT_STEPS)}
          max={String(MAX_PAPERCUT_STEPS)}
          step="1"
          value={String(safePapercutSteps)}
          onChange={handlePapercutStepsChange}
          onPointerUp={flushPapercutSteps}
          onKeyUp={flushPapercutSteps}
          onBlur={flushPapercutSteps}
        />
      </label>

      <label className="terrain-slider-field">
        <span className="terrain-slider-header">
          <span>Smoothing</span>
          <span className="terrain-slider-value">
            {safePapercutSmoothing}%
          </span>
        </span>
        <input
          type="range"
          name="papercutSmoothing"
          min="0"
          max="100"
          step="5"
          value={String(safePapercutSmoothing)}
          onChange={handlePapercutSmoothChange}
          onPointerUp={flushPapercutSmooth}
          onKeyUp={flushPapercutSmooth}
          onBlur={flushPapercutSmooth}
        />
      </label>
    </>
  );

  const renderBathyPaletteControls = (mode: "papercut" | "watercolor") => (
    <>
      <label className="terrain-select-field">
        <span>Color palette</span>
        <select
          className="terrain-select"
          name="papercutBathyPalette"
          value={form.papercutBathyPalette}
          onChange={onChange}
        >
          {PAPERCUT_BATHY_PALETTE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>

      <div
        className="papercut-ramp-preview"
        aria-label={
          mode === "watercolor"
            ? "Watercolor bathymetry palette preview"
            : "Papercut bathymetry palette preview"
        }
      >
        {activeBathyRamp.map((hex, index) => (
          <span
            key={`${hex}-${index}`}
            className="papercut-ramp-step"
            style={{ backgroundColor: hex }}
          />
        ))}
      </div>

      {form.papercutBathyPalette === "custom" ? (
        <div className="terrain-color-grid">
          <div className="terrain-color-control">
            <span className="terrain-color-label">Shallow water</span>
            <div className="terrain-color-input-row">
              <label
                className="terrain-color-swatch-wrap"
                title="Pick shallow water color"
              >
                <input
                  type="color"
                  name="papercutBathyShallowColor"
                  value={activeBathyShallowColor}
                  onChange={onChange}
                />
                <span
                  className="terrain-color-swatch"
                  style={{ backgroundColor: activeBathyShallowColor }}
                  aria-hidden="true"
                />
                <span className="terrain-color-code">
                  {hasCustomBathyShallow
                    ? activeBathyShallowColor.toUpperCase()
                    : "Auto"}
                </span>
              </label>
              <button
                type="button"
                className={`terrain-color-eyedropper-btn${activeSourceId === "layers:papercutBathyShallowColor" ? " is-active" : ""}`}
                onClick={() =>
                  handleTerrainEyedropper(
                    "papercutBathyShallowColor",
                    "Shallow water",
                  )
                }
                title="Pick shallow water color from map"
                aria-label="Pick shallow water color from map"
                aria-pressed={
                  activeSourceId === "layers:papercutBathyShallowColor"
                }
              >
                <EyedropperIcon aria-hidden="true" />
              </button>
              {hasCustomBathyShallow ? (
                <button
                  type="button"
                  className="terrain-color-reset-btn"
                  onClick={() => onSetField("papercutBathyShallowColor", "")}
                  title="Reset to theme water color"
                >
                  Auto
                </button>
              ) : null}
            </div>
          </div>

          <div className="terrain-color-control">
            <span className="terrain-color-label">Deep water</span>
            <div className="terrain-color-input-row">
              <label
                className="terrain-color-swatch-wrap"
                title="Pick deep water color"
              >
                <input
                  type="color"
                  name="papercutBathyDeepColor"
                  value={activeBathyDeepColor}
                  onChange={onChange}
                />
                <span
                  className="terrain-color-swatch"
                  style={{ backgroundColor: activeBathyDeepColor }}
                  aria-hidden="true"
                />
                <span className="terrain-color-code">
                  {hasCustomBathyDeep
                    ? activeBathyDeepColor.toUpperCase()
                    : "Auto"}
                </span>
              </label>
              <button
                type="button"
                className={`terrain-color-eyedropper-btn${activeSourceId === "layers:papercutBathyDeepColor" ? " is-active" : ""}`}
                onClick={() =>
                  handleTerrainEyedropper(
                    "papercutBathyDeepColor",
                    "Deep water",
                  )
                }
                title="Pick deep water color from map"
                aria-label="Pick deep water color from map"
                aria-pressed={activeSourceId === "layers:papercutBathyDeepColor"}
              >
                <EyedropperIcon aria-hidden="true" />
              </button>
              {hasCustomBathyDeep ? (
                <button
                  type="button"
                  className="terrain-color-reset-btn"
                  onClick={() => onSetField("papercutBathyDeepColor", "")}
                  title="Reset to theme water color"
                >
                  Auto
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <label className="toggle-field">
        <span>Auto-fit to view</span>
        <span className="theme-switch">
          <input
            type="checkbox"
            name="papercutBathyAutoFit"
            checked={Boolean(form.papercutBathyAutoFit)}
            onChange={onChange}
          />
          <span className="theme-switch-track" aria-hidden="true" />
        </span>
      </label>

      <label className="terrain-slider-field">
        <span className="terrain-slider-header">
          <span>Minimum depth</span>
          <span className="terrain-slider-value">{formattedBathyMinDepth}</span>
        </span>
        <input
          type="range"
          name="papercutBathyMinDepth"
          min="0"
          max={String(bathyMinDepthSliderMax)}
          step="1"
          value={String(bathyMinDepthSliderValue)}
          onChange={handleBathyMinDepthChange}
          onPointerUp={flushBathyMinDepth}
          onKeyUp={flushBathyMinDepth}
          onBlur={flushBathyMinDepth}
        />
      </label>

      <label className="terrain-slider-field">
        <span className="terrain-slider-header">
          <span>{mode === "watercolor" ? "Depth bands" : "Depth steps"}</span>
          <span className="terrain-slider-value">{safeBathySteps}</span>
        </span>
        <input
          type="range"
          name="papercutBathySteps"
          min={String(MIN_PAPERCUT_STEPS)}
          max={String(MAX_PAPERCUT_STEPS)}
          step="1"
          value={String(safeBathySteps)}
          onChange={handleBathyStepsChange}
          onPointerUp={flushBathySteps}
          onKeyUp={flushBathySteps}
          onBlur={flushBathySteps}
        />
      </label>

      <label className="terrain-slider-field">
        <span className="terrain-slider-header">
          <span>Smoothing</span>
          <span className="terrain-slider-value">{safeBathySmooth}%</span>
        </span>
        <input
          type="range"
          name="papercutBathySmoothing"
          min="0"
          max="100"
          step="5"
          value={String(safeBathySmooth)}
          onChange={handleBathySmoothChange}
          onPointerUp={flushBathySmooth}
          onKeyUp={flushBathySmooth}
          onBlur={flushBathySmooth}
        />
      </label>
    </>
  );

  return (
    <div className="terrain-layers-group">
      <h3 className="map-details-subtitle">Terrain</h3>

      <label className="terrain-select-field terrain-style-select-field">
        <span>Terrain style</span>
        <select
          className="terrain-select"
          name="terrainStyle"
          value={activeTerrainStyle}
          onChange={onChange}
        >
          {TERRAIN_STYLE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>

      {activeTerrainStyle === "satellite" ? (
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
              <span className="terrain-slider-value">{safeSatelliteSimp}%</span>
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

      {activeTerrainStyle === "papercut" ? (
        <>
          <label className="toggle-field">
            <span>Papercut elevation (land)</span>
            <span className="theme-switch">
              <input
                type="checkbox"
                name="includePapercut"
                checked={Boolean(form.includePapercut)}
                onChange={onChange}
              />
              <span className="theme-switch-track" aria-hidden="true" />
            </span>
          </label>

          {form.includePapercut ? (
            <div className="terrain-controls-card">
              {renderLandElevationPaletteControls("papercut")}

              <label className="terrain-slider-field">
                <span className="terrain-slider-header">
                  <span>Shadow depth</span>
                  <span className="terrain-slider-value">
                    {safePapercutShadow}%
                  </span>
                </span>
                <input
                  type="range"
                  name="papercutShadowDepth"
                  min="0"
                  max="100"
                  step="5"
                  value={String(safePapercutShadow)}
                  onChange={handlePapercutShadowChange}
                  onPointerUp={flushPapercutShadow}
                  onKeyUp={flushPapercutShadow}
                  onBlur={flushPapercutShadow}
                />
              </label>

              <label className="terrain-slider-field">
                <span className="terrain-slider-header">
                  <span>Paper grain</span>
                  <span className="terrain-slider-value">
                    {safePapercutGrain}%
                  </span>
                </span>
                <input
                  type="range"
                  name="papercutPaperGrain"
                  min="0"
                  max="100"
                  step="5"
                  value={String(safePapercutGrain)}
                  onChange={handlePapercutGrainChange}
                  onPointerUp={flushPapercutGrain}
                  onKeyUp={flushPapercutGrain}
                  onBlur={flushPapercutGrain}
                />
              </label>
            </div>
          ) : null}

          <label className="toggle-field">
            <span>Papercut bathymetry (water)</span>
            <span className="theme-switch">
              <input
                type="checkbox"
                name="includePapercutBathy"
                checked={Boolean(form.includePapercutBathy)}
                onChange={onChange}
              />
              <span className="theme-switch-track" aria-hidden="true" />
            </span>
          </label>

          {form.includePapercutBathy ? (
            <div className="terrain-controls-card">
              {renderBathyPaletteControls("papercut")}

              <label className="terrain-slider-field">
                <span className="terrain-slider-header">
                  <span>Shadow depth</span>
                  <span className="terrain-slider-value">
                    {safeBathyShadow}%
                  </span>
                </span>
                <input
                  type="range"
                  name="papercutBathyShadowDepth"
                  min="0"
                  max="100"
                  step="5"
                  value={String(safeBathyShadow)}
                  onChange={handleBathyShadowChange}
                  onPointerUp={flushBathyShadow}
                  onKeyUp={flushBathyShadow}
                  onBlur={flushBathyShadow}
                />
              </label>

              <label className="terrain-slider-field">
                <span className="terrain-slider-header">
                  <span>Paper grain</span>
                  <span className="terrain-slider-value">
                    {safeBathyGrain}%
                  </span>
                </span>
                <input
                  type="range"
                  name="papercutBathyPaperGrain"
                  min="0"
                  max="100"
                  step="5"
                  value={String(safeBathyGrain)}
                  onChange={handleBathyGrainChange}
                  onPointerUp={flushBathyGrain}
                  onKeyUp={flushBathyGrain}
                  onBlur={flushBathyGrain}
                />
              </label>
            </div>
          ) : null}
        </>
      ) : null}

      {activeTerrainStyle === "watercolor" ? (
        <>
          <div className="terrain-controls-card watercolor-style-card">
            <label className="terrain-select-field">
              <span>Brush style</span>
              <select
                className="terrain-select"
                name="watercolorBrushStyle"
                value={safeWatercolorBrush}
                onChange={onChange}
              >
                {WATERCOLOR_BRUSH_STYLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <p className="watercolor-brush-description">
              {activeWatercolorBrushOption.description}
            </p>

            <label
              className="terrain-slider-field"
              title="Controls how organically watercolor washes bloom and soften across elevation transitions"
            >
              <span className="terrain-slider-header">
                <span>Edge bleed</span>
                <span className="terrain-slider-value">
                  {safeWatercolorBleed}%
                </span>
              </span>
              <input
                type="range"
                name="watercolorEdgeBleed"
                min="0"
                max="100"
                step="5"
                value={String(safeWatercolorBleed)}
                onChange={handleWatercolorBleedChange}
                onPointerUp={flushWatercolorBleed}
                onKeyUp={flushWatercolorBleed}
                onBlur={flushWatercolorBleed}
              />
            </label>

            <label
              className="terrain-slider-field"
              title="Darkens capillary pigment margins where drying watercolor washes meet"
            >
              <span className="terrain-slider-header">
                <span>Pigment pooling</span>
                <span className="terrain-slider-value">
                  {safeWatercolorPooling}%
                </span>
              </span>
              <input
                type="range"
                name="watercolorPigmentPooling"
                min="0"
                max="100"
                step="5"
                value={String(safeWatercolorPooling)}
                onChange={handleWatercolorPoolingChange}
                onPointerUp={flushWatercolorPooling}
                onKeyUp={flushWatercolorPooling}
                onBlur={flushWatercolorPooling}
              />
            </label>

            <label
              className="terrain-slider-field"
              title="Cold-press cotton paper tooth affecting dry-brush skips and pigment granulation"
            >
              <span className="terrain-slider-header">
                <span>Paper grain</span>
                <span className="terrain-slider-value">
                  {safeWatercolorGrain}%
                </span>
              </span>
              <input
                type="range"
                name="watercolorPaperGrain"
                min="0"
                max="100"
                step="5"
                value={String(safeWatercolorGrain)}
                onChange={handleWatercolorGrainChange}
                onPointerUp={flushWatercolorGrain}
                onKeyUp={flushWatercolorGrain}
                onBlur={flushWatercolorGrain}
              />
            </label>
          </div>

          <label className="toggle-field">
            <span>Watercolor elevation (land)</span>
            <span className="theme-switch">
              <input
                type="checkbox"
                name="includeWatercolor"
                checked={Boolean(form.includeWatercolor)}
                onChange={onChange}
              />
              <span className="theme-switch-track" aria-hidden="true" />
            </span>
          </label>

          {form.includeWatercolor ? (
            <div className="terrain-controls-card">
              {renderLandElevationPaletteControls("watercolor")}
            </div>
          ) : null}

          <label className="toggle-field">
            <span>Watercolor bathymetry (water)</span>
            <span className="theme-switch">
              <input
                type="checkbox"
                name="includeWatercolorBathy"
                checked={Boolean(form.includeWatercolorBathy)}
                onChange={onChange}
              />
              <span className="theme-switch-track" aria-hidden="true" />
            </span>
          </label>

          {form.includeWatercolorBathy ? (
            <div className="terrain-controls-card">
              {renderBathyPaletteControls("watercolor")}
            </div>
          ) : null}
        </>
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
              : "Google Satellite draped on TomMap 3D relief with full vector styling and high-res poster export."}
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
                <label
                  className="terrain-color-swatch-wrap"
                  title="Pick shadow color"
                >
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
                    handleTerrainEyedropper("hillshadeShadowColor", "Shadow")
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
                <label
                  className="terrain-color-swatch-wrap"
                  title="Pick highlight color"
                >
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
                  aria-pressed={
                    activeSourceId === "layers:hillshadeHighlightColor"
                  }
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
              <label
                className="terrain-color-swatch-wrap"
                title="Pick contour line color"
              >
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
  );
}
