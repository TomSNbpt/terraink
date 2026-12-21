import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  TEXT_DIMENSION_REFERENCE_PX,
  clampTextBoxCoord,
  clampTextBoxFontSize,
  clampTextBoxRotation,
  posterTextStrokeWidthToEm,
  resolveTextBoxColor,
  resolveTextBoxDisplayText,
  resolveTextBoxFontStack,
  resolveTextBoxStrokeColor,
  type PosterTextBox,
} from "@/features/poster/domain/textBoxes";

interface PosterTextBoxesOverlayProps {
  textBoxes: PosterTextBox[];
  activeTextBoxId: string | null;
  themeTextColor: string;
  themeBgColor: string;
  onSelect: (textBoxId: string | null) => void;
  onUpdate: (textBoxId: string, changes: Partial<PosterTextBox>) => void;
  onRemove: (textBoxId: string) => void;
}

type InteractionMode =
  | {
      kind: "move";
      boxId: string;
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startX: number;
      startY: number;
      rectWidth: number;
      rectHeight: number;
      moved: boolean;
    }
  | {
      kind: "scale";
      boxId: string;
      pointerId: number;
      centerX: number;
      centerY: number;
      startDist: number;
      startFontSize: number;
    }
  | {
      kind: "rotate";
      boxId: string;
      pointerId: number;
      centerX: number;
      centerY: number;
      startPointerAngle: number;
      startRotation: number;
    };

const CENTER_SNAP_TOLERANCE = 0.012;
const CARDINAL_SNAP_DEGREES = [-180, -90, 0, 90, 180];
const CARDINAL_SNAP_TOLERANCE = 2.5;

function toCqMin(px: number): number {
  return (px / TEXT_DIMENSION_REFERENCE_PX) * 100;
}

