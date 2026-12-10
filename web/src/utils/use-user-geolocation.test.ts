import { useUserGeolocation } from "@/utils/use-user-geolocation.ts";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const originalGeolocation = Object.getOwnPropertyDescriptor(
  navigator,
  "geolocation",
);

function restoreGeolocation() {
  if (originalGeolocation) {
    Object.defineProperty(navigator, "geolocation", originalGeolocation);
  } else {
    Reflect.deleteProperty(navigator, "geolocation");
  }
}

describe("useUserGeolocation", () => {
  afterEach(() => {
    restoreGeolocation();
    vi.restoreAllMocks();
  });

  it("does not throw when navigator.geolocation is absent", () => {
    Object.defineProperty(navigator, "geolocation", {
      value: undefined,
      configurable: true,
    });

    const { result } = renderHook(() => useUserGeolocation());

    expect(result.current.coords).toBeUndefined();
    expect(result.current.isGeolocationAvailable).toBe(false);
  });

  it("reads a single position via getCurrentPosition when watchPosition is false", async () => {
    const getCurrentPosition = vi.fn((success: PositionCallback) => {
      success({
        coords: {
          latitude: 34.7025,
          longitude: 135.4959,
          accuracy: 10,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: Date.now(),
        toJSON: () => ({}),
      });
    });
    const watchPosition = vi.fn();
    Object.defineProperty(navigator, "geolocation", {
      value: {
        getCurrentPosition,
        watchPosition,
        clearWatch: vi.fn(),
      },
      configurable: true,
    });

    const { result } = renderHook(() =>
      useUserGeolocation({ watchPosition: false }),
    );

    await waitFor(() => expect(result.current.coords?.latitude).toBe(34.7025));
    expect(result.current.coords?.longitude).toBe(135.4959);
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(watchPosition).not.toHaveBeenCalled();
  });
});
