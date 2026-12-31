import {
  DEFAULT_FILTERS,
  DEFAULT_MAP_VIEW,
  readSavedSearchState,
  writeSavedSearchState,
} from "@/features/search/search-state-storage.ts";
import { useSearchState } from "@/features/search/use-search-state.ts";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("useSearchState", () => {
  it("starts from defaults when nothing is saved", () => {
    const { result } = renderHook(() => useSearchState());

    expect(result.current.query).toBe("");
    expect(result.current.filters).toEqual(DEFAULT_FILTERS);
    expect(result.current.mapView).toEqual(DEFAULT_MAP_VIEW);
    expect(result.current.initialMapView).toEqual(DEFAULT_MAP_VIEW);
    expect(result.current.inViewport).toBe(true);
  });

  it("restores the previously saved state", () => {
    const saved = {
      query: "うどん",
      filters: { ...DEFAULT_FILTERS, ramen: false },
      mapView: { center: [34.3, 134.0] as [number, number], zoom: 12 },
      inViewport: false,
    };
    writeSavedSearchState(saved);

    const { result } = renderHook(() => useSearchState());

    expect(result.current.query).toBe(saved.query);
    expect(result.current.filters).toEqual(saved.filters);
    expect(result.current.initialMapView).toEqual(saved.mapView);
    expect(result.current.inViewport).toBe(false);
  });

  it("persists changes so the next meal record restores them", () => {
    const { result } = renderHook(() => useSearchState());

    act(() => {
      result.current.handleQueryChange("味噌");
      result.current.handleFilterChange("favMin", 80);
      result.current.handleMapViewChange({ center: [35, 139], zoom: 10 });
      result.current.handleInViewportChange(false);
    });

    expect(result.current.filters).toEqual({ ...DEFAULT_FILTERS, favMin: 80 });
    expect(result.current.inViewport).toBe(false);
    expect(readSavedSearchState()).toEqual({
      version: 6,
      query: "味噌",
      filters: { ...DEFAULT_FILTERS, favMin: 80 },
      mapView: { center: [35, 139], zoom: 10 },
      inViewport: false,
    });
  });

  it("clears the filters back to their defaults and keeps the query and この地図の範囲内", () => {
    const { result } = renderHook(() => useSearchState());

    act(() => {
      result.current.handleQueryChange("味噌");
      result.current.handleInViewportChange(false);
      result.current.handleFilterChange("udon", false);
      result.current.handleFilterChange("openAt", "now");
      result.current.handleFilterChange("tagIds", ["tag-picked"]);
    });
    act(() => result.current.handleFiltersReset());

    expect(result.current.filters).toEqual(DEFAULT_FILTERS);
    expect(result.current.query).toBe("味噌");
    expect(result.current.inViewport).toBe(false);
  });

  it("prunes deleted user tags only once the full tags list has loaded", () => {
    const saved = {
      query: "",
      filters: {
        ...DEFAULT_FILTERS,
        tagIds: ["system:open", "tag-kept", "tag-deleted"],
      },
      mapView: DEFAULT_MAP_VIEW,
      inViewport: true,
    };
    writeSavedSearchState(saved);

    const { result, rerender } = renderHook(
      ({ tags }: { tags?: readonly { id: string }[] }) => useSearchState(tags),
      {
        initialProps: {
          tags: undefined as readonly { id: string }[] | undefined,
        },
      },
    );

    expect(result.current.filters.tagIds).toEqual([
      "system:open",
      "tag-kept",
      "tag-deleted",
    ]);

    rerender({ tags: [{ id: "tag-kept" }, { id: "tag-other" }] });

    expect(result.current.filters.tagIds).toEqual(["system:open", "tag-kept"]);
    expect(readSavedSearchState()?.filters.tagIds).toEqual([
      "system:open",
      "tag-kept",
    ]);
  });
});
