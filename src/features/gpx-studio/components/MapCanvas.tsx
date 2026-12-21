import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertTriangle,
  Crosshair,
  FileImage,
  FileText,
  Hand,
  Loader2,
  MapPinPlus,
  Move,
  Pencil,
  Route,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ApiNotice,
  ControlWaypoint,
  LatLng,
  MapMode,
  MessyGpxLayer,
  OverlayTransform,
  RasterOverlayLayer,
  ReferenceLayer,
  RouteSegment,
  RoutingProfile,
  TwoPointAlignState,
  TwoPointAlignStep,
} from '../types/studio';
import {
  imageRelativeToLatLng,
  interpolateDistanceMarkers,
  overlayBoundsFromTransform,
} from '../lib/geo';
import {
  preloadStreetWaysForBounds,
  snapPointToCachedStreetSync,
} from '../lib/streetGraph';
import { RotatableImageOverlay } from '../lib/rotatableOverlay';
import { TwoPointAlignPanel } from './TwoPointAlignPanel';

interface MapCanvasProps {
  mode: MapMode;
  onModeChange: (mode: MapMode) => void;
  routingProfile: RoutingProfile;
  appendWaypoints: boolean;
  onToggleAppendWaypoints: () => void;
  osmVisible: boolean;
  osmOpacity: number;
  cleanCourseVisible: boolean;
  cleanCourseOpacity: number;
  cleanCourseLocked: boolean;
  waypoints: ControlWaypoint[];
  segments: RouteSegment[];
  simplifiedPoints: LatLng[];
  elevationValues: Array<number | null>;
  showSimplifiedVertices: boolean;
  distanceMarkers: 'none' | 'miles' | 'km';
  referenceLayers: ReferenceLayer[];
  selectedOverlayId: string | null;
  onSelectOverlay: (id: string | null) => void;
  onUpdateOverlayTransform: (id: string, transform: OverlayTransform) => void;
  onAppendWaypoint: (pt: LatLng) => void;
  onMoveWaypoint: (id: string, pt: LatLng) => void;
  onInsertWaypointOnSegment: (segmentIndex: number, pt: LatLng) => void;
  onToggleSegmentMode: (segmentIndex: number) => void;
  onDeleteWaypoint: (id: string) => void;
  onMarkOutAndBackFromWaypoint: (id: string) => void;
  twoPointAlign: TwoPointAlignState | null;
  onTwoPointMapClick: (pt: LatLng) => void;
  onDragAlignPin: (slot: Exclude<TwoPointAlignStep, 'ready'>, pt: LatLng) => void;
  onSelectAlignStep: (step: TwoPointAlignStep) => void;
  onChangeAlignDimOverride: (mode: 'auto' | 'dim' | 'full') => void;
  onStepBackTwoPointAlign: () => void;
  onResetTwoPointAlign: () => void;
  onApplyTwoPointAlign: () => void;
  onCancelTwoPointAlign: () => void;
  fitRequest: { id: number; bounds: L.LatLngBoundsExpression } | null;
  onMapReady: (map: L.Map) => void;
  apiBusyText: string | null;
  apiNotice: ApiNotice | null;
  onDismissNotice: () => void;
  showEmptyHelper: boolean;
  onDismissEmptyHelper: () => void;
  onTriggerUploadGpx: () => void;
  onTriggerUploadImage: () => void;
  onTriggerUploadPdf: () => void;
  onStartDrawing: () => void;
}

interface PinContextMenu {
  waypointId: string;
  waypointIndex: number;
  x: number;
  y: number;
}

