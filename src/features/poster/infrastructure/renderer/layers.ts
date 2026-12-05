import { withAlpha } from "@/shared/utils/color";
import type { TrimRect } from "@/features/layout/domain/bleed";
import {
  DEFAULT_OVERLAY_GRADIENTS,
  resolveEdgeGradientColor,
  type OverlayGradientsConfig,
} from "@/features/poster/domain/overlayGradient";

export function applyFades(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fallbackColor: string,
  trimRect?: TrimRect,
  overlayGradients: OverlayGradientsConfig = DEFAULT_OVERLAY_GRADIENTS,
): void {
  const ty = trimRect?.y ?? 0;
  const th = trimRect?.height ?? height;
  const bottomTrimEdge = ty + th;

  const { top, bottom } = overlayGradients;

  // Top edge gradient (0% = top trim edge, 100% = bottom trim edge)
  if (top.enabled && top.end > top.start) {
    const color = resolveEdgeGradientColor(top, fallbackColor);
    const yStart = ty + (top.start / 100) * th;
    const yMiddle = ty + (top.middle / 100) * th;
    const yEnd = ty + (top.end / 100) * th;

    // Extend solid color into top bleed band only when gradient starts at 0%.
    if (ty > 0 && top.start === 0) {
      ctx.fillStyle = withAlpha(color, 1);
      ctx.fillRect(0, 0, width, ty);
    }

    if (yMiddle > yStart) {
      ctx.fillStyle = withAlpha(color, 1);
      ctx.fillRect(0, yStart, width, yMiddle - yStart);
    }

    if (yEnd > yMiddle) {
      const topGradient = ctx.createLinearGradient(0, yMiddle, 0, yEnd);
      topGradient.addColorStop(0, withAlpha(color, 1));
      topGradient.addColorStop(1, withAlpha(color, 0));
      ctx.fillStyle = topGradient;
      ctx.fillRect(0, yMiddle, width, yEnd - yMiddle);
    }
  }

  // Bottom edge gradient (0% = bottom trim edge, 100% = top trim edge)
  if (bottom.enabled && bottom.end > bottom.start) {
    const color = resolveEdgeGradientColor(bottom, fallbackColor);
    const yStart = bottomTrimEdge - (bottom.start / 100) * th;
    const yMiddle = bottomTrimEdge - (bottom.middle / 100) * th;
    const yEnd = bottomTrimEdge - (bottom.end / 100) * th;

    // Extend solid color into bottom bleed band only when gradient starts at 0%.
    if (bottomTrimEdge < height && bottom.start === 0) {
      ctx.fillStyle = withAlpha(color, 1);
      ctx.fillRect(0, bottomTrimEdge, width, height - bottomTrimEdge);
    }

    if (yStart > yMiddle) {
      ctx.fillStyle = withAlpha(color, 1);
      ctx.fillRect(0, yMiddle, width, yStart - yMiddle);
    }

    if (yMiddle > yEnd) {
      const bottomGradient = ctx.createLinearGradient(0, yMiddle, 0, yEnd);
      bottomGradient.addColorStop(0, withAlpha(color, 1));
      bottomGradient.addColorStop(1, withAlpha(color, 0));
      ctx.fillStyle = bottomGradient;
      ctx.fillRect(0, yEnd, width, yMiddle - yEnd);
    }
  }
}

