import { useCallback, useEffect, useRef, useState } from "react";
import { searchLocations } from "@/core/services";
import type { SearchResult } from "@/features/location/domain/types";
import { researchLocations } from "../infrastructure/locationResearchApi";

interface UseLocationAutocompleteOptions {
  enableResearch?: boolean;
}

interface UseLocationAutocompleteReturn {
  locationSuggestions: SearchResult[];
  isLocationSearching: boolean;
  isResearching: boolean;
  researchError: string;
  clearLocationSuggestions: () => void;
  searchNow: (query: string) => Promise<void>;
  researchNow: (query: string) => Promise<void>;
}

const DEBOUNCE_DELAY_MS = 450;
const MIN_AUTO_RESEARCH_LENGTH = 3;

export function useLocationAutocomplete(
  locationInput: string,
  isFocused: boolean,
  options?: UseLocationAutocompleteOptions,
): UseLocationAutocompleteReturn {
  const enableResearch = Boolean(options?.enableResearch);
  const [locationSuggestions, setLocationSuggestions] = useState<
    SearchResult[]
  >([]);
  const [isLocationSearching, setIsLocationSearching] = useState(false);
  const [isResearching, setIsResearching] = useState(false);
  const [researchError, setResearchError] = useState("");
  const latestQueryRef = useRef("");
  const debounceIdRef = useRef<number | undefined>(undefined);
  const abortRef = useRef<AbortController | null>(null);

  const runResearch = useCallback(
    async (query: string, existingController?: AbortController) => {
      const q = String(query ?? "").trim();
      if (q.length < 2) {
        setLocationSuggestions([]);
        setResearchError("");
        return;
      }

      let controller = existingController;
      if (!controller) {
        abortRef.current?.abort();
        controller = new AbortController();
        abortRef.current = controller;
        latestQueryRef.current = q;
      }

      setLocationSuggestions([]);
      setIsResearching(true);
      setResearchError("");

      try {
        const researched = await researchLocations(q, controller.signal);
        if (latestQueryRef.current === q) {
          setLocationSuggestions(researched);
          if (researched.length === 0) {
            setResearchError(`No matching places or trails found for "${q}".`);
          }
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        if (latestQueryRef.current === q) {
          setResearchError(
            err instanceof Error
              ? err.message
              : "Could not research that place right now.",
          );
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        if (latestQueryRef.current === q) {
          setIsResearching(false);
        }
      }
    },
    [],
  );

  const performSearch = useCallback(
    async (query: string) => {
      const q = String(query ?? "").trim();
      if (q.length < 2) {
        setLocationSuggestions([]);
        setResearchError("");
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      latestQueryRef.current = q;
      setIsLocationSearching(true);
      setIsResearching(false);
      setResearchError("");

      let shouldAutoResearch = false;

      try {
        const results = await searchLocations(q, 6, controller.signal);
        if (latestQueryRef.current === q) {
          setLocationSuggestions(results);
          if (
            enableResearch &&
            results.length === 0 &&
            q.length >= MIN_AUTO_RESEARCH_LENGTH
          ) {
            shouldAutoResearch = true;
          }
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        if (latestQueryRef.current === q) {
          setLocationSuggestions([]);
          if (enableResearch && q.length >= MIN_AUTO_RESEARCH_LENGTH) {
            shouldAutoResearch = true;
          }
        }
      } finally {
        if (latestQueryRef.current === q) {
          setIsLocationSearching(false);
        }
        if (!shouldAutoResearch && abortRef.current === controller) {
          abortRef.current = null;
        }
      }

      if (shouldAutoResearch && !controller.signal.aborted && latestQueryRef.current === q) {
        await runResearch(q, controller);
      }
    },
    [enableResearch, runResearch],
  );

  const searchNow = useCallback(
    async (query: string) => {
      window.clearTimeout(debounceIdRef.current);
      debounceIdRef.current = undefined;
      await performSearch(query);
    },
    [performSearch],
  );

  const researchNow = useCallback(
    async (query: string) => {
      window.clearTimeout(debounceIdRef.current);
      debounceIdRef.current = undefined;
      if (!enableResearch) {
        await performSearch(query);
        return;
      }
      setIsLocationSearching(false);
      await runResearch(query);
    },
    [enableResearch, performSearch, runResearch],
  );

  useEffect(() => {
    const query = String(locationInput ?? "").trim();
    if (!isFocused || query.length < 2) {
      latestQueryRef.current = "";
      setLocationSuggestions([]);
      setIsLocationSearching(false);
      setIsResearching(false);
      setResearchError("");
      return undefined;
    }

    let cancelled = false;
    debounceIdRef.current = window.setTimeout(() => {
      if (!cancelled) {
        void performSearch(query);
      }
    }, DEBOUNCE_DELAY_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(debounceIdRef.current);
      debounceIdRef.current = undefined;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [locationInput, isFocused, performSearch]);

  const clearLocationSuggestions = useCallback(() => {
    setLocationSuggestions([]);
    setResearchError("");
  }, []);

  return {
    locationSuggestions,
    isLocationSearching,
    isResearching,
    researchError,
    clearLocationSuggestions,
    searchNow,
    researchNow,
  };
}