function createWaypointIcon(wp: ControlWaypoint, index: number, total: number): L.DivIcon {
  const isStart = index === 0;
  const isFinish = index === total - 1 && total > 1;
  const isTurnaround = wp.kind === 'turnaround' && !isStart && !isFinish;

  let fill = '#0f172a';
  let label = String(index + 1);
  let size = 24;

  if (isStart) {
    fill = '#059669';
    label = 'S';
    size = 28;
  } else if (isFinish) {
    fill = '#e11d48';
    label = 'F';
    size = 28;
  } else if (isTurnaround) {
    fill = '#d97706';
    label = 'U';
    size = 26;
  }

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="filter:drop-shadow(0 2px 3px rgba(15,23,42,0.35));">
      <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 2}" fill="${fill}" stroke="#ffffff" stroke-width="2.5" />
      <text x="50%" y="53%" dominant-baseline="middle" text-anchor="middle" fill="#ffffff" font-family="IBM Plex Mono, monospace" font-size="${size > 24 ? 12 : 10}" font-weight="600">${label}</text>
    </svg>
  `;

  return L.divIcon({
    className: 'gpx-pin-icon',
    html: svg,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function createAlignPinIcon(letter: 'A' | 'B', kind: 'osm' | 'img'): L.DivIcon {
  const color = letter === 'A' ? '#059669' : '#e11d48';
  const text = kind === 'osm' ? letter : `${letter}′`;
  const style =
    kind === 'osm'
      ? `background:${color};border:2.5px solid #fff;color:#fff;`
      : `background:#ffffff;border:2.5px solid ${color};color:${color};`;
  return L.divIcon({
    className: 'gpx-pin-icon',
    html: `<div style="width:26px;height:26px;border-radius:9999px;${style}font-family:'IBM Plex Mono',monospace;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(15,23,42,0.35);">${text}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

export const MapCanvas: React.FC<MapCanvasProps> = ({
  mode,
  onModeChange,
  routingProfile,
  appendWaypoints,
  onToggleAppendWaypoints,
  osmVisible,
  osmOpacity,
  cleanCourseVisible,
  cleanCourseOpacity,
  cleanCourseLocked,
  waypoints,
  segments,
  simplifiedPoints,
  elevationValues,
  showSimplifiedVertices,
  distanceMarkers,
  referenceLayers,
  selectedOverlayId,
  onSelectOverlay,
  onUpdateOverlayTransform,
  onAppendWaypoint,
  onMoveWaypoint,
  onInsertWaypointOnSegment,
  onToggleSegmentMode,
  onDeleteWaypoint,
  onMarkOutAndBackFromWaypoint,
  twoPointAlign,
  onTwoPointMapClick,
  onDragAlignPin,
  onSelectAlignStep,
  onChangeAlignDimOverride,
  onStepBackTwoPointAlign,
  onResetTwoPointAlign,
  onApplyTwoPointAlign,
  onCancelTwoPointAlign,
  fitRequest,
  onMapReady,
  apiBusyText,
  apiNotice,
  onDismissNotice,
  showEmptyHelper,
  onDismissEmptyHelper,
  onTriggerUploadGpx,
  onTriggerUploadImage,
  onTriggerUploadPdf,
  onStartDrawing,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const osmTileRef = useRef<L.TileLayer | null>(null);
  const gpxGroupRef = useRef<L.LayerGroup | null>(null);
  const courseGroupRef = useRef<L.LayerGroup | null>(null);
  const vertexGroupRef = useRef<L.LayerGroup | null>(null);
  const markerGroupRef = useRef<L.LayerGroup | null>(null);
  const alignPinGroupRef = useRef<L.LayerGroup | null>(null);
  const snapPreviewGroupRef = useRef<L.LayerGroup | null>(null);
  const rasterInstancesRef = useRef<Map<string, RotatableImageOverlay>>(new Map());
  const isDraggingPinRef = useRef(false);

  const [cursorCoords, setCursorCoords] = useState<LatLng | null>(null);
  const [pinMenu, setPinMenu] = useState<PinContextMenu | null>(null);

  const updateMagneticSnapPreview = (cursorPt: LatLng | null, maxMeters = 52) => {
    const group = snapPreviewGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!cursorPt) return;

    const snap = snapPointToCachedStreetSync(cursorPt, maxMeters);
    if (!snap.didSnap) return;

    // Subtle magnetic tether line from cursor/pin to snapped street centerline
    if (snap.snapDistMeters >= 2) {
      L.polyline(
        [
          [cursorPt.lat, cursorPt.lng],
          [snap.snapped.lat, snap.snapped.lng],
        ],
        {
          color: '#1d4ed8',
          weight: 1.5,
          dashArray: '3 4',
          opacity: 0.65,
          interactive: false,
        }
      ).addTo(group);
    }

    // Crisp outer halo + inner dot right on the road centerline
    L.circleMarker([snap.snapped.lat, snap.snapped.lng], {
      radius: 8,
      color: '#1d4ed8',
      weight: 2,
      fillColor: '#3b82f6',
      fillOpacity: 0.22,
      interactive: false,
    }).addTo(group);

    L.circleMarker([snap.snapped.lat, snap.snapped.lng], {
      radius: 3.5,
      color: '#ffffff',
      weight: 1.5,
      fillColor: '#1d4ed8',
      fillOpacity: 1,
      interactive: false,
    }).addTo(group);
  };

  // Latest callbacks in refs so Leaflet event listeners never close over stale state
  const latestRef = useRef({
    mode,
    routingProfile,
    cleanCourseLocked,
    appendWaypoints,
    waypointsLength: waypoints.length,
    twoPointAlign,
    onAppendWaypoint,
    onTwoPointMapClick,
    onDragAlignPin,
    onMoveWaypoint,
    onInsertWaypointOnSegment,
    onToggleSegmentMode,
    onUpdateOverlayTransform,
    onSelectOverlay,
  });
  latestRef.current = {
    mode,
    routingProfile,
    cleanCourseLocked,
    appendWaypoints,
    waypointsLength: waypoints.length,
    twoPointAlign,
    onAppendWaypoint,
    onTwoPointMapClick,
    onDragAlignPin,
    onMoveWaypoint,
    onInsertWaypointOnSegment,
    onToggleSegmentMode,
    onUpdateOverlayTransform,
    onSelectOverlay,
  };

  // 1. Initialize Leaflet Map once
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [42.3505, -71.0765], // Boston Marathon finish area default view
      zoom: 13,
      zoomControl: false,
      preferCanvas: false,
    });

    L.control.zoom({ position: 'topright' }).addTo(map);

    const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);

    osmTileRef.current = osm;
    gpxGroupRef.current = L.layerGroup().addTo(map);
    courseGroupRef.current = L.layerGroup().addTo(map);
    vertexGroupRef.current = L.layerGroup().addTo(map);
    markerGroupRef.current = L.layerGroup().addTo(map);
    alignPinGroupRef.current = L.layerGroup().addTo(map);
    snapPreviewGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    const triggerViewportPreload = () => {
      const cur = latestRef.current;
      if (cur.routingProfile !== 'street-snap' || cur.mode !== 'edit-course' || cur.cleanCourseLocked) {
        return;
      }
      if (map.getZoom() < 13) return;
      const b = map.getBounds();
      const center = b.getCenter();
      // Clamp preload window to ~0.08 deg (~9 km) around center so it stays snappy
      const halfLat = Math.min(0.04, (b.getNorth() - b.getSouth()) / 2);
      const halfLng = Math.min(0.04, (b.getEast() - b.getWest()) / 2);
      void preloadStreetWaysForBounds(
        center.lat - halfLat,
        center.lng - halfLng,
        center.lat + halfLat,
        center.lng + halfLng
      );
    };

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      const pt = { lat: e.latlng.lat, lng: e.latlng.lng };
      setCursorCoords(pt);
      const cur = latestRef.current;
      if (
        !isDraggingPinRef.current &&
        cur.mode === 'edit-course' &&
        !cur.cleanCourseLocked &&
        cur.routingProfile === 'street-snap' &&
        (cur.waypointsLength <= 1 || cur.appendWaypoints)
      ) {
        updateMagneticSnapPreview(pt, 52);
      } else if (!isDraggingPinRef.current) {
        snapPreviewGroupRef.current?.clearLayers();
      }
    });

    map.on('mouseout', () => {
      setCursorCoords(null);
      if (!isDraggingPinRef.current) {
        snapPreviewGroupRef.current?.clearLayers();
      }
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      setPinMenu(null);
      const cur = latestRef.current;
      if (
        cur.mode === 'edit-course' &&
        !cur.cleanCourseLocked &&
        (cur.waypointsLength <= 1 || cur.appendWaypoints)
      ) {
        snapPreviewGroupRef.current?.clearLayers();
        cur.onAppendWaypoint({ lat: e.latlng.lat, lng: e.latlng.lng });
      } else if (
        cur.mode === 'two-point-align' &&
        cur.twoPointAlign &&
        cur.twoPointAlign.activeStep !== 'ready'
      ) {
        cur.onTwoPointMapClick({ lat: e.latlng.lat, lng: e.latlng.lng });
      }
    });

    map.on('movestart zoomstart', () => {
      setPinMenu(null);
    });

    map.on('moveend zoomend', () => {
      triggerViewportPreload();
    });

    onMapReady(map);

    return () => {
      rasterInstancesRef.current.forEach((inst) => inst.remove());
      rasterInstancesRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. OSM Baseline visibility & opacity
  useEffect(() => {
    if (!osmTileRef.current) return;
    osmTileRef.current.setOpacity(osmVisible ? osmOpacity / 100 : 0);
  }, [osmVisible, osmOpacity]);

  // 2b. Preload OSM street tiles immediately when entering Edit Course in Street Snap mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (mode !== 'edit-course' || cleanCourseLocked || routingProfile !== 'street-snap') {
      snapPreviewGroupRef.current?.clearLayers();
      return;
    }
    if (map.getZoom() < 13) return;
    const b = map.getBounds();
    const center = b.getCenter();
    const halfLat = Math.min(0.04, (b.getNorth() - b.getSouth()) / 2);
    const halfLng = Math.min(0.04, (b.getEast() - b.getWest()) / 2);
    void preloadStreetWaysForBounds(
      center.lat - halfLat,
      center.lng - halfLng,
      center.lat + halfLat,
      center.lng + halfLng
    );
  }, [mode, cleanCourseLocked, routingProfile]);

  // 3. Handle programmatic fitBounds requests
  useEffect(() => {
    if (!fitRequest || !mapRef.current) return;
    try {
      mapRef.current.fitBounds(fitRequest.bounds, { padding: [48, 48], maxZoom: 16 });
    } catch {
      // Ignore invalid bounds
    }
  }, [fitRequest]);

  // 4. Sync Messy GPX reference layers
  useEffect(() => {
    const group = gpxGroupRef.current;
    if (!group) return;
    group.clearLayers();

    const gpxLayers = referenceLayers.filter(
      (l): l is MessyGpxLayer => l.type === 'gpx' && l.visible
    );

    for (const layer of gpxLayers) {
      if (layer.points.length === 0) continue;
      const latlngs = layer.points.map((p) => [p.lat, p.lng] as [number, number]);
      const line = L.polyline(latlngs, {
        color: layer.color,
        weight: 4,
        opacity: layer.opacity / 100,
        dashArray: '8 6',
        interactive: !layer.locked,
      });

      if (!layer.locked) {
        line.bindTooltip(
          `${layer.name} · ${layer.points.length.toLocaleString()} raw pts`,
          { sticky: true, className: 'studio-tooltip' }
        );
      }
      line.addTo(group);

      if (layer.startPoint) {
        L.circleMarker([layer.startPoint.lat, layer.startPoint.lng], {
          radius: 5,
          color: '#ffffff',
          weight: 2,
          fillColor: layer.color,
          fillOpacity: layer.opacity / 100,
          interactive: false,
        }).addTo(group);
      }
      if (layer.endPoint) {
        L.circleMarker([layer.endPoint.lat, layer.endPoint.lng], {
          radius: 5,
          color: '#0f172a',
          weight: 1.5,
          fillColor: '#ffffff',
          fillOpacity: layer.opacity / 100,
          interactive: false,
        }).addTo(group);
      }
    }
  }, [referenceLayers]);

  // 5. Sync Rotatable Raster (Image / PDF) overlays
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const rasterLayers = referenceLayers.filter(
      (l): l is RasterOverlayLayer => l.type === 'image' || l.type === 'pdf'
    );
    const activeIds = new Set(rasterLayers.map((l) => l.id));

    // Remove deleted overlays
    for (const [id, inst] of rasterInstancesRef.current.entries()) {
      if (!activeIds.has(id)) {
        inst.remove();
        rasterInstancesRef.current.delete(id);
      }
    }

    // Add or update existing overlays
    for (const layer of rasterLayers) {
      const existing = rasterInstancesRef.current.get(layer.id);
      const isInteractive = mode === 'adjust-overlay' && !layer.locked && layer.visible;
      const isSelected = selectedOverlayId === layer.id;

      // Temporarily dim overlay while picking OSM reference points during 2-Point Align
      let effectiveOpacity = layer.opacity / 100;
      if (mode === 'two-point-align' && twoPointAlign && twoPointAlign.layerId === layer.id) {
        if (twoPointAlign.overlayDimOverride === 'dim') {
          effectiveOpacity = Math.min(layer.opacity, 16) / 100;
        } else if (twoPointAlign.overlayDimOverride === 'full') {
          effectiveOpacity = Math.max(layer.opacity, 80) / 100;
        } else if (
          twoPointAlign.activeStep === 'osmA' ||
          twoPointAlign.activeStep === 'osmB'
        ) {
          effectiveOpacity = Math.min(layer.opacity, 18) / 100;
        } else if (
          twoPointAlign.activeStep === 'imgA' ||
          twoPointAlign.activeStep === 'imgB'
        ) {
          effectiveOpacity = Math.max(layer.opacity, 78) / 100;
        } else {
          // 'ready' state: balanced opacity so both OSM and overlay + alignment lines are visible
          effectiveOpacity = Math.min(Math.max(layer.opacity, 48), 65) / 100;
        }
      }

      if (!layer.visible) {
        if (existing) {
          existing.remove();
          rasterInstancesRef.current.delete(layer.id);
        }
        continue;
      }

      if (!existing) {
        const inst = new RotatableImageOverlay({
          dataUrl: layer.dataUrl,
          transform: layer.transform,
          opacity: effectiveOpacity,
          interactive: isInteractive,
          selected: isSelected,
          onSelect: () => latestRef.current.onSelectOverlay(layer.id),
          onTransformChange: (next) =>
            latestRef.current.onUpdateOverlayTransform(layer.id, next),
        });
        inst.addTo(map);
        rasterInstancesRef.current.set(layer.id, inst);
      } else {
        existing.updateOptions({
          dataUrl: layer.dataUrl,
          transform: layer.transform,
          opacity: effectiveOpacity,
          interactive: isInteractive,
          selected: isSelected,
        });
      }
    }
  }, [referenceLayers, mode, selectedOverlayId, twoPointAlign]);

  // 6. Sync Clean Course Layer (Segments + Control Waypoints)
  useEffect(() => {
    const group = courseGroupRef.current;
    const map = mapRef.current;
    if (!group || !map) return;
    group.clearLayers();

    if (!cleanCourseVisible) return;
    const opacity = cleanCourseOpacity / 100;
    const editable = !cleanCourseLocked && mode === 'edit-course';

    // Render segments
    segments.forEach((seg, segIdx) => {
      if (seg.coords.length < 2) return;
      const latlngs = seg.coords.map((p) => [p.lat, p.lng] as [number, number]);

      // White casing under route so it pops cleanly on OSM
      L.polyline(latlngs, {
        color: '#ffffff',
        weight: 7,
        opacity: opacity * 0.9,
        interactive: false,
      }).addTo(group);

      const isFreehand = seg.mode === 'freehand';
      const stroke = L.polyline(latlngs, {
        color: isFreehand ? '#7c3aed' : '#1d4ed8',
        weight: 4,
        opacity,
        dashArray: isFreehand ? '8 6' : undefined,
        interactive: editable,
      });

      if (editable) {
        stroke.bindTooltip(
          isFreehand
            ? 'Freehand segment · Click to insert waypoint · Right-click to snap to road'
            : 'Road-snapped · Click to insert waypoint · Right-click for freehand',
          { sticky: true, className: 'studio-tooltip' }
        );

        stroke.on('click', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          latestRef.current.onInsertWaypointOnSegment(segIdx, {
            lat: e.latlng.lat,
            lng: e.latlng.lng,
          });
        });

        stroke.on('contextmenu', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          L.DomEvent.preventDefault(e.originalEvent);
          latestRef.current.onToggleSegmentMode(segIdx);
        });
      }

      stroke.addTo(group);
    });

    // Render editable Control Waypoint pins
    waypoints.forEach((wp, idx) => {
      const marker = L.marker([wp.lat, wp.lng], {
        icon: createWaypointIcon(wp, idx, waypoints.length),
        draggable: editable,
        zIndexOffset: idx === 0 || idx === waypoints.length - 1 ? 600 : 500,
      });

      const title =
        idx === 0
          ? 'Start'
          : idx === waypoints.length - 1 && waypoints.length > 1
            ? 'Finish'
            : wp.label || `Waypoint ${idx + 1}`;

      marker.bindTooltip(
        editable
          ? `${title} · Drag to move · Right-click for actions`
          : cleanCourseLocked
            ? `${title} · Locked (unlock Clean Course to edit)`
            : `${title} · Select Clean Course to edit`,
        {
          direction: 'top',
          offset: [0, -14],
          className: 'studio-tooltip',
        }
      );

      if (editable) {
        marker.on('dragstart', () => {
          isDraggingPinRef.current = true;
          setPinMenu(null);
        });

        marker.on('drag', () => {
          if (latestRef.current.routingProfile === 'street-snap') {
            const pos = marker.getLatLng();
            updateMagneticSnapPreview({ lat: pos.lat, lng: pos.lng }, 60);
          }
        });

        marker.on('dragend', () => {
          isDraggingPinRef.current = false;
          snapPreviewGroupRef.current?.clearLayers();
          const pos = marker.getLatLng();
          latestRef.current.onMoveWaypoint(wp.id, { lat: pos.lat, lng: pos.lng });
        });

        marker.on('contextmenu', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          L.DomEvent.preventDefault(e.originalEvent);
          const containerPt = map.latLngToContainerPoint(e.latlng);
          setPinMenu({
            waypointId: wp.id,
            waypointIndex: idx,
            x: containerPt.x,
            y: containerPt.y,
          });
        });
      }

      marker.addTo(group);
    });
  }, [waypoints, segments, cleanCourseVisible, cleanCourseOpacity, cleanCourseLocked, mode]);

  // 7. Sync Simplified Export Vertex Preview dots
  useEffect(() => {
    const group = vertexGroupRef.current;
    if (!group) return;
    group.clearLayers();

    if (!showSimplifiedVertices || !cleanCourseVisible) return;

    for (const pt of simplifiedPoints) {
      L.circleMarker([pt.lat, pt.lng], {
        radius: 3.2,
        color: '#ffffff',
        weight: 1.2,
        fillColor: '#e11d48',
        fillOpacity: 0.95,
        interactive: false,
      }).addTo(group);
    }
  }, [simplifiedPoints, showSimplifiedVertices, cleanCourseVisible]);

  // 8. Sync Mile / KM marker preview badges on map when selected in export options
  useEffect(() => {
    const group = markerGroupRef.current;
    if (!group) return;
    group.clearLayers();

    if (distanceMarkers === 'none' || !cleanCourseVisible || simplifiedPoints.length < 2) return;

    const markers = interpolateDistanceMarkers(simplifiedPoints, elevationValues, distanceMarkers);
    for (const m of markers) {
      const icon = L.divIcon({
        className: 'gpx-pin-icon',
        html: `<div style="padding:1px 5px;border-radius:4px;background:rgba(255,255,255,0.92);border:1px solid #94a3b8;color:#0f172a;font-family:'IBM Plex Mono',monospace;font-size:10px;font-weight:600;white-space:nowrap;box-shadow:0 1px 2px rgba(15,23,42,0.12);">${m.index}${distanceMarkers === 'miles' ? 'm' : 'k'}</div>`,
        iconSize: [28, 18],
        iconAnchor: [14, 9],
      });
      L.marker([m.lat, m.lng], { icon, interactive: false, zIndexOffset: 200 }).addTo(group);
    }
  }, [distanceMarkers, simplifiedPoints, elevationValues, cleanCourseVisible]);

  const activeAlignLayer = twoPointAlign
    ? referenceLayers.find(
        (l): l is RasterOverlayLayer =>
          (l.type === 'image' || l.type === 'pdf') && l.id === twoPointAlign.layerId
      ) ?? null
    : null;

  // 9. Sync 2-Point Align Map Pins (OSM A/B + Image A'/B') & Alignment Connector Lines
  useEffect(() => {
    const group = alignPinGroupRef.current;
    if (!group) return;
    group.clearLayers();
    if (!twoPointAlign || !activeAlignLayer) return;

    const imgLatLng1 = twoPointAlign.imgPt1
      ? imageRelativeToLatLng(
          twoPointAlign.imgPt1.u,
          twoPointAlign.imgPt1.v,
          activeAlignLayer.transform
        )
      : null;
    const imgLatLng2 = twoPointAlign.imgPt2
      ? imageRelativeToLatLng(
          twoPointAlign.imgPt2.u,
          twoPointAlign.imgPt2.v,
          activeAlignLayer.transform
        )
      : null;

    // Alignment connector line A (Image A' -> OSM A)
    if (twoPointAlign.mapPt1 && imgLatLng1) {
      L.polyline(
        [
          [imgLatLng1.lat, imgLatLng1.lng],
          [twoPointAlign.mapPt1.lat, twoPointAlign.mapPt1.lng],
        ],
        {
          color: '#ffffff',
          weight: 5,
          opacity: 0.9,
          interactive: false,
        }
      ).addTo(group);
      L.polyline(
        [
          [imgLatLng1.lat, imgLatLng1.lng],
          [twoPointAlign.mapPt1.lat, twoPointAlign.mapPt1.lng],
        ],
        {
          color: '#059669',
          weight: 2.5,
          dashArray: '6 4',
          opacity: 0.95,
          interactive: false,
        }
      ).addTo(group);
    }

    // Alignment connector line B (Image B' -> OSM B)
    if (twoPointAlign.mapPt2 && imgLatLng2) {
      L.polyline(
        [
          [imgLatLng2.lat, imgLatLng2.lng],
          [twoPointAlign.mapPt2.lat, twoPointAlign.mapPt2.lng],
        ],
        {
          color: '#ffffff',
          weight: 5,
          opacity: 0.9,
          interactive: false,
        }
      ).addTo(group);
      L.polyline(
        [
          [imgLatLng2.lat, imgLatLng2.lng],
          [twoPointAlign.mapPt2.lat, twoPointAlign.mapPt2.lng],
        ],
        {
          color: '#e11d48',
          weight: 2.5,
          dashArray: '6 4',
          opacity: 0.95,
          interactive: false,
        }
      ).addTo(group);
    }

    const addAlignMarker = (
      pt: LatLng,
      letter: 'A' | 'B',
      kind: 'osm' | 'img',
      slot: Exclude<TwoPointAlignStep, 'ready'>,
      tooltipText: string
    ) => {
      const m = L.marker([pt.lat, pt.lng], {
        icon: createAlignPinIcon(letter, kind),
        draggable: true,
        zIndexOffset: kind === 'osm' ? 840 : 820,
      });
      m.bindTooltip(tooltipText, {
        direction: 'top',
        offset: [0, -14],
        className: 'studio-tooltip',
      });
      m.on('dragend', () => {
        const pos = m.getLatLng();
        latestRef.current.onDragAlignPin(slot, { lat: pos.lat, lng: pos.lng });
      });
      m.addTo(group);
    };

    if (twoPointAlign.mapPt1) {
      addAlignMarker(twoPointAlign.mapPt1, 'A', 'osm', 'osmA', 'OSM Reference A · Drag to adjust');
    }
    if (imgLatLng1) {
      addAlignMarker(imgLatLng1, 'A', 'img', 'imgA', 'Image Point A′ · Drag to adjust');
    }
    if (twoPointAlign.mapPt2) {
      addAlignMarker(twoPointAlign.mapPt2, 'B', 'osm', 'osmB', 'OSM Reference B · Drag to adjust');
    }
    if (imgLatLng2) {
      addAlignMarker(imgLatLng2, 'B', 'img', 'imgB', 'Image Point B′ · Drag to adjust');
    }
  }, [twoPointAlign, activeAlignLayer]);

  const hasRasterOverlays = referenceLayers.some((l) => l.type === 'image' || l.type === 'pdf');

  const canAppendOnEmptyClick =
    mode === 'edit-course' && !cleanCourseLocked && (waypoints.length <= 1 || appendWaypoints);

  const isCrosshairMode =
    canAppendOnEmptyClick ||
    (mode === 'two-point-align' && Boolean(twoPointAlign && twoPointAlign.activeStep !== 'ready'));

  return (
    <div
      className={`relative h-full w-full overflow-hidden bg-slate-200 ${
        isCrosshairMode ? 'mode-crosshair' : ''
      }`}
    >
      {/* Leaflet Mount */}
      <div ref={mapContainerRef} className="h-full w-full" />

      {/* Non-blocking API progress / warning banner (top-center) */}
      {(apiBusyText || apiNotice) && (
        <div className="pointer-events-none absolute top-3 left-1/2 z-[850] flex -translate-x-1/2 flex-col items-center gap-2 max-w-[90%]">
          {apiBusyText && (
            <div className="pointer-events-auto flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white/95 px-3.5 py-2 text-xs font-medium text-slate-800 shadow-md backdrop-blur">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-700 shrink-0" />
              <span>{apiBusyText}</span>
            </div>
          )}

          {apiNotice && (
            <div
              className={`pointer-events-auto flex items-start gap-2.5 rounded-lg border px-3.5 py-2 text-xs shadow-md backdrop-blur ${
                apiNotice.tone === 'error'
                  ? 'border-rose-200 bg-rose-50/95 text-rose-900'
                  : apiNotice.tone === 'warning'
                    ? 'border-amber-200 bg-amber-50/95 text-amber-900'
                    : apiNotice.tone === 'success'
                      ? 'border-emerald-200 bg-emerald-50/95 text-emerald-900'
                      : 'border-slate-200 bg-white/95 text-slate-800'
              }`}
            >
              {apiNotice.tone === 'warning' || apiNotice.tone === 'error' ? (
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : null}
              <div className="leading-snug">
                <span className="font-medium">{apiNotice.message}</span>
                {apiNotice.detail ? (
                  <span className="ml-1.5 text-[11px] opacity-80">{apiNotice.detail}</span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={onDismissNotice}
                className="ml-1 rounded p-0.5 opacity-70 hover:opacity-100"
                aria-label="Dismiss notice"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* 2-Point Alignment Direct-Map HUD */}
      {mode === 'two-point-align' && activeAlignLayer && twoPointAlign && (
        <TwoPointAlignPanel
          layer={activeAlignLayer}
          alignState={twoPointAlign}
          onSelectStep={onSelectAlignStep}
          onChangeDimOverride={onChangeAlignDimOverride}
          onStepBack={onStepBackTwoPointAlign}
          onReset={onResetTwoPointAlign}
          onApply={onApplyTwoPointAlign}
          onCancel={onCancelTwoPointAlign}
        />
      )}

      {/* Context Menu for Right-Clicked Waypoint Pin */}
      {pinMenu && (
        <div
          className="absolute z-[920] w-56 rounded-lg border border-slate-200 bg-white py-1 text-xs text-slate-800 shadow-lg"
          style={{
            left: Math.min(pinMenu.x + 8, (mapContainerRef.current?.clientWidth ?? 600) - 236),
            top: Math.min(pinMenu.y + 8, (mapContainerRef.current?.clientHeight ?? 500) - 180),
          }}
        >
          <div className="border-b border-slate-100 px-3 py-1.5 text-[11px] font-semibold text-slate-500">
            {pinMenu.waypointIndex === 0
              ? 'Start Waypoint'
              : pinMenu.waypointIndex === waypoints.length - 1
                ? 'Finish Waypoint'
                : `Waypoint #${pinMenu.waypointIndex + 1}`}
          </div>

          {pinMenu.waypointIndex > 0 && segments[pinMenu.waypointIndex - 1] && (
            <button
              type="button"
              onClick={() => {
                onToggleSegmentMode(pinMenu.waypointIndex - 1);
                setPinMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-50"
            >
              <Route className="h-3.5 w-3.5 text-blue-700" />
              <span>
                Incoming:{' '}
                {segments[pinMenu.waypointIndex - 1].mode === 'road'
                  ? 'Switch to Freehand'
                  : 'Snap to Road'}
              </span>
            </button>
          )}

          {pinMenu.waypointIndex < segments.length && segments[pinMenu.waypointIndex] && (
            <button
              type="button"
              onClick={() => {
                onToggleSegmentMode(pinMenu.waypointIndex);
                setPinMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-50"
            >
              <Route className="h-3.5 w-3.5 text-blue-700" />
              <span>
                Outgoing:{' '}
                {segments[pinMenu.waypointIndex].mode === 'road'
                  ? 'Switch to Freehand'
                  : 'Snap to Road'}
              </span>
            </button>
          )}

          {waypoints.length >= 2 && pinMenu.waypointIndex > 0 && (
            <button
              type="button"
              onClick={() => {
                onMarkOutAndBackFromWaypoint(pinMenu.waypointId);
                setPinMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-slate-50"
            >
              <Undo2 className="h-3.5 w-3.5 text-amber-600" />
              <span>Out-and-back return from here</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onDeleteWaypoint(pinMenu.waypointId);
              setPinMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-rose-700 hover:bg-rose-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete waypoint</span>
          </button>
        </div>
      )}

      {/* Brief Empty-State Helper Overlay on first load */}
      {showEmptyHelper && referenceLayers.length === 0 && waypoints.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-[800] flex items-center justify-center p-4">
          <div className="pointer-events-auto w-full max-w-md rounded-xl border border-slate-200 bg-white/95 p-6 shadow-xl backdrop-blur">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold tracking-tight text-slate-900">
                  Start a clean marathon course
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Load a messy GPS recording, a course map image, or a multi-page race PDF to trace and road-snap for QGIS export.
                </p>
              </div>
              <button
                type="button"
                onClick={onDismissEmptyHelper}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Dismiss helper"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <button
                type="button"
                onClick={onTriggerUploadGpx}
                className="flex flex-col items-start gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/50"
              >
                <Upload className="h-4 w-4 text-orange-600" />
                <span className="text-xs font-semibold text-slate-900">Upload Messy GPX</span>
                <span className="text-[11px] text-slate-500">.gpx track or route</span>
              </button>

              <button
                type="button"
                onClick={onTriggerUploadImage}
                className="flex flex-col items-start gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/50"
              >
                <FileImage className="h-4 w-4 text-blue-700" />
                <span className="text-xs font-semibold text-slate-900">Upload Map Image</span>
                <span className="text-[11px] text-slate-500">.png, .jpg, .webp</span>
              </button>

              <button
                type="button"
                onClick={onTriggerUploadPdf}
                className="flex flex-col items-start gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/50"
              >
                <FileText className="h-4 w-4 text-emerald-700" />
                <span className="text-xs font-semibold text-slate-900">Upload Map PDF</span>
                <span className="text-[11px] text-slate-500">Pick map page</span>
              </button>
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
              <span className="text-[11px] text-slate-500">Or trace directly on OpenStreetMap</span>
              <button
                type="button"
                onClick={onStartDrawing}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                <Pencil className="h-3.5 w-3.5" />
                Start Drawing on Map
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Floating Status Bar (bottom center) */}
      <div className="pointer-events-none absolute bottom-4 left-1/2 z-[820] flex -translate-x-1/2 items-center gap-3 max-w-[calc(100%-1.5rem)]">
        <div className="pointer-events-auto flex items-center gap-1 rounded-lg border border-slate-200 bg-white/95 p-1 shadow-md backdrop-blur">
          <button
            type="button"
            onClick={() => onModeChange('view')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'view'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Hand className="h-3.5 w-3.5" />
            View
          </button>

          <button
            type="button"
            onClick={() => onModeChange('edit-course')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              mode === 'edit-course'
                ? 'bg-blue-700 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
            title={
              cleanCourseLocked
                ? 'Clean Course is locked — unlock it in Layers to edit'
                : 'Edit Clean Course lines, pins, and segments'
            }
          >
            <Pencil className="h-3.5 w-3.5" />
            Edit Course
          </button>

          {mode === 'edit-course' && !cleanCourseLocked && (
            <button
              type="button"
              onClick={waypoints.length >= 2 ? onToggleAppendWaypoints : undefined}
              disabled={waypoints.length <= 1}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                canAppendOnEmptyClick
                  ? 'bg-blue-50 text-blue-800 ring-1 ring-inset ring-blue-300'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              } ${waypoints.length <= 1 ? 'cursor-default opacity-90' : ''}`}
              title={
                waypoints.length <= 1
                  ? 'Click map to place start and second waypoint'
                  : appendWaypoints
                    ? 'Append is ON: clicking empty map adds waypoints (click to turn off)'
                    : 'Append is OFF: drag pins or click segments without dropping stray pins'
              }
            >
              <MapPinPlus className="h-3.5 w-3.5" />
              Append
            </button>
          )}

          <button
            type="button"
            disabled={!hasRasterOverlays}
            onClick={() => onModeChange('adjust-overlay')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40 ${
              mode === 'adjust-overlay'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
            title={hasRasterOverlays ? 'Drag, scale, and rotate image/PDF overlays' : 'Upload an image or PDF first'}
          >
            <Move className="h-3.5 w-3.5" />
            Adjust Overlay
          </button>

          <button
            type="button"
            disabled={!hasRasterOverlays}
            onClick={() => onModeChange('two-point-align')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40 ${
              mode === 'two-point-align'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
            title={hasRasterOverlays ? 'Align overlay using 2 matching intersections' : 'Upload an image or PDF first'}
          >
            <Crosshair className="h-3.5 w-3.5" />
            2-Point Align
          </button>

          <div className="mx-1 hidden h-4 w-px bg-slate-200 sm:block" />

          <div className="hidden items-center gap-2 px-2 font-mono text-[11px] tabular-nums text-slate-600 sm:flex whitespace-nowrap">
            <span>
              {cursorCoords
                ? `${cursorCoords.lat.toFixed(5)}, ${cursorCoords.lng.toFixed(5)}`
                : 'Move cursor over map'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};

export function getLayerFitBounds(layer: ReferenceLayer): L.LatLngBoundsExpression | null {
  if (layer.type === 'gpx') {
    if (layer.points.length === 0) return null;
    let south = Infinity;
    let north = -Infinity;
    let west = Infinity;
    let east = -Infinity;
    for (const p of layer.points) {
      if (p.lat < south) south = p.lat;
      if (p.lat > north) north = p.lat;
      if (p.lng < west) west = p.lng;
      if (p.lng > east) east = p.lng;
    }
    return [
      [south, west],
      [north, east],
    ];
  }
  const b = overlayBoundsFromTransform(layer.transform);
  return [
    [b.south, b.west],
    [b.north, b.east],
  ];
}
