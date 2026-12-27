import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import {
  belongsToVenue,
  validVenueHistory,
  validVenues,
} from "@/features/meal-records/api/meal-response.ts";
import {
  VENUES_PATH,
  VENUE_MEAL_RECORDS_PATH,
  mealRecordsCacheScope,
  throwMealListError,
  visibleMealRecord,
  type MealListError,
} from "@/features/meal-records/api/use-meal-records.ts";
import type { components } from "@/generated/api.ts";
import {
  apiClient,
  responseJson,
  responseList,
  throwApiError,
  toApiError,
  withApiError,
} from "@/utils/request.ts";
import { useId } from "react";
import useSWR from "swr";

async function fetchVenues() {
  const res = await apiClient.GET(VENUES_PATH, { parseAs: "arrayBuffer" });
  const venues = responseList(res.data, "venues");
  if (res.response.status !== 200 || !validVenues(venues)) {
    throwApiError(VENUES_PATH, res.response, res.error);
  }
  return venues;
}

async function fetchVenueHistory(venueId: string, expectedName?: string) {
  const res = await apiClient.GET(VENUE_MEAL_RECORDS_PATH, {
    params: { path: { venueId } },
    parseAs: "arrayBuffer",
  });
  const data = responseJson<components["schemas"]["VenueMealRecordsResponse"]>(
    res.data,
  );
  const venue = data?.venue;
  const records = data?.mealRecords;
  if (
    res.response.status !== 200 ||
    !validVenueHistory(data, venueId) ||
    (expectedName !== undefined && data.venue.name !== expectedName)
  ) {
    throwMealListError(
      toApiError(VENUE_MEAL_RECORDS_PATH, res.response, res.error),
      records,
      (record) =>
        venue?.id === venueId.toLowerCase() &&
        (expectedName === undefined || venue.name === expectedName) &&
        belongsToVenue(record, venue),
    );
  }
  return data;
}

export function useVenues() {
  return useSWR([VENUES_PATH], () => withApiError(VENUES_PATH, fetchVenues));
}

export function useVenueMealRecords(venueId: string) {
  const user = useCurrentUser();
  const owner = useId();
  const scope = mealRecordsCacheScope(user, owner);
  return useSWR<
    components["schemas"]["VenueMealRecordsResponse"],
    MealListError
  >(
    scope === null
      ? null
      : ([VENUE_MEAL_RECORDS_PATH, venueId, scope] as const),
    () =>
      withApiError(VENUE_MEAL_RECORDS_PATH, async () => {
        const data = await fetchVenueHistory(venueId);
        return {
          ...data,
          mealRecords: data.mealRecords.map((record) =>
            visibleMealRecord(record, user),
          ),
        };
      }),
    { revalidateOnFocus: false, revalidateOnReconnect: false },
  );
}

/**
 * The 食べた記録 at the venue named exactly `venueName`, newest first; none when no venue has
 * that name yet. Throws `ApiError`.
 */
export function fetchVenueMealRecordsByName(venueName: string) {
  return withApiError(VENUE_MEAL_RECORDS_PATH, async () => {
    const venues = await fetchVenues();
    const venue = venues.find((v) => v.name === venueName);
    if (!venue) {
      return [];
    }
    return (await fetchVenueHistory(venue.id, venueName)).mealRecords;
  });
}
