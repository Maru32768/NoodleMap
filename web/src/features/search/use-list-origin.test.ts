import { useListOrigin } from "@/features/search/use-list-origin.ts";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("useListOrigin", () => {
  const start: [number, number] = [35.69, 139.7];
  const here = { lat: 34.7, lng: 135.5 };

  it("starts at the given map center", () => {
    const { result } = renderHook(() => useListOrigin(start));

    expect(result.current.origin).toEqual({ lat: 35.69, lng: 139.7 });
    expect(result.current.fromLocation).toBe(false);
  });

  it("follows the center the user moves the map to", () => {
    const { result } = renderHook(() => useListOrigin(start));

    act(() => result.current.handleUserMove([35.0, 139.0]));

    expect(result.current.origin).toEqual({ lat: 35.0, lng: 139.0 });
  });

  it("measures from the location where following starts, and returns to the map's center once it stops", () => {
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

  it("keeps the origin object while nothing changes, so the sorted list is not recomputed", () => {
    const { result, rerender } = renderHook(() => useListOrigin(start));
    const first = result.current.origin;

    rerender();

    expect(result.current.origin).toBe(first);
  });
});
