import { useUserGeolocation } from "@/utils/use-user-geolocation.ts";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const originalGeolocation = Object.getOwnPropertyDescriptor(
  navigator,
  "geolocation",
);
const originalPermissions = Object.getOwnPropertyDescriptor(
  navigator,
  "permissions",
);

function restoreNavigator() {
  if (originalGeolocation) {
    Object.defineProperty(navigator, "geolocation", originalGeolocation);
  } else {
    Reflect.deleteProperty(navigator, "geolocation");
  }
  if (originalPermissions) {
    Object.defineProperty(navigator, "permissions", originalPermissions);
  } else {
    Reflect.deleteProperty(navigator, "permissions");
  }
}

function makePosition(latitude: number, longitude: number): GeolocationPosition {
  return {
    coords: {
      latitude,
      longitude,
      accuracy: 10,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
      toJSON: () => ({}),
    },
    timestamp: Date.now(),
    toJSON: () => ({}),
  };
}

function makePositionError(code: number): GeolocationPositionError {
  return {
    code,
    message: "",
    PERMISSION_DENIED: 1,
    POSITION_UNAVAILABLE: 2,
    TIMEOUT: 3,
  };
}

function stubPermissions(
  state: PermissionState | "reject" | "absent",
) {
  if (state === "absent") {
    Object.defineProperty(navigator, "permissions", {
      value: undefined,
      configurable: true,
    });
    return { setState: () => {} };
  }
  if (state === "reject") {
    Object.defineProperty(navigator, "permissions", {
      value: {
        query: vi.fn(() => Promise.reject(new Error("unsupported"))),
      },
      configurable: true,
    });
    return { setState: () => {} };
  }
  const listeners = new Set<EventListener>();
  const status = {
    state,
    addEventListener: vi.fn((type: string, cb: EventListener) => {
      if (type === "change") {
        listeners.add(cb);
      }
    }),
    removeEventListener: vi.fn((type: string, cb: EventListener) => {
      if (type === "change") {
        listeners.delete(cb);
      }
    }),
  };
  Object.defineProperty(navigator, "permissions", {
    value: {
      query: vi.fn(() => Promise.resolve(status)),
    },
    configurable: true,
  });
  return {
    setState(next: PermissionState) {
      status.state = next;
      for (const listener of listeners) {
        listener(new Event("change"));
      }
    },
  };
}

