import {
  rangeHours,
  RequestCountsResponse,
  RequestRange,
  validRequestCounts,
} from "@/features/admin/request-buckets.ts";
import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import { ADMIN_REQUESTS_PATH, loginPathFor } from "@/utils/path.ts";
import {
  apiClient,
  ApiError,
  responseJson,
  throwApiError,
  withApiError,
} from "@/utils/request.ts";
import useSWR from "swr";

const PATH = "/api/v1/auth/admin/request-counts";

/** The counts of `range`, of one route when `route` is given, read again every minute. */
export function useRequestCounts(
  range: RequestRange,
  route: string | undefined,
) {
  const currentUser = useCurrentUser();
  return useSWR(
    currentUser.type === "admin"
      ? ([PATH, currentUser.id, range, route] as const)
      : null,
    ([, , range, route]) =>
      withApiError(PATH, async () => {
        // The columns end at the hour and day of the read, not of a later render.
        const readAt = Date.now();
        const res = await apiClient.GET(PATH, {
          params: { query: { hours: rangeHours(range, readAt), route } },
          parseAs: "arrayBuffer",
        });
        if (res.error || !res.response.ok) {
          throwApiError(PATH, res.response, res.error);
        }
        const counts = responseJson<RequestCountsResponse>(res.data);
        if (res.response.status !== 200 || !validRequestCounts(counts)) {
          throwApiError(PATH, res.response, undefined);
        }
        // What was asked for travels with the answer: the page keeps the last answer on screen
        // while the next range or route loads.
        return { ...counts, range, route, readAt };
      }),
    {
      keepPreviousData: true,
      refreshInterval: 60_000,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: (err) =>
        !(
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403)
        ),
      onError: (err: ApiError) => {
        if (err.status === 401) {
          window.location.replace(loginPathFor(ADMIN_REQUESTS_PATH));
        }
      },
    },
  );
}
