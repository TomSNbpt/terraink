import { useEffect, useState } from "react";
import type { SearchResult } from "../domain/types";
import { CloseIcon, RouteIcon } from "@/shared/ui/Icons";

interface ResearchedRouteCardProps {
  selectedLocation: SearchResult | null;
  onPlotResearchedRoute?: (location: SearchResult) => Promise<void>;
  className?: string;
}

export default function ResearchedRouteCard({
  selectedLocation,
  onPlotResearchedRoute,
  className = "",
}: ResearchedRouteCardProps) {
  const [dismissedRouteId, setDismissedRouteId] = useState<string | null>(null);
  const [isPlottingRoute, setIsPlottingRoute] = useState(false);
  const [plottedRouteId, setPlottedRouteId] = useState<string | null>(null);
  const [plotRouteError, setPlotRouteError] = useState("");

  useEffect(() => {
    setPlotRouteError("");
    setIsPlottingRoute(false);
  }, [selectedLocation?.id]);

  const showRoutePrompt =
    Boolean(onPlotResearchedRoute) &&
    selectedLocation?.source === "research" &&
    Boolean(selectedLocation.isRouteCapable) &&
    dismissedRouteId !== selectedLocation.id;

  if (!showRoutePrompt || !selectedLocation) {
    return null;
  }

  const isAlreadyPlotted = plottedRouteId === selectedLocation.id;

  const handlePlotRouteClick = async () => {
    if (!onPlotResearchedRoute || isPlottingRoute) return;
    setIsPlottingRoute(true);
    setPlotRouteError("");
    try {
      await onPlotResearchedRoute(selectedLocation);
      setPlottedRouteId(selectedLocation.id);
    } catch (err) {
      setPlotRouteError(
        err instanceof Error
          ? err.message
          : "Could not plot that trail route automatically.",
      );
    } finally {
      setIsPlottingRoute(false);
    }
  };

  return (
    <div
      className={`location-route-card${className ? ` ${className}` : ""}`}
    >
      <div className="location-route-card-header">
        <div className="location-route-card-title-wrap">
          <RouteIcon className="location-route-card-icon" aria-hidden="true" />
          <div className="location-route-card-text">
            <span className="location-route-card-name">
              {selectedLocation.city || selectedLocation.label}
            </span>
            {selectedLocation.summary ? (
              <span className="location-route-card-summary">
                {selectedLocation.summary}
              </span>
            ) : null}
          </div>
        </div>
        <button
          type="button"
          className="location-route-card-dismiss"
          aria-label="Dismiss route suggestion"
          onClick={() => setDismissedRouteId(selectedLocation.id)}
        >
          <CloseIcon />
        </button>
      </div>
      <button
        type="button"
        className="location-route-plot-btn"
        disabled={isPlottingRoute || isAlreadyPlotted}
        onClick={() => void handlePlotRouteClick()}
      >
        {isPlottingRoute
          ? "Plotting trail route..."
          : isAlreadyPlotted
            ? "Trail route added"
            : "Plot trail route on map"}
      </button>
      {plotRouteError ? (
        <p className="location-route-card-error">{plotRouteError}</p>
      ) : null}
    </div>
  );
}