export default function PosterTextBoxesOverlay({
  textBoxes,
  activeTextBoxId,
  themeTextColor,
  themeBgColor,
  onSelect,
  onUpdate,
  onRemove,
}: PosterTextBoxesOverlayProps) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const interactionRef = useRef<InteractionMode | null>(null);
  const inlineTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [editingTextBoxId, setEditingTextBoxId] = useState<string | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ x: boolean; y: boolean }>({
    x: false,
    y: false,
  });
  const [liveBadge, setLiveBadge] = useState<{
    boxId: string;
    label: string;
  } | null>(null);

  // Focus inline textarea when double-clicking a text box
  useEffect(() => {
    if (!editingTextBoxId) return;
    const el = inlineTextareaRef.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [editingTextBoxId]);

  // Clear inline edit if active box changes away
  useEffect(() => {
    if (editingTextBoxId && editingTextBoxId !== activeTextBoxId) {
      setEditingTextBoxId(null);
    }
  }, [activeTextBoxId, editingTextBoxId]);

  // Click outside text boxes (on the map/preview) deselects, while keeping selection
  // active when interacting with the sidebar controls or color pickers.
  useEffect(() => {
    if (!activeTextBoxId) return;

    const handleWindowPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest(".poster-textbox") ||
        target.closest(".desktop-settings-slide") ||
        target.closest(".desktop-left-panel") ||
        target.closest(".mobile-drawer-sheet") ||
        target.closest(".color-picker-panel") ||
        target.closest(".theme-color-picker") ||
        target.closest(".eyedropper-banner")
      ) {
        return;
      }
      setEditingTextBoxId(null);
      onSelect(null);
    };

    window.addEventListener("pointerdown", handleWindowPointerDown, true);
    return () =>
      window.removeEventListener("pointerdown", handleWindowPointerDown, true);
  }, [activeTextBoxId, onSelect]);

  // Keyboard shortcuts when a text box is selected (Escape, Arrow nudge, Delete)
  useEffect(() => {
    if (!activeTextBoxId) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isFormControl =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (event.key === "Escape") {
        if (editingTextBoxId) {
          event.preventDefault();
          setEditingTextBoxId(null);
          return;
        }
        if (!isFormControl) {
          event.preventDefault();
          onSelect(null);
        }
        return;
      }

      if (isFormControl || editingTextBoxId) return;

      const activeBox = textBoxes.find((b) => b.id === activeTextBoxId);
      if (!activeBox) return;

      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        onRemove(activeBox.id);
        return;
      }

      const step = event.shiftKey ? 0.02 : 0.005;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onUpdate(activeBox.id, { x: clampTextBoxCoord(activeBox.x - step) });
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        onUpdate(activeBox.id, { x: clampTextBoxCoord(activeBox.x + step) });
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        onUpdate(activeBox.id, { y: clampTextBoxCoord(activeBox.y - step) });
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        onUpdate(activeBox.id, { y: clampTextBoxCoord(activeBox.y + step) });
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeTextBoxId,
    editingTextBoxId,
    onRemove,
    onSelect,
    onUpdate,
    textBoxes,
  ]);

  // Global pointer move / up while dragging, scaling, or rotating
  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const interaction = interactionRef.current;
      if (!interaction || event.pointerId !== interaction.pointerId) return;

      if (interaction.kind === "move") {
        const dx = event.clientX - interaction.startClientX;
        const dy = event.clientY - interaction.startClientY;
        if (!interaction.moved && Math.hypot(dx, dy) < 2) {
          return;
        }
        interaction.moved = true;

        let nextX = clampTextBoxCoord(
          interaction.startX + dx / Math.max(1, interaction.rectWidth),
        );
        let nextY = clampTextBoxCoord(
          interaction.startY + dy / Math.max(1, interaction.rectHeight),
        );

        let snappedX = false;
        let snappedY = false;
        if (!event.altKey) {
          if (Math.abs(nextX - 0.5) <= CENTER_SNAP_TOLERANCE) {
            nextX = 0.5;
            snappedX = true;
          }
          if (Math.abs(nextY - 0.5) <= CENTER_SNAP_TOLERANCE) {
            nextY = 0.5;
            snappedY = true;
          }
        }
        setSnapGuides({ x: snappedX, y: snappedY });
        onUpdate(interaction.boxId, { x: nextX, y: nextY });
        return;
      }

      if (interaction.kind === "scale") {
        const currentDist = Math.hypot(
          event.clientX - interaction.centerX,
          event.clientY - interaction.centerY,
        );
        const ratio = currentDist / Math.max(10, interaction.startDist);
        const nextFontSize = clampTextBoxFontSize(
          interaction.startFontSize * ratio,
        );
        setLiveBadge({
          boxId: interaction.boxId,
          label: `${nextFontSize}px`,
        });
        onUpdate(interaction.boxId, { fontSize: nextFontSize });
        return;
      }

      if (interaction.kind === "rotate") {
        const currentAngle =
          (Math.atan2(
            event.clientY - interaction.centerY,
            event.clientX - interaction.centerX,
          ) *
            180) /
          Math.PI;
        let nextRotation = clampTextBoxRotation(
          interaction.startRotation +
            (currentAngle - interaction.startPointerAngle),
        );

        if (event.shiftKey) {
          nextRotation = clampTextBoxRotation(Math.round(nextRotation / 15) * 15);
        } else {
          for (const cardinal of CARDINAL_SNAP_DEGREES) {
            if (Math.abs(nextRotation - cardinal) <= CARDINAL_SNAP_TOLERANCE) {
              nextRotation = cardinal === -180 ? 180 : cardinal;
              break;
            }
          }
        }
        setLiveBadge({
          boxId: interaction.boxId,
          label: `${Math.round(nextRotation)}°`,
        });
        onUpdate(interaction.boxId, { rotation: nextRotation });
      }
    };

    const handlePointerUp = (event: PointerEvent) => {
      const interaction = interactionRef.current;
      if (!interaction || event.pointerId !== interaction.pointerId) return;
      interactionRef.current = null;
      setSnapGuides({ x: false, y: false });
      setLiveBadge(null);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [onUpdate]);

  const startMove = useCallback(
    (box: PosterTextBox, event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      if (editingTextBoxId === box.id) return;
      event.stopPropagation();
      event.preventDefault();

      onSelect(box.id);
      const rect = overlayRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;

      interactionRef.current = {
        kind: "move",
        boxId: box.id,
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startX: box.x,
        startY: box.y,
        rectWidth: rect.width,
        rectHeight: rect.height,
        moved: false,
      };
    },
    [editingTextBoxId, onSelect],
  );

  const startScale = useCallback(
    (box: PosterTextBox, event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();

      const rect = overlayRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const centerX = rect.left + box.x * rect.width;
      const centerY = rect.top + box.y * rect.height;
      const startDist = Math.max(
        10,
        Math.hypot(event.clientX - centerX, event.clientY - centerY),
      );

      interactionRef.current = {
        kind: "scale",
        boxId: box.id,
        pointerId: event.pointerId,
        centerX,
        centerY,
        startDist,
        startFontSize: box.fontSize,
      };
    },
    [],
  );

  const startRotate = useCallback(
    (box: PosterTextBox, event: ReactPointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();

      const rect = overlayRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const centerX = rect.left + box.x * rect.width;
      const centerY = rect.top + box.y * rect.height;
      const startPointerAngle =
        (Math.atan2(event.clientY - centerY, event.clientX - centerX) * 180) /
        Math.PI;

      interactionRef.current = {
        kind: "rotate",
        boxId: box.id,
        pointerId: event.pointerId,
        centerX,
        centerY,
        startPointerAngle,
        startRotation: box.rotation,
      };
    },
    [],
  );

  const visibleBoxes = textBoxes.filter((box) => box.visible);

  return (
    <div ref={overlayRef} className="poster-textboxes-overlay">
      {snapGuides.x ? (
        <div
          className="poster-textbox-snap-guide poster-textbox-snap-guide--x"
          aria-hidden="true"
        />
      ) : null}
      {snapGuides.y ? (
        <div
          className="poster-textbox-snap-guide poster-textbox-snap-guide--y"
          aria-hidden="true"
        />
      ) : null}

      {visibleBoxes.map((box) => {
        const isSelected = box.id === activeTextBoxId;
        const isInlineEditing = box.id === editingTextBoxId;
        const displayText = resolveTextBoxDisplayText(box);
        const fontStack = resolveTextBoxFontStack(box.fontFamily, '"');
        const resolvedColor = resolveTextBoxColor(box.color, themeTextColor);
        const strokeEm = box.strokeEnabled
          ? posterTextStrokeWidthToEm(box.strokeWidth)
          : 0;
        const resolvedStrokeColor = box.strokeEnabled
          ? resolveTextBoxStrokeColor(box.strokeColor, themeBgColor)
          : "";

        const textStyle: CSSProperties = {
          fontFamily: fontStack,
          fontSize: `${toCqMin(box.fontSize)}cqmin`,
          fontWeight: box.fontWeight,
          lineHeight: box.lineHeight,
          letterSpacing: `${box.letterSpacing}em`,
          textAlign: box.align,
          color: resolvedColor,
          opacity: box.opacity,
          ...(box.strokeEnabled
            ? {
                WebkitTextStroke: `${strokeEm}em ${resolvedStrokeColor}`,
                paintOrder: "stroke fill",
              }
            : {}),
        };

        const lines = (displayText || " ").split(/\r?\n/);
        const maxLineChars = Math.max(
          4,
          ...lines.map((line) => line.length),
        );

        return (
          <div
            key={box.id}
            className={`poster-textbox${isSelected ? " is-selected" : ""}${isInlineEditing ? " is-inline-editing" : ""}`}
            style={{
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              transform: `translate(-50%, -50%) rotate(${box.rotation}deg)`,
            }}
            onPointerDown={(event) => startMove(box, event)}
            onDoubleClick={(event) => {
              event.stopPropagation();
              onSelect(box.id);
              setEditingTextBoxId(box.id);
            }}
            role="group"
            aria-label={`Text box: ${displayText.trim() || "Empty text box"}`}
          >
            {isInlineEditing ? (
              <textarea
                ref={inlineTextareaRef}
                className="poster-textbox__inline-editor"
                style={{
                  ...textStyle,
                  textTransform: box.uppercase ? "uppercase" : "none",
                }}
                rows={Math.max(1, lines.length)}
                cols={Math.min(48, maxLineChars + 2)}
                value={box.text}
                onChange={(event) =>
                  onUpdate(box.id, { text: event.target.value })
                }
                onBlur={() => setEditingTextBoxId(null)}
                onPointerDown={(event) => event.stopPropagation()}
                aria-label="Edit text box content"
              />
            ) : (
              <div className="poster-textbox__content" style={textStyle}>
                {displayText || (isSelected ? "Double-click to type" : "")}
              </div>
            )}

            {isSelected && !isInlineEditing ? (
              <>
                <div className="poster-textbox__frame" aria-hidden="true" />
                <div
                  className="poster-textbox__rotate-stem"
                  aria-hidden="true"
                />
                <button
                  type="button"
                  className="poster-textbox__rotate-handle"
                  title="Drag to rotate (hold Shift for 15° steps)"
                  aria-label="Rotate text box"
                  onPointerDown={(event) => startRotate(box, event)}
                >
                  <svg viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                      d="M13 8a5 5 0 1 1-1.46-3.54"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                    <path
                      d="M13 2.75v2.75h-2.75"
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                  <button
                    key={corner}
                    type="button"
                    className={`poster-textbox__scale-handle poster-textbox__scale-handle--${corner}`}
                    title="Drag corner to scale font size"
                    aria-label={`Scale text box from ${corner} corner`}
                    onPointerDown={(event) => startScale(box, event)}
                  />
                ))}
                {liveBadge && liveBadge.boxId === box.id ? (
                  <span
                    className="poster-textbox__badge"
                    style={{
                      transform: `translate(-50%, 0) rotate(${-box.rotation}deg)`,
                    }}
                  >
                    {liveBadge.label}
                  </span>
                ) : null}
              </>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
