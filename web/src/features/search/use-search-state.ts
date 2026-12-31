import {
  DEFAULT_FILTERS,
  DEFAULT_MAP_VIEW,
  MapView,
  pruneDeletedTagIds,
  readSavedSearchState,
  writeSavedSearchState,
} from "@/features/search/search-state-storage.ts";
import { SearchFilters } from "@/features/search/utils.ts";
import { useCallback, useEffect, useMemo, useState } from "react";

export function useSearchState(tags?: readonly { id: string }[]) {
  const [savedState] = useState(() => readSavedSearchState());

  const [query, setQuery] = useState(savedState?.query ?? "");
  const [filters, setFilters] = useState<SearchFilters>(
    savedState?.filters ?? DEFAULT_FILTERS,
  );
  const initialMapView = savedState?.mapView ?? DEFAULT_MAP_VIEW;
  const [mapView, setMapView] = useState<MapView>(initialMapView);
  const [inViewport, setInViewport] = useState(savedState?.inViewport ?? true);

  const effectiveFilters = useMemo(() => {
    if (tags === undefined) {
      return filters;
    }
    const pruned = pruneDeletedTagIds(filters.tagIds, tags);
    return pruned === filters.tagIds ? filters : { ...filters, tagIds: pruned };
  }, [filters, tags]);

  useEffect(() => {
    writeSavedSearchState({
      query,
      filters: effectiveFilters,
      mapView,
      inViewport,
    });
  }, [query, effectiveFilters, mapView, inViewport]);

  const handleFilterChange = useCallback(
    <K extends keyof SearchFilters>(key: K, value: SearchFilters[K]) => {
      setFilters((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const handleFiltersReset = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
  }, []);

  const handleMapViewChange = useCallback((view: MapView) => {
    setMapView(view);
  }, []);

  return {
    filters: effectiveFilters,
    handleFilterChange,
    handleFiltersReset,
    handleInViewportChange: setInViewport,
    handleMapViewChange,
    handleQueryChange: setQuery,
    inViewport,
    initialMapView,
    mapView,
    query,
  };
}
