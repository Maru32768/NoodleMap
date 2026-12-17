import type { components } from "@/generated/api.ts";
import {
  ApiErrorBodyFor,
  apiClient,
  apiError,
  apiOk,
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
    });
    if (res.error || !res.response.ok) {
      return apiError(GEOCODE, res.response, res.error);
    }
    return apiOk(res.data.candidates);
  });
}
