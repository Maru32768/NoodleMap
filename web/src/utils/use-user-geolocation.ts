import type { GeolocationErrorReason } from "@/utils/toast.ts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

const GEOLOCATION_POSITION_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  maximumAge: 0,
  timeout: 15_000,
};

const PERMISSION_DENIED_CODE = 1;

function hasGeolocationProvider(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.geolocation?.getCurrentPosition === "function" &&
    typeof navigator.geolocation?.watchPosition === "function"
  );
}

function toErrorReason(
  error: Pick<GeolocationPositionError, "code"> | undefined,
): GeolocationErrorReason {
  return error?.code === PERMISSION_DENIED_CODE
    ? "permission_denied"
    : "unavailable";
}

export interface UseUserGeolocationOptions {
  watchPosition?: boolean;
  /**
   * When true, only starts reading on mount if Permissions API reports
   * `"granted"`. Otherwise waits until `requestLocation()` is called.
   */
  autoStartOnlyIfGranted?: boolean;
  onPosition?: (coords: GeolocationCoordinates) => void;
  onError?: (reason: GeolocationErrorReason) => void;
}

/**
 * Wraps the Geolocation API safely when `navigator.geolocation` is absent
 * (e.g. non-secure contexts or stripped webviews).
 */
export function useUserGeolocation({
  watchPosition = false,
  autoStartOnlyIfGranted = false,
  onPosition,
  onError,
}: UseUserGeolocationOptions = {}) {
  const isGeolocationAvailable = hasGeolocationProvider();
  const [coords, setCoords] = useState<GeolocationCoordinates>();
  const watchRef = useRef<{ id: number | null } | null>(null);
  const hasCoordsRef = useRef(false);
  const mountedRef = useRef(true);
  const callbacksRef = useRef({ onPosition, onError });

  useLayoutEffect(() => {
    callbacksRef.current = { onPosition, onError };
  });

  const clearWatch = useCallback(() => {
    const watch = watchRef.current;
    watchRef.current = null;
    if (watch && watch.id !== null) {
      navigator.geolocation?.clearWatch?.(watch.id);
    }
  }, []);

  const start = useCallback(
    ({ notifyIfUnavailable }: { notifyIfUnavailable: boolean }) => {
      if (!hasGeolocationProvider()) {
        if (notifyIfUnavailable) {
          callbacksRef.current.onError?.("unavailable");
        }
        return;
      }

      if (watchPosition) {
        if (watchRef.current) {
          return;
        }
        // A cleared watch can still deliver a callback; it must not touch the watch that replaced it.
        const watch: { id: number | null } = { id: null };
        watchRef.current = watch;
        const isCurrent = () => mountedRef.current && watchRef.current === watch;
        const handleSuccess: PositionCallback = (position) => {
          if (!isCurrent()) {
            return;
          }
          hasCoordsRef.current = true;
          setCoords(position.coords);
          callbacksRef.current.onPosition?.(position.coords);
        };
        const handleError: PositionErrorCallback = (error) => {
          if (!isCurrent()) {
            return;
          }
          const reason = toErrorReason(error);
          if (reason === "permission_denied") {
            hasCoordsRef.current = false;
            setCoords(undefined);
            clearWatch();
          } else if (!hasCoordsRef.current) {
            clearWatch();
          }
          callbacksRef.current.onError?.(reason);
        };
        const id = navigator.geolocation.watchPosition(
          handleSuccess,
          handleError,
          GEOLOCATION_POSITION_OPTIONS,
        );
        if (watchRef.current === watch) {
          watch.id = id;
        } else {
          // An error delivered during the call dropped this watch before it had an id.
          navigator.geolocation.clearWatch?.(id);
        }
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (position) => {
          if (!mountedRef.current) {
            return;
          }
          hasCoordsRef.current = true;
          setCoords(position.coords);
          callbacksRef.current.onPosition?.(position.coords);
        },
        (error) => {
          if (!mountedRef.current) {
            return;
          }
          const reason = toErrorReason(error);
          if (reason === "permission_denied") {
            hasCoordsRef.current = false;
            setCoords(undefined);
          }
          callbacksRef.current.onError?.(reason);
        },
        GEOLOCATION_POSITION_OPTIONS,
      );
    },
    [watchPosition, clearWatch],
  );

  useEffect(() => {
    mountedRef.current = true;
    if (!hasGeolocationProvider()) {
      return () => {
        mountedRef.current = false;
      };
    }

    if (!autoStartOnlyIfGranted) {
      start({ notifyIfUnavailable: false });
      return () => {
        mountedRef.current = false;
        clearWatch();
      };
    }

    let cancelled = false;
    let permissionStatus: PermissionStatus | null = null;
    const handlePermissionChange = () => {
      if (cancelled || !permissionStatus) {
        return;
      }
      if (permissionStatus.state === "granted") {
        start({ notifyIfUnavailable: false });
      } else if (permissionStatus.state === "denied") {
        hasCoordsRef.current = false;
        setCoords(undefined);
        clearWatch();
        // The browser may never deliver an error to the watch just cleared.
        callbacksRef.current.onError?.("permission_denied");
      }
    };

    if (typeof navigator.permissions?.query === "function") {
      navigator.permissions
        .query({ name: "geolocation" })
        .then((status) => {
          if (cancelled) {
            return;
          }
          permissionStatus = status;
          if (status.state === "granted") {
            start({ notifyIfUnavailable: false });
          }
          if (typeof status.addEventListener === "function") {
            status.addEventListener("change", handlePermissionChange);
          }
        })
        .catch(() => {
          // Treat Permissions API query errors as not granted and wait for a manual request.
        });
    }

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (
        permissionStatus &&
        typeof permissionStatus.removeEventListener === "function"
      ) {
        permissionStatus.removeEventListener("change", handlePermissionChange);
      }
      clearWatch();
    };
  }, [autoStartOnlyIfGranted, start, clearWatch]);

  const requestLocation = useCallback(() => {
    start({ notifyIfUnavailable: true });
  }, [start]);

  return {
    coords,
    isGeolocationAvailable,
    requestLocation,
  };
}
