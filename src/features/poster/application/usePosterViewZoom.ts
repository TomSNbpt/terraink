import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

export const MIN_POSTER_VIEW_ZOOM = 1;
export const MAX_POSTER_VIEW_ZOOM = 8;

export interface PosterViewTransform {
  scale: number;
  x: number;
  y: number;
}

interface UsePosterViewZoomOptions {
  viewportRef: RefObject<HTMLDivElement | null>;
  frameRef: RefObject<HTMLDivElement | null>;
  enabled: boolean;
  resetKey?: number;
  aspectKey?: number;
}

const IDENTITY_TRANSFORM: PosterViewTransform = { scale: 1, x: 0, y: 0 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function shouldIgnoreTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      ".map-controls, .desktop-right-panel, .poster-marker.is-draggable",
    ),
  );
}

export function usePosterViewZoom({
  viewportRef,
  frameRef,
  enabled,
  resetKey,
  aspectKey,
}: UsePosterViewZoomOptions) {
  const [transform, setTransform] =
    useState<PosterViewTransform>(IDENTITY_TRANSFORM);
  const [isPanning, setIsPanning] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);

  const transformRef = useRef<PosterViewTransform>(IDENTITY_TRANSFORM);
  const transitionTimerRef = useRef<number | null>(null);

  const commitTransform = useCallback(
    (next: PosterViewTransform, animate = false) => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
        transitionTimerRef.current = null;
      }
      transformRef.current = next;
      setIsTransitioning(animate);
      setTransform(next);
      if (animate) {
        transitionTimerRef.current = window.setTimeout(() => {
          setIsTransitioning(false);
          transitionTimerRef.current = null;
        }, 180);
      }
    },
    [],
  );

  const clampTransform = useCallback(
    (scale: number, x: number, y: number): PosterViewTransform => {
      const clampedScale = clamp(
        scale,
        MIN_POSTER_VIEW_ZOOM,
        MAX_POSTER_VIEW_ZOOM,
      );
      if (clampedScale <= MIN_POSTER_VIEW_ZOOM + 0.002) {
        return IDENTITY_TRANSFORM;
      }

      const viewport = viewportRef.current;
      const frame = frameRef.current;
      if (!viewport || !frame) {
        return { scale: clampedScale, x, y };
      }

      const vpRect = viewport.getBoundingClientRect();
      const frameRect = frame.getBoundingClientRect();
      if (
        vpRect.width <= 0 ||
        vpRect.height <= 0 ||
        frameRect.width <= 0 ||
        frameRect.height <= 0
      ) {
        return { scale: clampedScale, x, y };
      }

      const scaledW = frameRect.width * clampedScale;
      const scaledH = frameRect.height * clampedScale;
      const frameCenterX = frameRect.left + frameRect.width / 2;
      const frameCenterY = frameRect.top + frameRect.height / 2;
      const vpCenterX = vpRect.left + vpRect.width / 2;

      const padX = Math.min(48, vpRect.width * 0.08);
      const padTop = Math.min(36, vpRect.height * 0.06);
      const padBottom = Math.min(88, vpRect.height * 0.14);

      let clampedX: number;
      if (scaledW > vpRect.width - padX * 2) {
        const minX = vpRect.right - padX - scaledW / 2 - frameCenterX;
        const maxX = vpRect.left + padX + scaledW / 2 - frameCenterX;
        clampedX = clamp(x, Math.min(minX, maxX), Math.max(minX, maxX));
      } else {
        clampedX = vpCenterX - frameCenterX;
      }

      let clampedY: number;
      if (scaledH > vpRect.height - padTop - padBottom) {
        const minY = vpRect.bottom - padBottom - scaledH / 2 - frameCenterY;
        const maxY = vpRect.top + padTop + scaledH / 2 - frameCenterY;
        clampedY = clamp(y, Math.min(minY, maxY), Math.max(minY, maxY));
      } else {
        clampedY = 0;
      }

      return {
        scale: clampedScale,
        x: clampedX,
        y: clampedY,
      };
    },
    [viewportRef, frameRef],
  );

  const resetViewZoom = useCallback(
    (animate = false) => {
      setIsPanning(false);
      if (
        transformRef.current.scale === 1 &&
        transformRef.current.x === 0 &&
        transformRef.current.y === 0
      ) {
        return;
      }
      commitTransform(IDENTITY_TRANSFORM, animate);
    },
    [commitTransform],
  );

  // Immediately reset to 100% whenever leaving View Mode (e.g. entering Edit Map)
  useEffect(() => {
    if (!enabled) {
      resetViewZoom(false);
    }
  }, [enabled, resetViewZoom]);

  // Reset when loading a new preset
  useEffect(() => {
    resetViewZoom(false);
  }, [resetKey, resetViewZoom]);

  // Re-clamp pan offsets when poster aspect ratio or window size changes
  useEffect(() => {
    const reclamp = () => {
      const cur = transformRef.current;
      if (cur.scale <= 1) return;
      commitTransform(clampTransform(cur.scale, cur.x, cur.y), false);
    };
    reclamp();
    window.addEventListener("resize", reclamp);
    return () => window.removeEventListener("resize", reclamp);
  }, [aspectKey, clampTransform, commitTransform]);

  // Clean up transition timer on unmount
  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  // Mouse wheel / trackpad pinch zoom, pointer drag pan, touch pinch-to-zoom, and double-click reset
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !enabled) return;

    const activePointers = new Map<number, { x: number; y: number }>();
    let dragStartPointer: { x: number; y: number } | null = null;
    let dragStartTransform: PosterViewTransform | null = null;
    let pinchStartDistance = 0;
    let pinchStartMid: { x: number; y: number } | null = null;
    let pinchStartTransform: PosterViewTransform | null = null;

    const getFrameCenter = () => {
      const frame = frameRef.current;
      if (!frame) return null;
      const rect = frame.getBoundingClientRect();
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
    };

    const handleWheel = (event: WheelEvent) => {
      if (shouldIgnoreTarget(event.target)) return;
      event.preventDefault();

      const center = getFrameCenter();
      if (!center) return;

      let dy = event.deltaY;
      if (event.deltaMode === 1) {
        dy *= 16;
      } else if (event.deltaMode === 2) {
        dy *= 320;
      }
      if (!Number.isFinite(dy) || dy === 0) return;

      const sensitivity = event.ctrlKey ? 0.01 : 0.0022;
      const zoomFactor = clamp(Math.exp(-dy * sensitivity), 0.65, 1.5);

      const prev = transformRef.current;
      const nextScale = clamp(
        prev.scale * zoomFactor,
        MIN_POSTER_VIEW_ZOOM,
        MAX_POSTER_VIEW_ZOOM,
      );
      if (Math.abs(nextScale - prev.scale) < 1e-4) return;

      if (nextScale <= MIN_POSTER_VIEW_ZOOM + 0.002) {
        commitTransform(IDENTITY_TRANSFORM, false);
        return;
      }

      const mx = event.clientX - center.x;
      const my = event.clientY - center.y;
      const ratio = nextScale / prev.scale;
      const nextX = mx - (mx - prev.x) * ratio;
      const nextY = my - (my - prev.y) * ratio;

      commitTransform(clampTransform(nextScale, nextX, nextY), false);
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (shouldIgnoreTarget(event.target)) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      // For mouse, only capture & start dragging when already zoomed in (> 100%)
      if (
        event.pointerType === "mouse" &&
        transformRef.current.scale <= MIN_POSTER_VIEW_ZOOM
      ) {
        return;
      }

      activePointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });

      if (activePointers.size === 1) {
        if (transformRef.current.scale > MIN_POSTER_VIEW_ZOOM) {
          dragStartPointer = { x: event.clientX, y: event.clientY };
          dragStartTransform = transformRef.current;
          setIsPanning(true);
          try {
            viewport.setPointerCapture(event.pointerId);
          } catch {
            // Ignore capture errors on synthetic events
          }
        }
      } else if (activePointers.size === 2) {
        // Transition into two-finger pinch-to-zoom
        dragStartPointer = null;
        dragStartTransform = null;
        const pts = Array.from(activePointers.values());
        const p1 = pts[0]!;
        const p2 = pts[1]!;
        pinchStartDistance = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        pinchStartMid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
        pinchStartTransform = transformRef.current;
        setIsPanning(true);
        try {
          viewport.setPointerCapture(event.pointerId);
        } catch {
          // Ignore capture errors
        }
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!activePointers.has(event.pointerId)) return;
      activePointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });

      if (
        activePointers.size === 2 &&
        pinchStartDistance > 4 &&
        pinchStartMid &&
        pinchStartTransform
      ) {
        const center = getFrameCenter();
        if (!center) return;
        const pts = Array.from(activePointers.values());
        const p1 = pts[0]!;
        const p2 = pts[1]!;
        const currentDistance = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        const currentMid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
        const scaleRatio = currentDistance / pinchStartDistance;
        const nextScale = clamp(
          pinchStartTransform.scale * scaleRatio,
          MIN_POSTER_VIEW_ZOOM,
          MAX_POSTER_VIEW_ZOOM,
        );
        const mxStart = pinchStartMid.x - center.x;
        const myStart = pinchStartMid.y - center.y;
        const mxCur = currentMid.x - center.x;
        const myCur = currentMid.y - center.y;
        const appliedRatio = nextScale / pinchStartTransform.scale;
        const nextX =
          mxCur - (mxStart - pinchStartTransform.x) * appliedRatio;
        const nextY =
          myCur - (myStart - pinchStartTransform.y) * appliedRatio;

        commitTransform(clampTransform(nextScale, nextX, nextY), false);
        return;
      }

      if (
        activePointers.size === 1 &&
        dragStartPointer &&
        dragStartTransform
      ) {
        const dx = event.clientX - dragStartPointer.x;
        const dy = event.clientY - dragStartPointer.y;
        commitTransform(
          clampTransform(
            dragStartTransform.scale,
            dragStartTransform.x + dx,
            dragStartTransform.y + dy,
          ),
          false,
        );
      }
    };

    const handlePointerUpOrCancel = (event: PointerEvent) => {
      if (!activePointers.has(event.pointerId)) return;
      activePointers.delete(event.pointerId);
      try {
        if (viewport.hasPointerCapture(event.pointerId)) {
          viewport.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore release errors
      }

      if (activePointers.size === 1 && transformRef.current.scale > 1) {
        const remaining = Array.from(activePointers.values())[0]!;
        dragStartPointer = { x: remaining.x, y: remaining.y };
        dragStartTransform = transformRef.current;
        pinchStartDistance = 0;
        pinchStartMid = null;
        pinchStartTransform = null;
      } else if (activePointers.size === 0) {
        dragStartPointer = null;
        dragStartTransform = null;
        pinchStartDistance = 0;
        pinchStartMid = null;
        pinchStartTransform = null;
        setIsPanning(false);
      }
    };

    const handleDoubleClick = (event: MouseEvent) => {
      if (shouldIgnoreTarget(event.target)) return;
      if (event.target instanceof Element && event.target.closest(".poster-marker")) {
        return;
      }
      if (transformRef.current.scale > MIN_POSTER_VIEW_ZOOM) {
        resetViewZoom(true);
      }
    };

    viewport.addEventListener("wheel", handleWheel, { passive: false });
    viewport.addEventListener("pointerdown", handlePointerDown);
    viewport.addEventListener("pointermove", handlePointerMove);
    viewport.addEventListener("pointerup", handlePointerUpOrCancel);
    viewport.addEventListener("pointercancel", handlePointerUpOrCancel);
    viewport.addEventListener("dblclick", handleDoubleClick);

    return () => {
      viewport.removeEventListener("wheel", handleWheel);
      viewport.removeEventListener("pointerdown", handlePointerDown);
      viewport.removeEventListener("pointermove", handlePointerMove);
      viewport.removeEventListener("pointerup", handlePointerUpOrCancel);
      viewport.removeEventListener("pointercancel", handlePointerUpOrCancel);
      viewport.removeEventListener("dblclick", handleDoubleClick);
      setIsPanning(false);
    };
  }, [
    viewportRef,
    frameRef,
    enabled,
    clampTransform,
    commitTransform,
    resetViewZoom,
  ]);

  return {
    viewZoom: transform.scale,
    viewPanX: transform.x,
    viewPanY: transform.y,
    isViewZoomed: transform.scale > MIN_POSTER_VIEW_ZOOM + 0.002,
    isViewPanning: isPanning,
    isViewTransitioning: isTransitioning,
    resetViewZoom,
  };
}
