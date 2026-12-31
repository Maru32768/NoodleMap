import { toaster } from "@/components/ui/toaster.tsx";
import { FlyToLocationButton } from "@/features/map/fly-to-location-button.tsx";
import type { LocationTrackingMode } from "@/features/map/map-handle.ts";
import { renderWithProviders } from "@/test/render.tsx";
import {
  GEOLOCATION_PERMISSION_DENIED_MESSAGE,
  GEOLOCATION_UNAVAILABLE_MESSAGE,
  toastGeolocationError,
} from "@/utils/toast.ts";
import { useUserGeolocation } from "@/utils/use-user-geolocation.ts";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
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

function LocationTrackingHarness() {
  const [mode, setMode] = useState<LocationTrackingMode>("off");
  const modeRef = useRef<LocationTrackingMode>("off");
  const { coords, requestLocation } = useUserGeolocation({
    watchPosition: true,
    autoStartOnlyIfGranted: true,
    onPosition: () => {
      if (modeRef.current === "locating") {
        modeRef.current = "follow";
        setMode("follow");
      }
    },
    onError: (reason) => {
      if (modeRef.current === "locating") {
        modeRef.current = "off";
        setMode("off");
        toastGeolocationError(reason);
      }
    },
  });

  return (
    <FlyToLocationButton
      trackingMode={mode}
      onClick={() => {
        if (coords) {
          modeRef.current = "follow";
          setMode("follow");
          return;
        }
        if (modeRef.current === "locating") {
          return;
        }
        modeRef.current = "locating";
        setMode("locating");
        requestLocation();
      }}
    />
  );
}

describe("FlyToLocationButton", () => {
  afterEach(() => {
    act(() => toaster.remove());
    restoreNavigator();
    vi.restoreAllMocks();
  });

  it("exposes Japanese aria-label, pressed/busy states, spinner, and distinct icon shapes across modes", () => {
    const { rerender } = renderWithProviders(
      <FlyToLocationButton trackingMode="off" onClick={vi.fn()} />,
    );

    const button = screen.getByRole("button", { name: "現在地を表示" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveAttribute("aria-busy", "false");
    const offPath = button.querySelector("svg path")?.getAttribute("d");
    expect(offPath).toBeTruthy();

    rerender(<FlyToLocationButton trackingMode="locating" onClick={vi.fn()} />);
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAccessibleName("現在地を取得中");
    expect(button.querySelector("svg")).toBeNull();

    rerender(<FlyToLocationButton trackingMode="follow" onClick={vi.fn()} />);
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).toHaveAttribute("aria-busy", "false");
    const followPath = button.querySelector("svg path")?.getAttribute("d");
    expect(followPath).toBeTruthy();
    expect(followPath).not.toBe(offPath);
  });

  it("waits until click when permission is not granted, then shows distinct toasts on denial vs failure and succeeds on retry", async () => {
    Object.defineProperty(navigator, "permissions", {
      value: {
        query: vi.fn(() => Promise.resolve({ state: "prompt" })),
      },
      configurable: true,
    });

    let pendingSuccess: PositionCallback | null = null;
    let pendingError: PositionErrorCallback | null = null;
    const watchPosition = vi.fn(
      (success: PositionCallback, error?: PositionErrorCallback) => {
        pendingSuccess = success;
        pendingError = error ?? null;
        return 1;
      },
    );
    const getCurrentPosition = vi.fn();
    Object.defineProperty(navigator, "geolocation", {
      value: {
        getCurrentPosition,
        watchPosition,
        clearWatch: vi.fn(),
      },
      configurable: true,
    });

    renderWithProviders(<LocationTrackingHarness />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(watchPosition).not.toHaveBeenCalled();

    const button = screen.getByRole("button", { name: "現在地を表示" });

    // 1. Permission denied shows the permission-denied toast.
    await userEvent.click(button);
    expect(watchPosition).toHaveBeenCalledTimes(1);
    expect(button).toHaveAttribute("aria-busy", "true");
    act(() => {
      pendingError?.(makePositionError(1));
    });
    expect(button).toHaveAttribute("aria-busy", "false");
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(
      await screen.findByText(GEOLOCATION_PERMISSION_DENIED_MESSAGE),
    ).toBeVisible();

    // 2. Retry fails with timeout -> shows the unavailable toast.
    await userEvent.click(button);
    expect(watchPosition).toHaveBeenCalledTimes(2);
    expect(button).toHaveAttribute("aria-busy", "true");
    act(() => {
      pendingError?.(makePositionError(3));
    });
    expect(button).toHaveAttribute("aria-busy", "false");
    expect(
      await screen.findByText(GEOLOCATION_UNAVAILABLE_MESSAGE),
    ).toBeVisible();

    // 3. Second retry succeeds -> enters follow mode.
    await userEvent.click(button);
    expect(watchPosition).toHaveBeenCalledTimes(3);
    expect(button).toHaveAttribute("aria-busy", "true");
    act(() => {
      pendingSuccess?.(makePosition(35.6895, 139.7005));
    });
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-pressed", "true");
    });
    expect(button).toHaveAttribute("aria-busy", "false");
  });
});
