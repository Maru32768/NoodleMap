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
  });

  it("restores the previously saved state", () => {
    const saved = {
      query: "うどん",
      filters: { ...DEFAULT_FILTERS, ramen: false },
      mapView: { center: [34.3, 134.0] as [number, number], zoom: 12 },
    };
    writeSavedSearchState(saved);

    const { result } = renderHook(() => useSearchState());

    expect(result.current.query).toBe(saved.query);
    expect(result.current.filters).toEqual(saved.filters);
    expect(result.current.initialMapView).toEqual(saved.mapView);
  });

  it("persists changes so the next meal record restores them", () => {
    const { result } = renderHook(() => useSearchState());

    act(() => {
      result.current.handleQueryChange("味噌");
      result.current.handleFilterChange("favMin", 80);
      result.current.handleMapViewChange({ center: [35, 139], zoom: 10 });
    });

    expect(result.current.filters).toEqual({ ...DEFAULT_FILTERS, favMin: 80 });
    expect(readSavedSearchState()).toEqual({
      version: 6,
      query: "味噌",
      filters: { ...DEFAULT_FILTERS, favMin: 80 },
      mapView: { center: [35, 139], zoom: 10 },
    });
  });

  it("prunes deleted user tags only once the full tags list has loaded", () => {
    const saved = {
      query: "",
      filters: {
        ...DEFAULT_FILTERS,
        tagIds: ["system:open", "tag-kept", "tag-deleted"],
      },
      mapView: DEFAULT_MAP_VIEW,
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

  it("keeps viewer edits when selecting or closing a shop while viewing a zine", () => {
    const zineSearch = "?zine=1&title=test&cat=udon";
    const { result, rerender } = renderHook(
      ({ search }: { search: string }) => useSearchState(undefined, search),
      { initialProps: { search: zineSearch } },
    );

    expect(result.current.zine?.title).toBe("test");
    expect(result.current.filters.ramen).toBe(false);

    act(() => {
      result.current.handleQueryChange("手打ち");
      result.current.handleFilterChange("favMin", 80);
    });

    // Opening a shop appends ?shop=... without changing the zine filters.
    rerender({ search: `${zineSearch}&shop=shop-123` });
    expect(result.current.query).toBe("手打ち");
    expect(result.current.filters.favMin).toBe(80);

    // Closing the shop removes ?shop=... and still preserves viewer edits.
    rerender({ search: zineSearch });
    expect(result.current.query).toBe("手打ち");
    expect(result.current.filters.favMin).toBe(80);
  });
});
