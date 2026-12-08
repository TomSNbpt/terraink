import {
  ChevronUpIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsUpIcon,
  ChevronsDownIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
} from "@/shared/ui/Icons";
import { MAP_MAX_PITCH } from "@/features/map/infrastructure/constants";

export type OrientationPadPlacement = "right" | "left" | "overlay";

export interface MapOrientationPadProps {
  /** Current MapLibre camera bearing in degrees. */
  bearing: number;
  /** Current MapLibre camera pitch (tilt) in degrees (0..MAP_MAX_PITCH). */
  pitch: number;
  /** Placement relative to the poster viewing portal. */
  placement: OrientationPadPlacement;
  /** Rotate map clockwise (+deg) or counter-clockwise (-deg) on screen. */
  onRotate: (clockwiseDeltaDeg: number) => void;
  /** Adjust 3D tilt (+deg tilts toward horizon, -deg flattens toward top-down). */
  onTilt: (pitchDeltaDeg: number) => void;
  /** Reset both rotation and tilt smoothly to 0°. */
  onReset: () => void;
}

const TILT_SMALL_STEP_DEG = 1;
const TILT_LARGE_STEP_DEG = 5;
const ROTATE_SMALL_STEP_DEG = 1;
const ROTATE_LARGE_STEP_DEG = 15;

function formatClockwiseRotation(bearing: number): number {
  // In MapLibre, negative bearing corresponds to clockwise map rotation on screen.
  const cw = ((((-bearing + 180) % 360) + 360) % 360) - 180;
  const rounded = Math.round(cw);
  return Object.is(rounded, -0) || rounded === -180 ? (rounded === -180 ? 180 : 0) : rounded;
}

function formatTilt(pitch: number): number {
  const clamped = Math.max(0, Math.min(MAP_MAX_PITCH, pitch));
  const rounded = Math.round(clamped);
  return Object.is(rounded, -0) ? 0 : rounded;
}