describe("useUserGeolocation", () => {
  afterEach(() => {
    restoreNavigator();
    vi.restoreAllMocks();
  });

  it("does not throw when navigator.geolocation is absent and reports unavailable on manual request", () => {
    Object.defineProperty(navigator, "geolocation", {
      value: undefined,
      configurable: true,
    });
    const onError = vi.fn();

    const { result } = renderHook(() => useUserGeolocation({ onError }));

    expect(result.current.coords).toBeUndefined();
    expect(result.current.isGeolocationAvailable).toBe(false);
    expect(onError).not.toHaveBeenCalled();

    act(() => {
      result.current.requestLocation();
    });
    expect(onError).toHaveBeenCalledWith("unavailable");
  });

  it("reads a single position via getCurrentPosition when watchPosition is false", async () => {
    const getCurrentPosition = vi.fn((success: PositionCallback) => {
      success(makePosition(34.7025, 135.4959));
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

  it.each(["prompt", "denied", "absent", "reject"] as const)(
    "does not start geolocation on mount when autoStartOnlyIfGranted is true and permission is %s",
    async (permissionState) => {
      stubPermissions(permissionState);
      const getCurrentPosition = vi.fn();
      const watchPosition = vi.fn(() => 1);
      Object.defineProperty(navigator, "geolocation", {
        value: {
          getCurrentPosition,
          watchPosition,
          clearWatch: vi.fn(),
        },
        configurable: true,
      });

      renderHook(() =>
        useUserGeolocation({
          watchPosition: true,
          autoStartOnlyIfGranted: true,
        }),
      );

      await act(async () => {
        await Promise.resolve();
      });
      expect(getCurrentPosition).not.toHaveBeenCalled();
      expect(watchPosition).not.toHaveBeenCalled();
    },
  );

  it("starts watching automatically on mount when permission is granted and clears watch id 0 on unmount", async () => {
    stubPermissions("granted");
    const getCurrentPosition = vi.fn();
    const watchPosition = vi.fn((success: PositionCallback) => {
      success(makePosition(35.6895, 139.7005));
      return 0;
    });
    const clearWatch = vi.fn();
    Object.defineProperty(navigator, "geolocation", {
      value: {
        getCurrentPosition,
        watchPosition,
        clearWatch,
      },
      configurable: true,
    });

    const { result, unmount } = renderHook(() =>
      useUserGeolocation({
        watchPosition: true,
        autoStartOnlyIfGranted: true,
      }),
    );

    await waitFor(() => expect(result.current.coords?.latitude).toBe(35.6895));
    expect(watchPosition).toHaveBeenCalledTimes(1);
    expect(getCurrentPosition).not.toHaveBeenCalled();

    unmount();
    expect(clearWatch).toHaveBeenCalledWith(0);
  });

  it("requests location on demand and retries after permission_denied, position_unavailable, and timeout errors", async () => {
    stubPermissions("prompt");
    let attempt = 0;
    const watchPosition = vi.fn(
      (success: PositionCallback, error?: PositionErrorCallback) => {
        attempt += 1;
        if (attempt === 1) {
          error?.(makePositionError(1));
        } else if (attempt === 2) {
          error?.(makePositionError(2));
        } else if (attempt === 3) {
          error?.(makePositionError(3));
        } else {
          success(makePosition(35.6812, 139.7671));
        }
        return attempt;
      },
    );
    const clearWatch = vi.fn();
    Object.defineProperty(navigator, "geolocation", {
      value: {
        getCurrentPosition: vi.fn(),
        watchPosition,
        clearWatch,
      },
      configurable: true,
    });

    const onError = vi.fn();
    const onPosition = vi.fn();
    const { result } = renderHook(() =>
      useUserGeolocation({
        watchPosition: true,
        autoStartOnlyIfGranted: true,
        onError,
        onPosition,
      }),
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(watchPosition).not.toHaveBeenCalled();

    act(() => result.current.requestLocation());
    expect(onError).toHaveBeenLastCalledWith("permission_denied");

    act(() => result.current.requestLocation());
    expect(onError).toHaveBeenLastCalledWith("unavailable");

    act(() => result.current.requestLocation());
    expect(onError).toHaveBeenLastCalledWith("unavailable");

    act(() => result.current.requestLocation());
    expect(watchPosition).toHaveBeenCalledTimes(4);
    expect(onPosition).toHaveBeenCalledWith(
      expect.objectContaining({ latitude: 35.6812, longitude: 139.7671 }),
    );
    expect(result.current.coords?.latitude).toBe(35.6812);
  });

  it("reports a denial that arrives as a permission change, once, and drops the cleared watch's late error", async () => {
    const permissions = stubPermissions("prompt");
    let lateError: PositionErrorCallback | undefined;
    const watchPosition = vi.fn(
      (_success: PositionCallback, error?: PositionErrorCallback) => {
        lateError = error;
        return 7;
      },
    );
    const clearWatch = vi.fn();
    Object.defineProperty(navigator, "geolocation", {
      value: { getCurrentPosition: vi.fn(), watchPosition, clearWatch },
      configurable: true,
    });
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useUserGeolocation({
        watchPosition: true,
        autoStartOnlyIfGranted: true,
        onError,
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });

    act(() => result.current.requestLocation());
    act(() => permissions.setState("denied"));
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith("permission_denied");

    act(() => lateError?.(makePositionError(1)));
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("keeps a new watch running when the watch it replaced reports late", async () => {
    stubPermissions("prompt");
    const watches: {
      success: PositionCallback;
      error?: PositionErrorCallback;
    }[] = [];
    const watchPosition = vi.fn(
      (success: PositionCallback, error?: PositionErrorCallback) => {
        watches.push({ success, error });
        return watches.length;
      },
    );
    const clearWatch = vi.fn();
    Object.defineProperty(navigator, "geolocation", {
      value: { getCurrentPosition: vi.fn(), watchPosition, clearWatch },
      configurable: true,
    });
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useUserGeolocation({
        watchPosition: true,
        autoStartOnlyIfGranted: true,
        onError,
      }),
    );
    await act(async () => {
      await Promise.resolve();
    });

    act(() => result.current.requestLocation());
    act(() => watches[0].error?.(makePositionError(3)));
    expect(clearWatch).toHaveBeenCalledWith(1);
    act(() => result.current.requestLocation());
    expect(watchPosition).toHaveBeenCalledTimes(2);

    act(() => watches[0].error?.(makePositionError(3)));
    act(() => watches[0].success(makePosition(1, 1)));
    expect(clearWatch).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(result.current.coords).toBeUndefined();

    act(() => watches[1].success(makePosition(35.6812, 139.7671)));
    expect(result.current.coords?.latitude).toBe(35.6812);
  });
});
