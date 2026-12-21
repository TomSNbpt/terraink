import L from 'leaflet';
import type { OverlayTransform } from '../types/studio';
import { metersPerDegreeLat, metersPerDegreeLng } from './geo';

export interface RotatableOverlayOptions {
  dataUrl: string;
  transform: OverlayTransform;
  opacity: number; // 0..1
  interactive: boolean;
  selected: boolean;
  onTransformChange?: (next: OverlayTransform) => void;
  onSelect?: () => void;
}

/**
 * Custom Leaflet Layer supporting arbitrary rotation (-180..180 deg),
 * metric scaling, opacity, lockable pointer-events, and interactive
 * drag / corner-scale / rotation handles when in Adjust Overlay mode.
 */
export class RotatableImageOverlay extends L.Layer {
  private _container: HTMLDivElement | null = null;
  private _img: HTMLImageElement | null = null;
  private _handlesContainer: HTMLDivElement | null = null;
  private _opts: RotatableOverlayOptions;
  private _mapRef: L.Map | null = null;
  private _dragMode: 'none' | 'move' | 'scale' | 'rotate' = 'none';
  private _dragStartMouse = { x: 0, y: 0 };
  private _dragStartTransform: OverlayTransform | null = null;
  private _dragStartRadiusPx = 1;

  constructor(opts: RotatableOverlayOptions) {
    super();
    this._opts = { ...opts, transform: { ...opts.transform } };
  }

  onAdd(map: L.Map): this {
    this._mapRef = map;

    const container = L.DomUtil.create('div', 'mgs-rotatable-overlay');
    container.style.position = 'absolute';
    container.style.transformOrigin = 'center center';
    container.style.userSelect = 'none';
    container.style.willChange = 'transform';

    const img = document.createElement('img');
    img.src = this._opts.dataUrl;
    img.draggable = false;
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.display = 'block';
    img.style.pointerEvents = 'none';
    container.appendChild(img);

    const handles = document.createElement('div');
    handles.style.position = 'absolute';
    handles.style.inset = '0';
    handles.style.pointerEvents = 'none';
    this._buildHandles(handles);
    container.appendChild(handles);

    this._container = container;
    this._img = img;
    this._handlesContainer = handles;

    this._applyInteractivity();
    this._attachDragListeners(container);

    const pane = map.getPanes().overlayPane;
    pane.appendChild(container);

    map.on('viewreset zoom move zoomend', this._updatePosition, this);
    this._updatePosition();
    return this;
  }

  onRemove(map: L.Map): this {
    map.off('viewreset zoom move zoomend', this._updatePosition, this);
    window.removeEventListener('pointermove', this._onWindowPointerMove);
    window.removeEventListener('pointerup', this._onWindowPointerUp);
    if (this._container && this._container.parentNode) {
      this._container.parentNode.removeChild(this._container);
    }
    this._container = null;
    this._img = null;
    this._handlesContainer = null;
    this._mapRef = null;
    return this;
  }

  updateOptions(next: Partial<RotatableOverlayOptions>): void {
    this._opts = {
      ...this._opts,
      ...next,
      transform: next.transform ? { ...next.transform } : this._opts.transform,
    };
    if (this._img && next.dataUrl && this._img.src !== next.dataUrl) {
      this._img.src = next.dataUrl;
    }
    this._applyInteractivity();
    this._updatePosition();
  }

  private _buildHandles(handles: HTMLDivElement): void {
    // Dashed border frame
    handles.style.border = '2px dashed #1d4ed8';
    handles.style.boxShadow = '0 0 0 1px rgba(255,255,255,0.85)';

    const corners: Array<{ pos: string; cursor: string }> = [
      { pos: 'top:-7px;left:-7px;', cursor: 'nwse-resize' },
      { pos: 'top:-7px;right:-7px;', cursor: 'nesw-resize' },
      { pos: 'bottom:-7px;right:-7px;', cursor: 'nwse-resize' },
      { pos: 'bottom:-7px;left:-7px;', cursor: 'nesw-resize' },
    ];

    for (const c of corners) {
      const dot = document.createElement('div');
      dot.dataset.handle = 'scale';
      dot.style.cssText = `position:absolute;${c.pos}width:14px;height:14px;border-radius:3px;background:#ffffff;border:2px solid #1d4ed8;box-shadow:0 1px 3px rgba(15,23,42,0.3);cursor:${c.cursor};pointer-events:auto;`;
      handles.appendChild(dot);
    }

    // Rotation stem + knob at top center
    const stem = document.createElement('div');
    stem.style.cssText =
      'position:absolute;top:-28px;left:50%;width:2px;height:26px;margin-left:-1px;background:#1d4ed8;pointer-events:none;';
    handles.appendChild(stem);

    const rotKnob = document.createElement('div');
    rotKnob.dataset.handle = 'rotate';
    rotKnob.title = 'Drag to rotate overlay';
    rotKnob.style.cssText =
      'position:absolute;top:-38px;left:50%;width:16px;height:16px;margin-left:-8px;border-radius:9999px;background:#1d4ed8;border:2px solid #ffffff;box-shadow:0 1px 4px rgba(15,23,42,0.35);cursor:grab;pointer-events:auto;';
    handles.appendChild(rotKnob);
  }

  private _applyInteractivity(): void {
    if (!this._container || !this._handlesContainer || !this._img) return;
    this._img.style.opacity = String(Math.max(0, Math.min(1, this._opts.opacity)));

    if (this._opts.interactive) {
      this._container.style.pointerEvents = 'auto';
      this._container.style.cursor = 'move';
      this._container.style.zIndex = this._opts.selected ? '450' : '410';
    } else {
      this._container.style.pointerEvents = 'none';
      this._container.style.cursor = 'default';
      this._container.style.zIndex = '400';
    }

    this._handlesContainer.style.display =
      this._opts.interactive && this._opts.selected ? 'block' : 'none';
  }

