import { clamp } from "@/shared/geo/math";

export type MapRenderingMode = "standard" | "artistic";

export type ArtisticLineStyle =
  | "ballpoint"
  | "pencil"
  | "fountain"
  | "marker"
  | "fineliner"
  | "brush";

export type ArtisticBlendMode =
  | "normal"
  | "multiply"
  | "overlay"
  | "soft-light"
  | "screen"
  | "papercut-shadow"
  | "papercut-printed";

export interface ArtisticBlendModeDefinition {
  id: ArtisticBlendMode;
  label: string;
  description: string;
  usesPapercutShadow: boolean;
}

export const ARTISTIC_BLEND_MODE_DEFINITIONS: Record<
  ArtisticBlendMode,
  ArtisticBlendModeDefinition
> = {
  normal: {
    id: "normal",
    label: "Normal",
    description: "Crisp strokes drawn cleanly on top of underlying map layers.",
    usesPapercutShadow: false,
  },
  multiply: {
    id: "multiply",
    label: "Multiply",
    description:
      "Ink darkens and soaks into underlying terrain, land, and paper tones.",
    usesPapercutShadow: false,
  },
  overlay: {
    id: "overlay",
    label: "Overlay",
    description:
      "Rich contrast: deepens inside terrain shadows and brightens on sunlit surfaces.",
    usesPapercutShadow: false,
  },
  "soft-light": {
    id: "soft-light",
    label: "Soft Light",
    description:
      "Subtly harmonizes line tone with underlying terrain and theme coloration.",
    usesPapercutShadow: false,
  },
  screen: {
    id: "screen",
    label: "Screen",
    description:
      "Luminous, chalk-like strokes that brighten and lift over darker terrain.",
    usesPapercutShadow: false,
  },
  "papercut-shadow": {
    id: "papercut-shadow",
    label: "Papercut Shadow",
    description:
      "Elevation cut-edge drop shadows and sunlit paper rims fall physically across lines.",
    usesPapercutShadow: true,
  },
  "papercut-printed": {
    id: "papercut-printed",
    label: "Printed on Papercut",
    description:
      "Combines Multiply ink absorption with papercut step shadows across every line.",
    usesPapercutShadow: true,
  },
};

export const ARTISTIC_BLEND_MODE_OPTIONS: ArtisticBlendModeDefinition[] = [
  ARTISTIC_BLEND_MODE_DEFINITIONS.normal,
  ARTISTIC_BLEND_MODE_DEFINITIONS.multiply,
  ARTISTIC_BLEND_MODE_DEFINITIONS.overlay,
  ARTISTIC_BLEND_MODE_DEFINITIONS["soft-light"],
  ARTISTIC_BLEND_MODE_DEFINITIONS.screen,
  ARTISTIC_BLEND_MODE_DEFINITIONS["papercut-shadow"],
  ARTISTIC_BLEND_MODE_DEFINITIONS["papercut-printed"],
];

export const DEFAULT_ARTISTIC_BLEND_MODE: ArtisticBlendMode = "normal";
export const DEFAULT_ARTISTIC_BLEND_STRENGTH = 80;

export interface ArtisticRenderingConfig {
  mode: MapRenderingMode;
  style: ArtisticLineStyle;
  /** Primary style-specific parameter (0–100): Tremor / Sketchiness / Nib Variation / Tip Chisel / Hand Wobble / Brush Taper. */
  variation: number;
  /** Secondary style-specific parameter (0–100): Ink Flow / Graphite Grain / Hand Wobble / Ink Translucency / Overdraw / Dry Bristles. */
  texture: number;
  /** Tertiary style-specific parameter (0–100): Ink Pooling / Pressure / Ink Bleed / Ink Bleed / Ink Bleed / Ink Bleed. */
  bleed: number;
  /** Relative line width multiplier (0.5–2.0) preserving road vs. path hierarchy. */
  lineWeight: number;
  /** How artistic lines interact with underlying map coloration & papercut elevation steps. */
  blendMode: ArtisticBlendMode;
  /** Strength of the blend / shadow interaction (0–100). */
  blendStrength: number;
}

export interface ArtisticSliderDescriptor {
  key: "variation" | "texture" | "bleed" | "lineWeight";
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
  unit: "%" | "x";
}

export interface ArtisticStyleDefinition {
  id: ArtisticLineStyle;
  label: string;
  description: string;
  defaults: {
    variation: number;
    texture: number;
    bleed: number;
    lineWeight: number;
  };
  sliders: [
    ArtisticSliderDescriptor,
    ArtisticSliderDescriptor,
    ArtisticSliderDescriptor,
    ArtisticSliderDescriptor,
  ];
}

export const ARTISTIC_STYLE_DEFINITIONS: Record<
  ArtisticLineStyle,
  ArtisticStyleDefinition
