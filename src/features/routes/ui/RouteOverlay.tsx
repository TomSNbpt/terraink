import { useEffect, useRef, useState } from "react";
import type { MapInstanceRef } from "@/features/map/domain/types";
import type { Route } from "@/features/routes/domain/types";
import { drawRoutesWithProjector } from "@/features/routes/infrastructure/rendering";
import {
  createMaplibre3dRouteProjector,
  densifyRoutesFor3dTerrain,
  subscribeMapOverlaySync,
} from "@/features/routes/infrastructure/maplibre3dRoutes";

interface RouteOverlayProps {
  routes: Route[];
  mapRef: MapInstanceRef;
  visible: boolean;
  overzoomScale: number;
  viewZoom?: number;
  use3dOcclusion?: boolean;
}

export default function RouteOverlay({
  routes,
  mapRef,
  visible,
  overzoomScale,
  viewZoom = 1,
  use3dOcclusion = false,
}: RouteOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [renderTick, setRenderTick] = useState(0);

  // Quantize backing resolution boost into 3 clean tiers so continuous wheel
  // zooming avoids reallocating the canvas on every tick while staying crisp.
  const zoomDetailTier = viewZoom <= 1.25 ? 1 : viewZoom <= 2.5 ? 2 : 4;

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const sync = () => setRenderTick((value) => value + 1);
    return subscribeMapOverlaySync(map, sync);
  }, [mapRef]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => {
      setRenderTick((value) => value + 1);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const map = mapRef.current;
    if (!canvas || !container || !map) return;

    const cssWidth = container.clientWidth;
    const cssHeight = container.clientHeight;
    if (cssWidth <= 0 || cssHeight <= 0) return;

    const baseDpr = window.devicePixelRatio || 1;
    const maxSafeScale = 4096 / Math.max(cssWidth, cssHeight);
    const effectiveDpr = Math.max(
      baseDpr,
      Math.min(baseDpr * zoomDetailTier, 4, maxSafeScale),
    );
    const pixelWidth = Math.round(cssWidth * effectiveDpr);
    const pixelHeight = Math.round(cssHeight * effectiveDpr);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(effectiveDpr, 0, 0, effectiveDpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);

    if (!visible || routes.length === 0) return;

    const isTerrain3d = use3dOcclusion && Boolean(map.getTerrain());
    const routesToDraw = isTerrain3d
      ? densifyRoutesFor3dTerrain(routes, map, { overzoomScale })
      : routes;

    const projector = isTerrain3d
      ? createMaplibre3dRouteProjector(map, {
          overzoomScale,
          viewportWidth: cssWidth,
          viewportHeight: cssHeight,
          checkOcclusion: true,
        })
      : (lat: number, lon: number) => {
          try {
            const point = map.project([lon, lat]);
            return {
              x: point.x / overzoomScale,
              y: point.y / overzoomScale,
            };
          } catch {
            return null;
          }
        };

    drawRoutesWithProjector(ctx, routesToDraw, projector);
  }, [
    mapRef,
    routes,
    visible,
    overzoomScale,
    zoomDetailTier,
    use3dOcclusion,
    renderTick,
  ]);

  return (
    <div
      ref={containerRef}
      className="poster-route-overlay"
      aria-hidden="true"
    >
      <canvas ref={canvasRef} className="poster-route-canvas" />
    </div>
  );
}
