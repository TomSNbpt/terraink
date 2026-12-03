import { useEffect, useState } from "react";
import { trackEvent } from "@/core/services";
import { CloseIcon, HistoryIcon } from "@/shared/ui/Icons";
import type {
  LocationCategory,
  RecentLocation,
  SearchResult,
} from "../domain/types";

const VISIBLE_RECENT_COUNT = 5;

const CATEGORY_LABELS: Record<LocationCategory, string> = {
  trail: "Trail",
  park: "Park",
  mountain: "Mountain",
  water: "Water",
  region: "Region",
  landmark: "Landmark",
  event: "Event",
  city: "Place",
};

interface LocationSuggestionsDropdownProps {
  query: string;
  isFocused: boolean;
  suggestions: SearchResult[];
  isSearching: boolean;
  onSelect: (suggestion: SearchResult) => void;
  recent: RecentLocation[];
  onRecentSelect: (entry: RecentLocation) => void;
  onRecentRemove: (id: string) => void;
  onClearRecent: () => void;
  /** Maps to the location-* vs startup-location-* CSS class families. */
  variant?: "bar" | "startup";
  enableResearch?: boolean;
  isResearching?: boolean;
  researchError?: string;
  onResearchClick?: (query: string) => void;
}

/**
 * Shared suggestions dropdown for all three search surfaces
 * (DesktopLocationBar, LocationSection, StartupLocationModal).
 * Live results when the query is searchable; otherwise the persisted
 * recent-locations history with show-more / delete / clear actions.
 * All interactions fire on mousedown (with preventDefault) so the input
 * never blurs before the action lands — same pattern as the old inline lists.
 */
export default function LocationSuggestionsDropdown({
  query,
  isFocused,
  suggestions,
  isSearching,
  onSelect,
  recent,
  onRecentSelect,
  onRecentRemove,
  onClearRecent,
  variant = "bar",
  enableResearch = false,
  isResearching = false,
  researchError = "",
  onResearchClick,
}: LocationSuggestionsDropdownProps) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!isFocused) setExpanded(false);
  }, [isFocused]);

  const trimmedQuery = query.trim();
  const isLiveMode = trimmedQuery.length >= 2;
  const prefix = variant === "startup" ? "startup-location" : "location";

  const hasResearchedSuggestions = suggestions.some(
    (item) => item.source === "research",
  );
  const showResearchTrigger =
    enableResearch &&
    Boolean(onResearchClick) &&
    isLiveMode &&
    !isResearching &&
    !hasResearchedSuggestions;

  if (!isFocused) return null;
  if (
    isLiveMode &&
    suggestions.length === 0 &&
    !isResearching &&
    !researchError &&
    !(enableResearch && (isSearching || showResearchTrigger))
  ) {
    return null;
  }
  if (!isLiveMode && recent.length === 0) return null;

  const visibleRecent = expanded
    ? recent
    : recent.slice(0, VISIBLE_RECENT_COUNT);

  return (
    <ul className={`${prefix}-suggestions`} role="listbox">
      {isLiveMode ? (
        <>
          {hasResearchedSuggestions ? (
            <li className="location-suggestion-section-label">
              Researched places &amp; trails
            </li>
          ) : null}
          {suggestions.map((suggestion) => {
            const isResearched = suggestion.source === "research";
            const categoryLabel = suggestion.category
              ? CATEGORY_LABELS[suggestion.category]
              : null;
            return (
              <li key={suggestion.id}>
                <button
                  type="button"
                  className={`${prefix}-suggestion${isResearched ? " location-suggestion--researched" : ""}`}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    onSelect(suggestion);
                  }}
                >
                  {isResearched ? (
                    <span className="location-suggestion-research-body">
                      <span className="location-suggestion-title-row">
                        <span className="location-suggestion-title">
                          {suggestion.city || suggestion.label}
                        </span>
                        {categoryLabel ? (
                          <span className="location-suggestion-badge">
                            {categoryLabel}
                          </span>
                        ) : null}
                      </span>
                      <span className="location-suggestion-meta">
                        {[suggestion.subtitle, suggestion.summary]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                  ) : (
                    suggestion.label
                  )}
                </button>
              </li>
            );
          })}
          {isResearching ? (
            <li className={`${prefix}-suggestion-status location-suggestion-status--research`}>
              Researching &ldquo;{trimmedQuery}&rdquo;...
            </li>
          ) : isSearching ? (
            <li className={`${prefix}-suggestion-status`}>Searching...</li>
          ) : null}
          {researchError && !isResearching ? (
            <li className={`${prefix}-suggestion-status location-suggestion-status--error`}>
              {researchError}
            </li>
          ) : null}
          {showResearchTrigger ? (
            <li className="location-research-trigger-row">
              <button
                type="button"
                className="location-suggestions-action location-research-trigger"
                onMouseDown={(event) => {
                  event.preventDefault();
                  onResearchClick?.(trimmedQuery);
                }}
              >
                <span className="location-research-trigger-title">
                  Research &ldquo;{trimmedQuery}&rdquo;
                </span>
                <span className="location-research-trigger-hint">
                  Find full trails, parks, mountains &amp; landmarks
                </span>
              </button>
            </li>
          ) : null}
        </>
      ) : (
        <>
          {visibleRecent.map((entry, index) => (
            <li key={entry.id} className="location-recent-row">
              <button
                type="button"
                className={`${prefix}-suggestion location-recent-select`}
                onMouseDown={(event) => {
                  event.preventDefault();
                  trackEvent("recent_location_selected", { index });
                  onRecentSelect(entry);
                }}
              >
                <HistoryIcon className="location-recent-icon" aria-hidden="true" />
                <span className="location-recent-label">{entry.label}</span>
              </button>
              <button
                type="button"
                className="location-recent-remove"
                aria-label={`Remove ${entry.label} from history`}
                title="Remove from history"
                onMouseDown={(event) => {
                  event.preventDefault();
                  onRecentRemove(entry.id);
                }}
              >
                <CloseIcon />
              </button>
            </li>
          ))}
          {recent.length > VISIBLE_RECENT_COUNT ? (
            <li>
              <button
                type="button"
                className="location-suggestions-action"
                onMouseDown={(event) => {
                  event.preventDefault();
                  setExpanded((value) => !value);
                }}
              >
                {expanded ? "Show less" : "Show more"}
              </button>
            </li>
          ) : null}
          <li>
            <button
              type="button"
              className="location-suggestions-action location-suggestions-action--danger"
              onMouseDown={(event) => {
                event.preventDefault();
                onClearRecent();
              }}
            >
              Clear history
            </button>
          </li>
        </>
      )}
    </ul>
  );
}
