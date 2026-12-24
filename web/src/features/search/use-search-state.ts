import {
  DEFAULT_FILTERS,
  DEFAULT_MAP_VIEW,
  MapView,
  pruneDeletedTagIds,
  readSavedSearchState,
  writeSavedSearchState,
} from "@/features/search/search-state-storage.ts";
import {
  parseSearchUrlState,
  stripShopParam,
  type ZineHeaderInfo,
} from "@/features/search/search-url.ts";
import { SearchFilters } from "@/features/search/utils.ts";
import { useCallback, useEffect, useMemo, useState } from "react";

function readFallbackState() {
  const saved = readSavedSearchState();
  return {
    query: saved?.query ?? "",
    filters: saved?.filters ?? DEFAULT_FILTERS,
    mapView: saved?.mapView ?? DEFAULT_MAP_VIEW,
  };
}

export function useSearchState(
  tags?: readonly { id: string }[],
  urlSearch = "",
) {
  const normalizedUrlSearch = stripShopParam(urlSearch);
  const [initialState] = useState(() =>
    parseSearchUrlState(normalizedUrlSearch, readFallbackState()),
  );

  const [query, setQuery] = useState(initialState.query);
  const [filters, setFilters] = useState<SearchFilters>(initialState.filters);
  const initialMapView = initialState.mapView;
  const [mapView, setMapView] = useState<MapView>(initialMapView);
  const [zine, setZine] = useState<ZineHeaderInfo | null>(initialState.zine);
  const [syncedUrlSearch, setSyncedUrlSearch] = useState(normalizedUrlSearch);

  if (syncedUrlSearch !== normalizedUrlSearch) {
    const wasZine = parseSearchUrlState(syncedUrlSearch, {
      query: "",
      filters: DEFAULT_FILTERS,
      mapView: DEFAULT_MAP_VIEW,
    }).isZine;
    setSyncedUrlSearch(normalizedUrlSearch);

    const fallback = readFallbackState();
    const next = parseSearchUrlState(normalizedUrlSearch, fallback);
    if (next.hasUrlOverrides) {
      setQuery(next.query);
      setFilters(next.filters);
      setMapView(next.mapView);
      setZine(next.zine);
    } else if (wasZine) {
      setQuery(fallback.query);
      setFilters(fallback.filters);
      setMapView(fallback.mapView);
      setZine(null);
    }
  }

  const effectiveFilters = useMemo(() => {
    if (tags === undefined) {
      return filters;
    }
    const pruned = pruneDeletedTagIds(filters.tagIds, tags);
    return pruned === filters.tagIds ? filters : { ...filters, tagIds: pruned };
  }, [filters, tags]);

  useEffect(() => {
    // Viewing a shared Zine URL must not overwrite the visitor's own saved map state.
    if (zine !== null) {
      return;
    }
    writeSavedSearchState({
      query,
      filters: effectiveFilters,
      mapView,
    });
  }, [query, effectiveFilters, mapView, zine]);

  const handleFilterChange = useCallback(
    <K extends keyof SearchFilters>(key: K, value: SearchFilters[K]) => {
      setFilters((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const handleMapViewChange = useCallback((view: MapView) => {
    setMapView(view);
  }, []);

  return {
    filters: effectiveFilters,
    handleFilterChange,
    handleMapViewChange,
    handleQueryChange: setQuery,
    initialInViewport: !initialState.viewportOff,
    initialMapView,
    initialUrlBounds: initialState.bounds,
    mapView,
    query,
    zine,
  };
}
