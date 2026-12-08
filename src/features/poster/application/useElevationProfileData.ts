import { useEffect, useMemo, useState } from "react";
import type { Route } from "@/features/routes/domain/types";
import {
  computeElevationProfileData,
  selectPrimaryElevationRoute,
  type ElevationProfileConfig,
  type ElevationProfileData,
} from "@/features/poster/domain/elevationProfile";
import {
  getCachedElevationResult,
  getRouteElevationSignature,
  resolveSegmentsWithElevation,
  type ResolvedElevationResult,
} from "@/features/routes/infrastructure/demElevation";

export interface UseElevationProfileDataResult {
  primaryRoute: Route | null;
  data: ElevationProfileData | null;
  isLoadingDem: boolean;
}

export function useElevationProfileData(
  routes: Route[],
  config: ElevationProfileConfig,
  shouldResolve: boolean,
): UseElevationProfileDataResult {
  const primaryRoute = useMemo(
    () => selectPrimaryElevationRoute(routes),
    [routes],
  );

  const routeSignature = useMemo(
    () =>
      primaryRoute ? getRouteElevationSignature(primaryRoute.segments) : "",
    [primaryRoute],
  );

  const [resolved, setResolved] = useState<{
    signature: string;
    result: ResolvedElevationResult;
  } | null>(() => {
    if (!primaryRoute) return null;
    const cached = getCachedElevationResult(primaryRoute.segments);
    return cached ? { signature: routeSignature, result: cached } : null;
  });
  const [isLoadingDem, setIsLoadingDem] = useState(false);

  useEffect(() => {
    if (!shouldResolve || !primaryRoute) {
      setIsLoadingDem(false);
      return;
    }

    const cached = getCachedElevationResult(primaryRoute.segments);
    if (cached) {
      setResolved({ signature: routeSignature, result: cached });
      setIsLoadingDem(false);
      return;
    }

    let cancelled = false;
    setIsLoadingDem(true);

    void resolveSegmentsWithElevation(primaryRoute.segments)
      .then((result) => {
        if (cancelled) return;
        setResolved({ signature: routeSignature, result });
        setIsLoadingDem(false);
      })
      .catch(() => {
        if (cancelled) return;
        setIsLoadingDem(false);
      });

    return () => {
      cancelled = true;
    };
  }, [primaryRoute, routeSignature, shouldResolve]);

  const activeResult =
    resolved && resolved.signature === routeSignature ? resolved.result : null;

  const data = useMemo(() => {
    if (!activeResult) return null;
    return computeElevationProfileData(
      activeResult.segments,
      config.unit,
      activeResult.source,
      config.gainOverride,
    );
  }, [activeResult, config.unit, config.gainOverride]);

  return {
    primaryRoute,
    data,
    isLoadingDem,
  };
}
