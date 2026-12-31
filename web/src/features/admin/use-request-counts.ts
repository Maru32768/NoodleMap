import { validRequestCounts } from "@/features/admin/request-buckets.ts";
import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import { ADMIN_REQUESTS_PATH, loginPathFor } from "@/utils/path.ts";
import {
  ApiError,
  apiClient,
  responseList,
  throwApiError,
  withApiError,
} from "@/utils/request.ts";
import useSWR from "swr";

const PATH = "/api/v1/auth/admin/request-counts";

export function useRequestCounts() {
  const currentUser = useCurrentUser();
  return useSWR(
    currentUser.type === "admin" ? ([PATH, currentUser.id] as const) : null,
    () =>
      withApiError(PATH, async () => {
        const res = await apiClient.GET(PATH, { parseAs: "arrayBuffer" });
        if (res.error || !res.response.ok) {
          throwApiError(PATH, res.response, res.error);
        }
        const counts = responseList(res.data, "requestCounts");
        if (res.response.status !== 200 || !validRequestCounts(counts)) {
          throwApiError(PATH, res.response, undefined);
        }
        // The columns end at the hour and day of the read, not of a later render.
        return { counts, readAt: Date.now() };
      }),
    {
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