  private _getPxPerMeter(): number {
    if (!this._mapRef) return 1;
    const { centerLat, centerLng } = this._opts.transform;
    const deltaLat = 0.01;
    const p1 = this._mapRef.latLngToLayerPoint([centerLat, centerLng]);
    const p2 = this._mapRef.latLngToLayerPoint([centerLat + deltaLat, centerLng]);
    const distPx = Math.abs(p1.y - p2.y);
    return Math.max(1e-6, distPx / (deltaLat * metersPerDegreeLat()));
  }

  private _updatePosition(): void {
    if (!this._mapRef || !this._container) return;
    const t = this._opts.transform;
    const centerPt = this._mapRef.latLngToLayerPoint([t.centerLat, t.centerLng]);
    const pxPerMeter = this._getPxPerMeter();

    const wPx = Math.max(12, t.widthMeters * pxPerMeter);
    const hPx = Math.max(12, t.heightMeters * pxPerMeter);

    this._container.style.width = `${wPx}px`;
    this._container.style.height = `${hPx}px`;
    this._container.style.left = `${centerPt.x - wPx / 2}px`;
    this._container.style.top = `${centerPt.y - hPx / 2}px`;
    this._container.style.transform = `rotate(${t.rotationDeg}deg)`;
  }

  private _attachDragListeners(container: HTMLDivElement): void {
    container.addEventListener('pointerdown', (e: PointerEvent) => {
      if (!this._opts.interactive || !this._mapRef) return;
      if (e.button !== 0) return;

      e.stopPropagation();
      e.preventDefault();
      this._opts.onSelect?.();

      const target = e.target as HTMLElement | null;
      const handleType = target?.dataset?.handle;

      this._dragStartMouse = { x: e.clientX, y: e.clientY };
      this._dragStartTransform = { ...this._opts.transform };

      if (handleType === 'scale') {
        this._dragMode = 'scale';
        const centerScreen = this._getCenterClientCoords();
        this._dragStartRadiusPx = Math.max(
          10,
          Math.hypot(e.clientX - centerScreen.x, e.clientY - centerScreen.y)
        );
      } else if (handleType === 'rotate') {
        this._dragMode = 'rotate';
      } else {
        this._dragMode = 'move';
      }

      this._mapRef.dragging.disable();
      window.addEventListener('pointermove', this._onWindowPointerMove);
      window.addEventListener('pointerup', this._onWindowPointerUp);
    });
  }

  private _getCenterClientCoords(): { x: number; y: number } {
    if (!this._mapRef) return { x: 0, y: 0 };
    const rect = this._mapRef.getContainer().getBoundingClientRect();
    const pt = this._mapRef.latLngToContainerPoint([
      this._opts.transform.centerLat,
      this._opts.transform.centerLng,
    ]);
    return { x: rect.left + pt.x, y: rect.top + pt.y };
  }

  private _onWindowPointerMove = (e: PointerEvent): void => {
    if (this._dragMode === 'none' || !this._dragStartTransform || !this._mapRef) return;

    const start = this._dragStartTransform;
    const pxPerMeter = this._getPxPerMeter();

    if (this._dragMode === 'move') {
      const dxPx = e.clientX - this._dragStartMouse.x;
      const dyPx = e.clientY - this._dragStartMouse.y;
      const dxMeters = dxPx / pxPerMeter;
      const dyMeters = -dyPx / pxPerMeter;

      const next: OverlayTransform = {
        ...start,
        centerLat: start.centerLat + dyMeters / metersPerDegreeLat(),
        centerLng: start.centerLng + dxMeters / metersPerDegreeLng(start.centerLat),
      };
      this._opts.transform = next;
      this._updatePosition();
      this._opts.onTransformChange?.(next);
    } else if (this._dragMode === 'scale') {
      const centerScreen = this._getCenterClientCoords();
      const currRadius = Math.max(
        10,
        Math.hypot(e.clientX - centerScreen.x, e.clientY - centerScreen.y)
      );
      const ratio = Math.max(0.1, Math.min(10, currRadius / this._dragStartRadiusPx));
      const next: OverlayTransform = {
        ...start,
        widthMeters: Math.max(80, start.widthMeters * ratio),
        heightMeters: Math.max(80, start.heightMeters * ratio),
      };
      this._opts.transform = next;
      this._updatePosition();
      this._opts.onTransformChange?.(next);
    } else if (this._dragMode === 'rotate') {
      const centerScreen = this._getCenterClientCoords();
      // Straight up is -90 deg in screen coordinates (+y down)
      const angleRad = Math.atan2(e.clientY - centerScreen.y, e.clientX - centerScreen.x);
      let deg = (angleRad * 180) / Math.PI + 90;
      while (deg > 180) deg -= 360;
      while (deg < -180) deg += 360;
      const next: OverlayTransform = {
        ...start,
        rotationDeg: Math.round(deg * 2) / 2,
      };
      this._opts.transform = next;
      this._updatePosition();
      this._opts.onTransformChange?.(next);
    }
  };

  private _onWindowPointerUp = (): void => {
    this._dragMode = 'none';
    this._dragStartTransform = null;
    if (this._mapRef) {
      this._mapRef.dragging.enable();
    }
    window.removeEventListener('pointermove', this._onWindowPointerMove);
    window.removeEventListener('pointerup', this._onWindowPointerUp);
  };
}
