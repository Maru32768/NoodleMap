import { describe, expect, it } from "vitest";
import { decideAdminMapPan } from "./admin-map.tsx";

describe("decideAdminMapPan", () => {
  it("pans once per selected shop coordinate and ignores revalidation with the same coordinates", () => {
    const first = decideAdminMapPan(null, { id: "a", lat: 35.6, lng: 139.7 });
    expect(first).toEqual({
      panTo: [35.6, 139.7],
      nextTarget: { id: "a", lat: 35.6, lng: 139.7 },
    });

    const unchanged = decideAdminMapPan(first.nextTarget, {
      id: "a",
      lat: 35.6,
      lng: 139.7,
    });
    expect(unchanged).toEqual({ panTo: null, nextTarget: first.nextTarget });

    const moved = decideAdminMapPan(unchanged.nextTarget, {
      id: "a",
      lat: 35.65,
      lng: 139.7,
    });
    expect(moved).toEqual({
      panTo: [35.65, 139.7],
      nextTarget: { id: "a", lat: 35.65, lng: 139.7 },
    });

    const switched = decideAdminMapPan(moved.nextTarget, {
      id: "b",
      lat: 35.7,
      lng: 139.8,
    });
    expect(switched).toEqual({
      panTo: [35.7, 139.8],
      nextTarget: { id: "b", lat: 35.7, lng: 139.8 },
    });

    const cleared = decideAdminMapPan(switched.nextTarget, undefined);
    expect(cleared).toEqual({ panTo: null, nextTarget: null });

    const reselected = decideAdminMapPan(cleared.nextTarget, {
      id: "b",
      lat: 35.7,
      lng: 139.8,
    });
    expect(reselected.panTo).toEqual([35.7, 139.8]);
  });
});
