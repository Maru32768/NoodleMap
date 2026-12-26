import { isValidLatLng } from "@/features/map/lat-lng.ts";
import type { components } from "@/generated/api.ts";
import {
  ApiErrorBodyFor,
  apiClient,
  apiError,
  apiOk,
  responseList,
  withApiResult,
} from "@/utils/request.ts";

export type GeocodeCandidate = components["schemas"]["GeocodeCandidate"];

const GEOCODE = "/api/v1/auth/geocode";

export function fetchGeocode(q: string) {
  return withApiResult<
    GeocodeCandidate[],
    ApiErrorBodyFor<typeof GEOCODE, "get">
  >(GEOCODE, async () => {
    const res = await apiClient.GET(GEOCODE, {
      params: { query: { q } },
      parseAs: "arrayBuffer",
    });
    if (res.error || !res.response.ok) {
      return apiError(GEOCODE, res.response, res.error);
    }
    const candidates = responseList(res.data, "candidates");
    if (
      res.response.status !== 200 ||
      !Array.isArray(candidates) ||
      !candidates.every(
        (item) =>
          isValidLatLng(item) &&
          typeof item.title === "string" &&
          item.title.trim() !== "",
      )
    ) {
      return apiError(GEOCODE, res.response, undefined);
    }
    return apiOk(candidates);
  });
}
