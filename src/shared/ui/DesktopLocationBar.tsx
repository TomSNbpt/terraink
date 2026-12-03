import { useEffect, useRef, useState } from "react";
import { usePosterContext } from "@/features/poster/ui/PosterContext";
import { useFormHandlers } from "@/features/poster/application/useFormHandlers";
import { useLocationAutocomplete } from "@/features/location/application/useLocationAutocomplete";
import { useCurrentLocation } from "@/features/location/application/useCurrentLocation";
import { useRecentLocations } from "@/features/location/application/useRecentLocations";
import LocationSuggestionsDropdown from "@/features/location/ui/LocationSuggestionsDropdown";
import ResearchedRouteCard from "@/features/location/ui/ResearchedRouteCard";
import {
  computeBoundsHalfWidthMeters,
  fetchResearchedRouteOverlay,
} from "@/features/location/infrastructure/locationResearchApi";
import { useMapSync } from "@/features/map/application/useMapSync";
import { useGpxUpload } from "@/features/routes/application/useGpxUpload";
import {
  PLACEHOLDER_LOCATION_SEARCH,
  PLACEHOLDER_EXAMPLE_LATITUDE,
  PLACEHOLDER_EXAMPLE_LONGITUDE,
} from "@/features/location/ui/constants";
import type { SearchResult } from "@/features/location/domain/types";
import { MyLocationIcon, LocationIcon, SearchIcon } from "@/shared/ui/Icons";

interface DesktopLocationBarProps {
  isVisible?: boolean;
}

/**
 * Floating location bar for desktop and mobile.
 * Shows the full location search input alongside the current-location and
 * lat/lon coordinate toggle buttons whenever the Location menu is expanded.
 */
export default function DesktopLocationBar({
  isVisible = true,
}: DesktopLocationBarProps) {
  const { state, dispatch, mapRef } = usePosterContext();
  const {
    handleChange,
    handleClearLocation,
    handleLocationSelect: handleLocationSelectBase,
    setLocationFocused,
  } = useFormHandlers();
  const [isInputFocused, setIsInputFocused] = useState(false);
  const isDropdownActive = isVisible && isInputFocused && state.isLocationFocused;

  const {
    locationSuggestions,
    isLocationSearching,
    isResearching,
    researchError,
    researchNow,
  } = useLocationAutocomplete(state.form.location, isDropdownActive, {
    enableResearch: true,
  });
  const { flyToLocation } = useMapSync(state, dispatch, mapRef);
  const { handleUseCurrentLocation, isLocatingUser, locationPermissionMessage } =
    useCurrentLocation(flyToLocation);
  const { addAiRouteOverlay } = useGpxUpload();
  const { recent, removeRecent, clearRecent } = useRecentLocations();

  const [showCoords, setShowCoords] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const hasLocationValue = state.form.location.trim().length > 0;

  useEffect(() => {
    if (!isVisible) {
      setShowCoords(false);
      setIsInputFocused(false);
      setLocationFocused(false);
      searchInputRef.current?.blur();
    }
  }, [isVisible, setLocationFocused]);

  const onLocationSelect = (location: SearchResult) => {
    const suggestedDistanceMeters = location.bounds
      ? computeBoundsHalfWidthMeters(
          location.bounds,
          Number(state.form.width),
          Number(state.form.height),
        )
      : location.suggestedDistanceMeters;

    const enrichedLocation: SearchResult =
      suggestedDistanceMeters && Number.isFinite(suggestedDistanceMeters)
        ? { ...location, suggestedDistanceMeters }
        : location;

    handleLocationSelectBase(enrichedLocation);
    flyToLocation(
      enrichedLocation.lat,
      enrichedLocation.lon,
      false,
      suggestedDistanceMeters,
    );
  };

  const handlePlotResearchedRoute = async (location: SearchResult) => {
    const overlay = await fetchResearchedRouteOverlay(location);
    addAiRouteOverlay(overlay, { preserveTitle: true });
  };

  return (
    <div
      className={`dsk-loc-bar show-search${showCoords ? " show-coords" : ""}`}
    >
      <div className="location-autocomplete">
        <div className="location-search-stack">
          <div className="location-search-main-row">
            <div className="location-search-row">
              <button
                type="button"
                className="location-search-icon"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => searchInputRef.current?.focus()}
                aria-label="Focus location search"
                title="Search location"
              >
                <SearchIcon />
              </button>
              <div className="location-input-wrap">
                <input
                  ref={searchInputRef}
                  className="form-control-tall"
                  name="location"
                  value={state.form.location}
                  onChange={handleChange}
                  onFocus={() => {
                    setIsInputFocused(true);
                    setLocationFocused(true);
                  }}
                  onBlur={() => {
                    setIsInputFocused(false);
                    setLocationFocused(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const val = e.currentTarget.value.trim();
                      if (val.length >= 2) {
                        setIsInputFocused(true);
                        setLocationFocused(true);
                        void researchNow(val);
                      }
                    } else if (e.key === "Escape") {
                      setIsInputFocused(false);
                      setLocationFocused(false);
                      e.currentTarget.blur();
                    }
                  }}
                  placeholder={PLACEHOLDER_LOCATION_SEARCH}
                  autoComplete="off"
                />
                {hasLocationValue ? (
                  <button
                    type="button"
                    className="location-clear-btn"
                    aria-label="Clear location"
                    title="Clear location"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      handleClearLocation();
                      searchInputRef.current?.focus();
                    }}
                  >
                    x
                  </button>
                ) : null}
              </div>
            </div>

            <div className="location-search-icons">
              <button
                type="button"
                className={`icon-only-btn location-row-icon-btn${isLocatingUser ? " is-locating" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleUseCurrentLocation}
                disabled={isLocatingUser}
                aria-label="Use current location"
                title="Use current location"
              >
                <MyLocationIcon className="location-current-icon" />
              </button>
              <button
                type="button"
                className={`icon-only-btn location-row-icon-btn${showCoords ? " is-active" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setShowCoords((v) => !v)}
                aria-label="Toggle coordinate fields"
                title="Show/hide lat & lon"
              >
                <LocationIcon />
              </button>
            </div>
          </div>

          <LocationSuggestionsDropdown
            query={state.form.location}
            isFocused={isDropdownActive}
            suggestions={locationSuggestions}
            isSearching={isLocationSearching}
            onSelect={onLocationSelect}
            recent={recent}
            onRecentSelect={onLocationSelect}
            onRecentRemove={removeRecent}
            onClearRecent={clearRecent}
            enableResearch
            isResearching={isResearching}
            researchError={researchError}
            onResearchClick={(q) => void researchNow(q)}
          />
        </div>

        {locationPermissionMessage ? (
          <p className="location-permission-message">{locationPermissionMessage}</p>
        ) : null}

        <ResearchedRouteCard
          selectedLocation={state.selectedLocation}
          onPlotResearchedRoute={handlePlotResearchedRoute}
          className="dsk-loc-route-card"
        />

        <div className="dsk-loc-coords">
          <label>
            Latitude
            <input
              className="form-control-tall"
              name="latitude"
              value={state.form.latitude}
              onChange={handleChange}
              placeholder={PLACEHOLDER_EXAMPLE_LATITUDE}
            />
          </label>
          <label>
            Longitude
            <input
              className="form-control-tall"
              name="longitude"
              value={state.form.longitude}
              onChange={handleChange}
              placeholder={PLACEHOLDER_EXAMPLE_LONGITUDE}
            />
          </label>
        </div>
      </div>
    </div>
  );
}
