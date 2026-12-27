import { validSessions } from "@/features/auth/account-response.ts";
import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import type { components } from "@/generated/api.ts";
import { redirectToLogin } from "@/utils/path.ts";
import {
  ApiError,
  ApiErrorBodyFor,
  apiClient,
  apiError,
  apiOk,
  isApiNotFound,
  isEmptyOk,
  responseList,
  throwApiError,
  withApiError,
  withApiResult,
} from "@/utils/request.ts";
import { toastApiError } from "@/utils/toast.ts";
import { useCallback } from "react";
import useSWR, { SWRResponse, useSWRConfig } from "swr";

export type AuthSession = components["schemas"]["AuthSession"];
type RevokeSessionErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/sessions/{id}",
  "delete"
>;
type RevokeOtherSessionsErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/sessions/revoke-others",
  "post"
>;

function createSessionsReturn<TActions extends Record<string, unknown>>(
  resp: SWRResponse<AuthSession[], ApiError>,
  actions: TActions,
) {
  return {
    get sessions() {
      return resp.data;
    },
    get error() {
      return resp.error;
    },
    get isValidating() {
      return resp.isValidating;
    },
    ...actions,
  };
}

export function useSessions() {
  const { cache } = useSWRConfig();
  const currentUser = useCurrentUser();
  // Keyed by user so a cached list never outlives a logout/login as someone else.
  const key =
    currentUser.type === "guest"
      ? null
      : (["/api/v1/auth/sessions", currentUser.id] as const);
  const resp = useSWR(
    key,
    () => {
      return withApiError("/api/v1/auth/sessions", async () => {
        const res = await apiClient.GET("/api/v1/auth/sessions", {
          parseAs: "arrayBuffer",
        });
        if (res.error || !res.response.ok) {
          throwApiError("/api/v1/auth/sessions", res.response, res.error);
        }

        const sessions = responseList(res.data, "sessions");
        if (res.response.status !== 200 || !validSessions(sessions)) {
          throwApiError("/api/v1/auth/sessions", res.response, undefined);
        }
        return sessions;
      });
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: (err) => {
        return !(err instanceof ApiError && err.status === 401);
      },
      // Without data the page shows the failure inline; toast only when a
      // revalidation fails behind a list that stays on screen.
      onError: (err: ApiError, cacheKey: string) => {
        if (err.status === 401) {
          redirectToLogin();
          return;
        }
        if (cache.get(cacheKey)?.data) {
          toastApiError(err, {
            id: "sessions-revalidate-error",
            fallbackTitle: "ログイン中の端末を読み込めませんでした",
          });
        }
      },
    },
  );
  const { mutate } = resp;

  const revokeSession = useCallback(
    (id: string) => {
      return withApiResult<void, RevokeSessionErrorBody>(
        "/api/v1/auth/sessions/{id}",
        async () => {
          const res = await apiClient.DELETE("/api/v1/auth/sessions/{id}", {
            parseAs: "arrayBuffer",
            params: { path: { id } },
          });
          // A typed not_found means already revoked or expired, which is the goal
          // anyway; a bodiless 404 (e.g. a server without this route) is an error.
          // An empty error body also leaves openapi-fetch's `error` undefined.
          if (!isEmptyOk(res) && !isApiNotFound(res)) {
            if (res.response.status === 401) {
              redirectToLogin();
            }
            return apiError(
              "/api/v1/auth/sessions/{id}",
              res.response,
              // May be undefined or text; ApiError only reads a typed body.
              res.error as RevokeSessionErrorBody,
            );
          }

          await mutate((current) => current?.filter((s) => s.id !== id), false);
          return apiOk(undefined);
        },
      );
    },
    [mutate],
  );

  const revokeOtherSessions = useCallback(() => {
    return withApiResult<void, RevokeOtherSessionsErrorBody>(
      "/api/v1/auth/sessions/revoke-others",
      async () => {
        const res = await apiClient.POST(
          "/api/v1/auth/sessions/revoke-others",
          {
            parseAs: "arrayBuffer",
          },
        );
        if (!isEmptyOk(res)) {
          if (res.response.status === 401) {
            redirectToLogin();
          }
          return apiError(
            "/api/v1/auth/sessions/revoke-others",
            res.response,
            // May be undefined or text; ApiError only reads a typed body.
            res.error as RevokeOtherSessionsErrorBody,
          );
        }

        await mutate((current) => current?.filter((s) => s.current), false);
        return apiOk(undefined);
      },
    );
  }, [mutate]);

  return createSessionsReturn(resp, {
    mutate,
    revokeSession,
    revokeOtherSessions,
  });
}
