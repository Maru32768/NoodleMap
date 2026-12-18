export function isValidLatLng(
  point: { lat: number; lng: number } | null | undefined,
): point is { lat: number; lng: number } {
  return (
    !!point &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng) &&
    point.lat >= -90 &&
    point.lat <= 90 &&
    point.lng >= -180 &&
    point.lng <= 180
  );
}
