import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { CloseIcon, EyedropperIcon } from "@/shared/ui/Icons";
import {
  sampleSnapshotColor,
  type PosterSnapshot,
} from "@/features/theme/infrastructure/posterSnapshot";

const GRID_CELLS = 11; // Odd count so there is an exact center pixel
const CELL_SIZE_PX = 12;
const LOUPE_CANVAS_PX = GRID_CELLS * CELL_SIZE_PX; // 132px
const HALF_CELLS = Math.floor(GRID_CELLS / 2);

interface EyedropperOverlayProps {
  snapshot: PosterSnapshot;
  label?: string;
  onPick: (hexColor: string) => void;
  onCancel: () => void;
}

interface SampleState {
  clientX: number;
  clientY: number;
  hex: string;
  pixelX: number;
  pixelY: number;
  isTouch: boolean;
}

function getRelativeLuminance(hex: string): number {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return 0.5;
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export default function EyedropperOverlay({
  snapshot,
  label,
  onPick,
  onCancel,
}: EyedropperOverlayProps) {
  const [sample, setSample] = useState<SampleState | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isTouchDraggingRef = useRef(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    const handleResize = () => {
      onCancel();
    };

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [onCancel]);

  const drawLoupe = useCallback(
    (pixelX: number, pixelY: number, centerHex: string) => {
      const canvas = loupeCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const { width, height, data } = snapshot.imageData;
      ctx.clearRect(0, 0, LOUPE_CANVAS_PX, LOUPE_CANVAS_PX);
      ctx.imageSmoothingEnabled = false;

      // Paint 11x11 magnified pixel cells.
      for (let dy = -HALF_CELLS; dy <= HALF_CELLS; dy += 1) {
        const sy = pixelY + dy;
        for (let dx = -HALF_CELLS; dx <= HALF_CELLS; dx += 1) {
          const sx = pixelX + dx;
          const cx = (dx + HALF_CELLS) * CELL_SIZE_PX;
          const cy = (dy + HALF_CELLS) * CELL_SIZE_PX;

          if (sx >= 0 && sx < width && sy >= 0 && sy < height) {
            const offset = (sy * width + sx) * 4;
            ctx.fillStyle = `rgb(${data[offset]}, ${data[offset + 1]}, ${data[offset + 2]})`;
          } else {
            ctx.fillStyle = "#0b1620";
          }
          ctx.fillRect(cx, cy, CELL_SIZE_PX, CELL_SIZE_PX);
        }
      }

      // Draw crisp pixel grid lines.
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = 1;
      for (let i = 1; i < GRID_CELLS; i += 1) {
        const pos = i * CELL_SIZE_PX + 0.5;
        ctx.beginPath();
        ctx.moveTo(pos, 0);
        ctx.lineTo(pos, LOUPE_CANVAS_PX);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(0, pos);
        ctx.lineTo(LOUPE_CANVAS_PX, pos);
        ctx.stroke();
      }

      // Highlight the exact center sampled pixel with a high-contrast double reticle.
      const centerPos = HALF_CELLS * CELL_SIZE_PX;
      const isLightCenter = getRelativeLuminance(centerHex) > 0.55;
      ctx.strokeStyle = isLightCenter
        ? "rgba(8, 16, 24, 0.92)"
        : "rgba(255, 255, 255, 0.96)";
      ctx.lineWidth = 2;
      ctx.strokeRect(
        centerPos + 1,
        centerPos + 1,
        CELL_SIZE_PX - 2,
        CELL_SIZE_PX - 2,
      );

      ctx.strokeStyle = isLightCenter
        ? "rgba(255, 255, 255, 0.85)"
        : "rgba(8, 16, 24, 0.8)";
      ctx.lineWidth = 1;
      ctx.strokeRect(
        centerPos - 0.5,
        centerPos - 0.5,
        CELL_SIZE_PX + 1,
        CELL_SIZE_PX + 1,
      );
    },
    [snapshot],
  );

  useEffect(() => {
    if (!sample) return;
    drawLoupe(sample.pixelX, sample.pixelY, sample.hex);
  }, [sample, drawLoupe]);

  const updateSampleAt = useCallback(
    (clientX: number, clientY: number, isTouch: boolean) => {
      const hit = sampleSnapshotColor(snapshot, clientX, clientY);
      if (!hit) {
        setSample(null);
        return null;
      }
      const next: SampleState = {
        clientX,
        clientY,
        hex: hit.hex,
        pixelX: hit.pixelX,
        pixelY: hit.pixelY,
        isTouch,
      };
      setSample(next);
      return next;
    },
    [snapshot],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const isTouch = event.pointerType === "touch";
      if (isTouch && !isTouchDraggingRef.current) {
        return;
      }
      updateSampleAt(event.clientX, event.clientY, isTouch);
    },
    [updateSampleAt],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button === 2) {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.button !== 0 && event.pointerType !== "touch") {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      if (event.pointerType === "touch") {
        isTouchDraggingRef.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        updateSampleAt(event.clientX, event.clientY, true);
        return;
      }

      const hit = sampleSnapshotColor(snapshot, event.clientX, event.clientY);
      if (hit) {
        onPick(hit.hex);
      } else {
        onCancel();
      }
    },
    [snapshot, onPick, onCancel, updateSampleAt],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.pointerType !== "touch" || !isTouchDraggingRef.current) {
        return;
      }
      isTouchDraggingRef.current = false;
      const hit = sampleSnapshotColor(snapshot, event.clientX, event.clientY);
      if (hit) {
        onPick(hit.hex);
      } else {
        onCancel();
      }
    },
    [snapshot, onPick, onCancel],
  );

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      onCancel();
    },
    [onCancel],
  );

  // Position the loupe smoothly beside/above cursor while staying inside viewport.
  let loupeLeft = 0;
  let loupeTop = 0;
  if (sample) {
    const loupeWidth = LOUPE_CANVAS_PX + 12;
    const loupeHeight = LOUPE_CANVAS_PX + 48;
    const margin = 12;

    if (sample.isTouch) {
      loupeLeft = sample.clientX - loupeWidth / 2;
      loupeTop = sample.clientY - loupeHeight - 36;
    } else {
      loupeLeft = sample.clientX + 20;
      loupeTop = sample.clientY - loupeHeight / 2;
      if (loupeLeft + loupeWidth + margin > window.innerWidth) {
        loupeLeft = sample.clientX - loupeWidth - 20;
      }
    }

    loupeLeft = Math.max(
      margin,
      Math.min(window.innerWidth - loupeWidth - margin, loupeLeft),
    );
    loupeTop = Math.max(
      margin,
      Math.min(window.innerHeight - loupeHeight - margin, loupeTop),
    );
  }

  return createPortal(
    <div
      className="eyedropper-overlay"
      role="dialog"
      aria-label="Map color eyedropper"
      onPointerMove={handlePointerMove}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => {
        if (!isTouchDraggingRef.current) {
          setSample(null);
        }
      }}
      onContextMenu={handleContextMenu}
    >
      <div
        className="eyedropper-poster-outline"
        style={{
          left: `${snapshot.bounds.left}px`,
          top: `${snapshot.bounds.top}px`,
          width: `${snapshot.bounds.width}px`,
          height: `${snapshot.bounds.height}px`,
        }}
        aria-hidden="true"
      />

      <div
        className="eyedropper-hud"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <EyedropperIcon className="eyedropper-hud__icon" aria-hidden="true" />
        <span className="eyedropper-hud__text">
          {label ? `Pick ${label} from map` : "Click map to pick a color"}
        </span>
        {sample ? (
          <span className="eyedropper-hud__live">
            <span
              className="eyedropper-hud__swatch"
              style={{ backgroundColor: sample.hex }}
              aria-hidden="true"
            />
            <span className="eyedropper-hud__hex">{sample.hex}</span>
          </span>
        ) : null}
        <button
          type="button"
          className="eyedropper-hud__cancel"
          onClick={onCancel}
        >
          <CloseIcon aria-hidden="true" />
          <span>Cancel</span>
        </button>
      </div>

      {sample ? (
        <div
          className="eyedropper-loupe"
          style={{
            left: `${loupeLeft}px`,
            top: `${loupeTop}px`,
          }}
          aria-hidden="true"
        >
          <div
            className="eyedropper-loupe__lens"
            style={{ borderColor: sample.hex }}
          >
            <canvas
              ref={loupeCanvasRef}
              width={LOUPE_CANVAS_PX}
              height={LOUPE_CANVAS_PX}
              className="eyedropper-loupe__canvas"
            />
          </div>
          <div className="eyedropper-loupe__badge">
            <span
              className="eyedropper-loupe__swatch"
              style={{ backgroundColor: sample.hex }}
            />
            <span className="eyedropper-loupe__hex">{sample.hex}</span>
          </div>
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