> = {
  ballpoint: {
    id: "ballpoint",
    label: "Ballpoint Pen",
    description:
      "Crisp everyday ink with subtle hand tremor, micro-skipping, and waxy pooling at turns.",
    defaults: {
      variation: 38,
      texture: 32,
      bleed: 42,
      lineWeight: 1.0,
    },
    sliders: [
      {
        key: "variation",
        label: "Hand Tremor",
        hint: "Subtle natural shake along drawn paths",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "texture",
        label: "Ink Skip & Grain",
        hint: "Micro dry-spots and uneven ball rolling",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "bleed",
        label: "Ink Pooling",
        hint: "Darker ink dots where strokes turn or stop",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "lineWeight",
        label: "Line Weight",
        hint: "Scales all line widths while keeping road hierarchy",
        min: 0.5,
        max: 2.0,
        step: 0.05,
        unit: "x",
      },
    ],
  },
  pencil: {
    id: "pencil",
    label: "Graphite Pencil",
    description:
      "Multi-pass hand-sketched graphite strokes with dry paper tooth and pressure shading.",
    defaults: {
      variation: 52,
      texture: 58,
      bleed: 48,
      lineWeight: 1.1,
    },
    sliders: [
      {
        key: "variation",
        label: "Sketchiness",
        hint: "Loose multi-pass over-sketching and drift",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "texture",
        label: "Graphite Grain",
        hint: "Paper tooth gaps and fibrous pencil grit",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "bleed",
        label: "Pressure Variation",
        hint: "Dark-to-light hand pressure swells along lines",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "lineWeight",
        label: "Line Weight",
        hint: "Scales all line widths while keeping road hierarchy",
        min: 0.5,
        max: 2.0,
        step: 0.05,
        unit: "x",
      },
    ],
  },
  fountain: {
    id: "fountain",
    label: "Fountain Pen",
    description:
      "Expressive calligraphic nib with thick downstrokes, fine cross-strokes, and soft ink bleed.",
    defaults: {
      variation: 68,
      texture: 30,
      bleed: 46,
      lineWeight: 1.15,
    },
    sliders: [
      {
        key: "variation",
        label: "Nib Variation",
        hint: "Calligraphic contrast between thick and hairline angles",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "texture",
        label: "Hand Wobble",
        hint: "Organic freehand waviness in the stroke path",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "bleed",
        label: "Ink Bleed",
        hint: "Feathered capillary ink soaking into paper fibers",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "lineWeight",
        label: "Line Weight",
        hint: "Scales all line widths while keeping road hierarchy",
        min: 0.5,
        max: 2.0,
        step: 0.05,
        unit: "x",
      },
    ],
  },
  marker: {
    id: "marker",
    label: "Marker",
    description:
      "Broad semi-translucent felt-tip strokes that darken where streets cross with soft edge bleed.",
    defaults: {
      variation: 48,
      texture: 52,
      bleed: 55,
      lineWeight: 1.35,
    },
    sliders: [
      {
        key: "variation",
        label: "Chisel Angle",
        hint: "Broad-to-narrow width shifts from the felt tip angle",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "texture",
        label: "Ink Translucency",
        hint: "Semi-transparent ink that deepens at intersections",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "bleed",
        label: "Paper Bleed",
        hint: "Soft feathered ink spread along stroke edges",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "lineWeight",
        label: "Line Weight",
        hint: "Scales all line widths while keeping road hierarchy",
        min: 0.5,
        max: 2.0,
        step: 0.05,
        unit: "x",
      },
    ],
  },
  fineliner: {
    id: "fineliner",
    label: "Technical Fineliner",
    description:
      "Architectural micron pen with crisp precision ink, subtle wobble, and drafting overdraw ticks.",
    defaults: {
      variation: 26,
      texture: 50,
      bleed: 20,
      lineWeight: 0.95,
    },
    sliders: [
      {
        key: "variation",
        label: "Hand Wobble",
        hint: "Micro hand-drafted waviness along straight lines",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "texture",
        label: "Corner Overdraw",
        hint: "Subtle architectural pen overshoot at endpoints",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "bleed",
        label: "Ink Bleed",
        hint: "Delicate matte paper absorption around fine ink",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "lineWeight",
        label: "Line Weight",
        hint: "Scales all line widths while keeping road hierarchy",
        min: 0.5,
        max: 2.0,
        step: 0.05,
        unit: "x",
      },
    ],
  },
  brush: {
    id: "brush",
    label: "Brush Ink",
    description:
      "Expressive sumi-e ink brush with dramatic pressure swells, tapered ends, and dry-brush bristles.",
    defaults: {
      variation: 74,
      texture: 56,
      bleed: 50,
      lineWeight: 1.3,
    },
    sliders: [
      {
        key: "variation",
        label: "Brush Taper & Swell",
        hint: "Pressure swells along curves and pointed tapered tips",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "texture",
        label: "Dry Bristles",
        hint: "Split-hair dry-brush streaks along stroke edges",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "bleed",
        label: "Ink Bleed",
        hint: "Wet ink wash soaking softly beyond the brush edge",
        min: 0,
        max: 100,
        step: 5,
        unit: "%",
      },
      {
        key: "lineWeight",
        label: "Line Weight",
        hint: "Scales all line widths while keeping road hierarchy",
        min: 0.5,
        max: 2.0,
        step: 0.05,
        unit: "x",
      },
    ],
  },
};

