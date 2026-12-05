import {
  DEFAULT_OVERLAY_GRADIENTS,
  buildEdgeCssGradient,
  type OverlayGradientsConfig,
} from "@/features/poster/domain/overlayGradient";

interface GradientFadesProps {
  color: string;
  gradients?: OverlayGradientsConfig;
  bleedRatioY?: number;
}

/**
 * CSS gradient overlays for the top and bottom of the poster frame.
 * Matches the canvas-based `applyFades()` and vector SVG fade behaviour:
 * - 0%..start: transparent (map visible)
 * - start..middle: solid color (extends into bleed when start === 0)
 * - middle..end: linear fade from solid to transparent
 * - end..100%: transparent
 */
export default function GradientFades({
  color,
  gradients = DEFAULT_OVERLAY_GRADIENTS,
  bleedRatioY = 0,
}: GradientFadesProps) {
  const topBackground = buildEdgeCssGradient(
    gradients.top,
    color,
    "to bottom",
    bleedRatioY,
  );
  const bottomBackground = buildEdgeCssGradient(
    gradients.bottom,
    color,
    "to top",
    bleedRatioY,
  );

  return (
    <>
      {topBackground ? (
        <div
          className="poster-fade poster-fade--top"
          style={{ background: topBackground }}
        />
      ) : null}
      {bottomBackground ? (
        <div
          className="poster-fade poster-fade--bottom"
          style={{ background: bottomBackground }}
        />
      ) : null}
    </>
  );
}


