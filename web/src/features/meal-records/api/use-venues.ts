import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import {
  validVenueHistory,
  validVenues,
} from "@/features/meal-records/api/meal-response.ts";
import {
  VENUES_PATH,
  VENUE_MEAL_RECORDS_PATH,
  mealRecordsCacheScope,
  visibleMealRecord,
} from "@/features/meal-records/api/use-meal-records.ts";
import { apiClient, throwApiError, withApiError } from "@/utils/request.ts";
import { useId } from "react";
import useSWR from "swr";

export function useVenues() {
  return useSWR([VENUES_PATH], () =>
    withApiError(VENUES_PATH, async () => {
      const res = await apiClient.GET("/api/v1/venues");
      if (res.response.status !== 200 || !validVenues(res.data?.venues)) {
        throwApiError(VENUES_PATH, res.response, res.error);
      }
      return res.data.venues;
    }),
  );
}

export function useVenueMealRecords(venueId: string) {
  const user = useCurrentUser();
  const owner = useId();
  const scope = mealRecordsCacheScope(user, owner);
  return useSWR(
    scope === null
      ? null
      : ([VENUE_MEAL_RECORDS_PATH, venueId, scope] as const),
    () =>
      withApiError(VENUE_MEAL_RECORDS_PATH, async () => {
        const res = await apiClient.GET(
          "/api/v1/venues/{venueId}/meal-records",
          {
            params: { path: { venueId } },
          },
        );
        if (
          res.response.status !== 200 ||
          !validVenueHistory(res.data, venueId)
        ) {
          throwApiError(VENUE_MEAL_RECORDS_PATH, res.response, res.error);
        }
        return {
          ...res.data,
          mealRecords: res.data.mealRecords.map((record) =>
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
    const venuesRes = await apiClient.GET("/api/v1/venues");
    if (
      venuesRes.response.status !== 200 ||
      !validVenues(venuesRes.data?.venues)
    ) {
      throwApiError(VENUES_PATH, venuesRes.response, venuesRes.error);
    }
    const venue = venuesRes.data.venues.find((v) => v.name === venueName);
    if (!venue) {
      return [];
    }
    const res = await apiClient.GET("/api/v1/venues/{venueId}/meal-records", {
      params: { path: { venueId: venue.id } },
    });
    if (
      res.response.status !== 200 ||
      !validVenueHistory(res.data, venue.id) ||
      res.data.venue.name !== venueName ||
      res.data.mealRecords.some((record) => record.venue?.id !== venue.id)
    ) {
      throwApiError(VENUE_MEAL_RECORDS_PATH, res.response, res.error);
    }
    return res.data.mealRecords;
  });
}