export const ARTISTIC_STYLE_OPTIONS: ArtisticStyleDefinition[] = [
  ARTISTIC_STYLE_DEFINITIONS.ballpoint,
  ARTISTIC_STYLE_DEFINITIONS.pencil,
  ARTISTIC_STYLE_DEFINITIONS.fountain,
  ARTISTIC_STYLE_DEFINITIONS.marker,
  ARTISTIC_STYLE_DEFINITIONS.fineliner,
  ARTISTIC_STYLE_DEFINITIONS.brush,
];

export const DEFAULT_ARTISTIC_STYLE: ArtisticLineStyle = "fountain";

export const DEFAULT_ARTISTIC_RENDERING: ArtisticRenderingConfig = {
  mode: "standard",
  style: DEFAULT_ARTISTIC_STYLE,
  ...ARTISTIC_STYLE_DEFINITIONS[DEFAULT_ARTISTIC_STYLE].defaults,
  blendMode: DEFAULT_ARTISTIC_BLEND_MODE,
  blendStrength: DEFAULT_ARTISTIC_BLEND_STRENGTH,
};

export function normalizeMapRenderingMode(value: unknown): MapRenderingMode {
  return value === "artistic" ? "artistic" : "standard";
}

export function normalizeArtisticLineStyle(value: unknown): ArtisticLineStyle {
  if (
    value === "ballpoint" ||
    value === "pencil" ||
    value === "fountain" ||
    value === "marker" ||
    value === "fineliner" ||
    value === "brush"
  ) {
    return value;
  }
  return DEFAULT_ARTISTIC_STYLE;
}

export function normalizeArtisticBlendMode(value: unknown): ArtisticBlendMode {
  if (
    value === "normal" ||
    value === "multiply" ||
    value === "overlay" ||
    value === "soft-light" ||
    value === "screen" ||
    value === "papercut-shadow" ||
    value === "papercut-printed"
  ) {
    return value;
  }
  return DEFAULT_ARTISTIC_BLEND_MODE;
}

export function normalizeArtisticPercent(
  value: unknown,
  fallback: number,
): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.round(clamp(num, 0, 100));
}

export function normalizeArtisticLineWeight(
  value: unknown,
  fallback: number,
): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Number(clamp(Math.round(num * 20) / 20, 0.5, 2.0).toFixed(2));
}

export function normalizeArtisticRenderingConfig(
  raw: unknown,
): ArtisticRenderingConfig {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_ARTISTIC_RENDERING };
  }
  const obj = raw as Record<string, unknown>;
  const mode = normalizeMapRenderingMode(obj.mode);
  const style = normalizeArtisticLineStyle(obj.style);
  const defaults = ARTISTIC_STYLE_DEFINITIONS[style].defaults;
  return {
    mode,
    style,
    variation: normalizeArtisticPercent(obj.variation, defaults.variation),
    texture: normalizeArtisticPercent(obj.texture, defaults.texture),
    bleed: normalizeArtisticPercent(obj.bleed, defaults.bleed),
    lineWeight: normalizeArtisticLineWeight(obj.lineWeight, defaults.lineWeight),
    blendMode: normalizeArtisticBlendMode(obj.blendMode),
    blendStrength: normalizeArtisticPercent(
      obj.blendStrength,
      DEFAULT_ARTISTIC_BLEND_STRENGTH,
    ),
  };
}

export function createArtisticConfigForStyle(
  style: ArtisticLineStyle,
  mode: MapRenderingMode = "artistic",
  blendMode: ArtisticBlendMode = DEFAULT_ARTISTIC_BLEND_MODE,
  blendStrength: number = DEFAULT_ARTISTIC_BLEND_STRENGTH,
): ArtisticRenderingConfig {
  return {
    mode,
    style,
    ...ARTISTIC_STYLE_DEFINITIONS[style].defaults,
    blendMode: normalizeArtisticBlendMode(blendMode),
    blendStrength: normalizeArtisticPercent(
      blendStrength,
      DEFAULT_ARTISTIC_BLEND_STRENGTH,
    ),
  };
}

export function cloneArtisticRenderingConfig(
  config: ArtisticRenderingConfig,
): ArtisticRenderingConfig {
  return { ...config };
}

export function areArtisticRenderingConfigsEqual(
  a: ArtisticRenderingConfig,
  b: ArtisticRenderingConfig,
): boolean {
  return (
    a.mode === b.mode &&
    a.style === b.style &&
    a.variation === b.variation &&
    a.texture === b.texture &&
    a.bleed === b.bleed &&
    a.lineWeight === b.lineWeight &&
    a.blendMode === b.blendMode &&
    a.blendStrength === b.blendStrength
  );
}

