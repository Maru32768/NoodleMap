import {
  MonitoringResponse,
  validMonitoring,
} from "@/features/admin/monitoring.ts";
import {
  rangeWindow,
  RequestCountsResponse,
  RequestRange,
  validRequestCounts,
} from "@/features/admin/request-buckets.ts";
import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import { ADMIN_REQUESTS_PATH, loginPathFor } from "@/utils/path.ts";
import {
  apiClient,
  ApiError,
  ApiErrorBody,
  responseJson,
  throwApiError,
  withApiError,
} from "@/utils/request.ts";
import useSWR from "swr";

const COUNTS = "/api/v1/auth/admin/request-counts";
const MONITORING = "/api/v1/auth/admin/monitoring";

/** The body of a 200 that `valid` takes; any other answer is thrown as an ApiError. */
function body<T>(
  path: string,
  request: Promise<{
    data?: ArrayBuffer;
    error?: ApiErrorBody;
    response: Response;
  }>,
  valid: (data: T | undefined) => data is T,
) {
  return withApiError(path, async () => {
    const res = await request;
    if (res.error || !res.response.ok) {
      throwApiError(path, res.response, res.error);
    }
    const data = responseJson<T>(res.data);
    if (res.response.status !== 200 || !valid(data)) {
      throwApiError(path, res.response, undefined);
    }
    return data;
  });
}

/**
 * The request counts of `range`, of one route when `route` is given, and the host's usage and the
 * monitor's history over the same hours, read again every minute.
 */
export function useDashboard(range: RequestRange, route: string | undefined) {
  const currentUser = useCurrentUser();
  return useSWR(
    currentUser.type === "admin"
      ? ([COUNTS, currentUser.id, range, route] as const)
      : null,
    async ([, , range, route]) => {
      // The columns end at the hour and day of the read, not of a later render.
      const readAt = Date.now();
      const hours = rangeWindow(range, readAt);
      const [counts, monitoring] = await Promise.all([
        body<RequestCountsResponse>(
          COUNTS,
          apiClient.GET(COUNTS, {
            params: { query: { ...hours, route } },
            parseAs: "arrayBuffer",
          }),
          validRequestCounts,
        ),
        body<MonitoringResponse>(
          MONITORING,
          apiClient.GET(MONITORING, {
            params: { query: hours },
            parseAs: "arrayBuffer",
          }),
          validMonitoring,
        ),
      ]);
      // What was asked for travels with the answer: the page keeps the last answer on screen
      // while the next range or route loads.
      return { ...counts, ...monitoring, range, route, readAt };
    },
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
