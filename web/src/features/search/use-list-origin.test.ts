import type { MapCenter } from "@/features/search/search-state-storage.ts";
import { useListOrigin } from "@/features/search/use-list-origin.ts";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("useListOrigin", () => {
  const start: MapCenter = [35.69, 139.7];
  const here = { lat: 34.7, lng: 135.5 };

  it("measures from the map's saved center, wherever a move or a selection puts it", () => {
    const { result, rerender } = renderHook(
      ({ center }) => useListOrigin(center),
      { initialProps: { center: start } },
    );
    expect(result.current.origin).toEqual({ lat: 35.69, lng: 139.7 });
    expect(result.current.fromLocation).toBe(false);

    rerender({ center: [35.0, 139.0] });

    expect(result.current.origin).toEqual({ lat: 35.0, lng: 139.0 });
  });

  it("measures from the user's location while following it, and from the map again once that stops", () => {
    const { result } = renderHook(() => useListOrigin(start));

    act(() => result.current.handleTrackingModeChange("locating", null));
    expect(result.current.fromLocation).toBe(false);

    act(() => result.current.handleTrackingModeChange("follow", here));
    expect(result.current.origin).toEqual(here);
    expect(result.current.fromLocation).toBe(true);

    act(() => result.current.handleTrackingModeChange("off", here));
    expect(result.current.origin).toEqual({ lat: 35.69, lng: 139.7 });
    expect(result.current.fromLocation).toBe(false);
  });

  it("holds still through GPS jitter and moves once the user has walked on", () => {
    const { result } = renderHook(() => useListOrigin(start));
    act(() => result.current.handleTrackingModeChange("follow", here));
    const held = result.current.origin;

    // About 22m north.
    act(() =>
      result.current.handleTrackingModeChange("follow", {
        lat: 34.7002,
        lng: 135.5,
      }),
    );
    expect(result.current.origin).toBe(held);

    // About 110m north.
    const walked = { lat: 34.701, lng: 135.5 };
    act(() => result.current.handleTrackingModeChange("follow", walked));
    expect(result.current.origin).toEqual(walked);
  });

  it("keeps the origin object while nothing changes, so the sorted list is not recomputed", () => {
    const { result, rerender } = renderHook(() => useListOrigin(start));
    const first = result.current.origin;

    rerender();

    expect(result.current.origin).toBe(first);
  });
});