export default function MapOrientationPad({
  bearing,
  pitch,
  placement,
  onRotate,
  onTilt,
  onReset,
}: MapOrientationPadProps) {
  const displayRotation = formatClockwiseRotation(bearing);
  const displayTilt = formatTilt(pitch);
  const isAtZero = displayRotation === 0 && displayTilt === 0;
  const isAtMaxTilt = pitch >= MAP_MAX_PITCH - 0.05;
  const isAtMinTilt = pitch <= 0.05;

  return (
    <div
      className={`map-orientation-pad map-orientation-pad--${placement}`}
      role="group"
      aria-label="Map tilt and rotation controls"
    >
      <div className="map-orientation-grid">
        {/* Row 1: Outer Top — Tilt Up +5° */}
        <button
          type="button"
          className="map-dpad-btn map-dpad-btn--outer map-dpad-pos-top-outer"
          onClick={() => onTilt(TILT_LARGE_STEP_DEG)}
          disabled={isAtMaxTilt}
          title={`Tilt up +${TILT_LARGE_STEP_DEG}° (more 3D)`}
          aria-label={`Tilt up ${TILT_LARGE_STEP_DEG} degrees`}
        >
          <ChevronsUpIcon />
        </button>

        {/* Row 2: Inner Top — Tilt Up +1° */}
        <button
          type="button"
          className="map-dpad-btn map-dpad-btn--inner map-dpad-pos-top-inner"
          onClick={() => onTilt(TILT_SMALL_STEP_DEG)}
          disabled={isAtMaxTilt}
          title={`Tilt up +${TILT_SMALL_STEP_DEG}° (more 3D)`}
          aria-label={`Tilt up ${TILT_SMALL_STEP_DEG} degree`}
        >
          <ChevronUpIcon />
        </button>

        {/* Row 3 Left Outer: Rotate Left 15° */}
        <button
          type="button"
          className="map-dpad-btn map-dpad-btn--outer map-dpad-pos-left-outer"
          onClick={() => onRotate(-ROTATE_LARGE_STEP_DEG)}
          title={`Rotate left ${ROTATE_LARGE_STEP_DEG}°`}
          aria-label={`Rotate left ${ROTATE_LARGE_STEP_DEG} degrees`}
        >
          <ChevronsLeftIcon />
        </button>

        {/* Row 3 Left Inner: Rotate Left 1° */}
        <button
          type="button"
          className="map-dpad-btn map-dpad-btn--inner map-dpad-pos-left-inner"
          onClick={() => onRotate(-ROTATE_SMALL_STEP_DEG)}
          title={`Rotate left ${ROTATE_SMALL_STEP_DEG}°`}
          aria-label={`Rotate left ${ROTATE_SMALL_STEP_DEG} degree`}
        >
          <ChevronLeftIcon />
        </button>

        {/* Row 3 Center: Reset to 0° button + Live Angle Readout */}
        <button
          type="button"
          className={`map-dpad-center${!isAtZero ? " is-modified" : ""}`}
          onClick={onReset}
          title={
            isAtZero
              ? "Rotation 0° · Tilt 0°"
              : `Reset rotation (${displayRotation}°) and tilt (${displayTilt}°) to 0°`
          }
          aria-label={`Reset rotation (${displayRotation} degrees) and tilt (${displayTilt} degrees) to 0`}
        >
          <span className="map-dpad-readout-row" title="Rotation angle">
            <span className="map-dpad-readout-key">R</span>
            <span className="map-dpad-readout-val">{displayRotation}&deg;</span>
          </span>
          <span className="map-dpad-readout-row" title="Tilt angle">
            <span className="map-dpad-readout-key">T</span>
            <span className="map-dpad-readout-val">{displayTilt}&deg;</span>
          </span>
        </button>

        {/* Row 3 Right Inner: Rotate Right 1° */}
        <button
          type="button"
          className="map-dpad-btn map-dpad-btn--inner map-dpad-pos-right-inner"
          onClick={() => onRotate(ROTATE_SMALL_STEP_DEG)}
          title={`Rotate right ${ROTATE_SMALL_STEP_DEG}°`}
          aria-label={`Rotate right ${ROTATE_SMALL_STEP_DEG} degree`}
        >
          <ChevronRightIcon />
        </button>

        {/* Row 3 Right Outer: Rotate Right 15° */}
        <button
          type="button"
          className="map-dpad-btn map-dpad-btn--outer map-dpad-pos-right-outer"
          onClick={() => onRotate(ROTATE_LARGE_STEP_DEG)}
          title={`Rotate right ${ROTATE_LARGE_STEP_DEG}°`}
          aria-label={`Rotate right ${ROTATE_LARGE_STEP_DEG} degrees`}
        >
          <ChevronsRightIcon />
        </button>

        {/* Row 4: Inner Bottom — Tilt Down -1° */}
        <button
          type="button"
          className="map-dpad-btn map-dpad-btn--inner map-dpad-pos-bottom-inner"
          onClick={() => onTilt(-TILT_SMALL_STEP_DEG)}
          disabled={isAtMinTilt}
          title={`Tilt down -${TILT_SMALL_STEP_DEG}° (flatter)`}
          aria-label={`Tilt down ${TILT_SMALL_STEP_DEG} degree`}
        >
          <ChevronDownIcon />
        </button>

        {/* Row 5: Outer Bottom — Tilt Down -5° */}
        <button
          type="button"
          className="map-dpad-btn map-dpad-btn--outer map-dpad-pos-bottom-outer"
          onClick={() => onTilt(-TILT_LARGE_STEP_DEG)}
          disabled={isAtMinTilt}
          title={`Tilt down -${TILT_LARGE_STEP_DEG}° (flatter)`}
          aria-label={`Tilt down ${TILT_LARGE_STEP_DEG} degrees`}
        >
          <ChevronsDownIcon />
        </button>
      </div>
    </div>
  );
}
