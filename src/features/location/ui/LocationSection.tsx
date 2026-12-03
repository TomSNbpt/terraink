import type { SearchResult } from "../domain/types";
import type { PosterForm } from "@/features/poster/application/posterReducer";
import { useRecentLocations } from "../application/useRecentLocations";
import LocationSuggestionsDropdown from "./LocationSuggestionsDropdown";
import ResearchedRouteCard from "./ResearchedRouteCard";
import {
  PLACEHOLDER_LOCATION_SEARCH,
  PLACEHOLDER_EXAMPLE_LATITUDE,
  PLACEHOLDER_EXAMPLE_LONGITUDE,
} from "./constants";
import { MyLocationIcon } from "@/shared/ui/Icons";

interface LocationSectionProps {
  form: PosterForm;
  selectedLocation?: SearchResult | null;
  onChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onLocationFocus: () => void;
  onLocationBlur: () => void;
  searchNow: (query: string) => Promise<void>;
  researchNow?: (query: string) => Promise<void>;
  isLocationFocused: boolean;
  locationSuggestions: SearchResult[];
  isLocationSearching: boolean;
  isResearching?: boolean;
  researchError?: string;
  onLocationSelect: (suggestion: SearchResult) => void;
  onClearLocation: () => void;
  onUseCurrentLocation: () => void;
  isLocatingUser: boolean;
  locationPermissionMessage: string;
  onPlotResearchedRoute?: (location: SearchResult) => Promise<void>;
}

export default function LocationSection({
  form,
  selectedLocation = null,
  onChange,
  onLocationFocus,
  onLocationBlur,
  searchNow,
  researchNow,
  isLocationFocused,
  locationSuggestions,
  isLocationSearching,
  isResearching = false,
  researchError = "",
  onLocationSelect,
  onClearLocation,
  onUseCurrentLocation,
  isLocatingUser,
  locationPermissionMessage,
  onPlotResearchedRoute,
}: LocationSectionProps) {
  const { recent, removeRecent, clearRecent } = useRecentLocations();
  const hasLocationValue = form.location.trim().length > 0;

  return (
    <section className="panel-block">
      <h2>Location</h2>
      <label>
        Location
        <div className="location-autocomplete">
          <div className="location-search-row">
            <div className="location-input-wrap">
              <input
                className="form-control-tall"
                name="location"
                value={form.location}
                onChange={onChange}
                onFocus={onLocationFocus}
                onBlur={onLocationBlur}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const val = e.currentTarget.value.trim();
                    if (val.length < 2) return;
                    if (researchNow) {
                      void researchNow(val);
                    } else {
                      void searchNow(val);
                    }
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
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={onClearLocation}
                >
                  x
                </button>
              ) : null}
            </div>
            <button
              type="button"
              className="location-current-btn"
              onMouseDown={(event) => event.preventDefault()}
              onClick={onUseCurrentLocation}
              disabled={isLocatingUser}
              aria-label="Use current location"
              title="Use current location"
            >
              <MyLocationIcon />
            </button>
          </div>
          <LocationSuggestionsDropdown
            query={form.location}
            isFocused={isLocationFocused}
            suggestions={locationSuggestions}
            isSearching={isLocationSearching}
            onSelect={onLocationSelect}
            recent={recent}
            onRecentSelect={onLocationSelect}
            onRecentRemove={removeRecent}
            onClearRecent={clearRecent}
            enableResearch={Boolean(researchNow)}
            isResearching={isResearching}
            researchError={researchError}
            onResearchClick={
              researchNow ? (q) => void researchNow(q) : undefined
            }
          />
          {locationPermissionMessage ? (
            <p className="location-permission-message">
              {locationPermissionMessage}
            </p>
          ) : null}
        </div>
      </label>

      <ResearchedRouteCard
        selectedLocation={selectedLocation}
        onPlotResearchedRoute={onPlotResearchedRoute}
      />

      <div className="field-grid keep-two-mobile">
        <label>
          Latitude (optional)
          <input
            className="form-control-tall"
            name="latitude"
            value={form.latitude}
            onChange={onChange}
            placeholder={PLACEHOLDER_EXAMPLE_LATITUDE}
          />
        </label>
        <label>
          Longitude (optional)
          <input
            className="form-control-tall"
            name="longitude"
            value={form.longitude}
            onChange={onChange}
            placeholder={PLACEHOLDER_EXAMPLE_LONGITUDE}
          />
        </label>
      </div>
    </section>
  );
}
