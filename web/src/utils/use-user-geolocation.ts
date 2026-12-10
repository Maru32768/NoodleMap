import { useGeolocated } from "react-geolocated";

function hasGeolocationProvider(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.geolocation?.getCurrentPosition === "function" &&
    typeof navigator.geolocation?.watchPosition === "function"
  );
}

/**
 * Wraps `useGeolocated` safely when `navigator.geolocation` is absent
 * (e.g. non-secure contexts or stripped webviews), where `useGeolocated`
 * otherwise throws on mount.
 */
export function useUserGeolocation({
  watchPosition = false,
}: {
  watchPosition?: boolean;
} = {}) {
  const available = hasGeolocationProvider();
  return useGeolocated({
    watchPosition,
    watchLocationPermissionChange: available,
    suppressLocationOnMount: !available,
  });
}
