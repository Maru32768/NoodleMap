import type { components } from "@/generated/api.ts";
import {
  ApiError,
  ApiErrorBodyFor,
  apiClient,
  apiError,
  apiOk,
  throwApiError,
  withApiError,
  withApiResult,
} from "@/utils/request.ts";
import { useCallback, useEffect } from "react";
import useSWR, { SWRResponse } from "swr";

export const CURRENT_USER_KEY = "useAuth-currentUser";
export type User = components["schemas"]["User"];
type GoogleAuthErrorBody = ApiErrorBodyFor<"/api/v1/auth/google", "post">;
type LogoutErrorBody = ApiErrorBodyFor<"/api/v1/auth/logout", "post">;

function isUser(user: User | undefined): user is User {
  return (
    typeof user?.id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      user.id,
    ) &&
    typeof user.email === "string" &&
    user.email.trim().length > 0 &&
    typeof user.isAdmin === "boolean"
  );
}

function createAuthReturn<TActions extends Record<string, unknown>>(
  resp: SWRResponse<User | undefined, ApiError>,
  actions: TActions,
) {
  return {
    get currentUser() {
      // SWR keeps the previous identity when a refresh fails, even after an account switch.
      return resp.error ? undefined : resp.data;
    },
    get isLoading() {
      return resp.isLoading;
    },
    // Set when /auth/me failed for a reason other than being signed out.
    get error() {
      return resp.error;
    },
    ...actions,
  };
}

export function useAuth() {
  const resp = useSWR(
    CURRENT_USER_KEY,
    () => {
      return withApiError("/api/v1/auth/me", async () => {
        const res = await apiClient.GET("/api/v1/auth/me");
        if (res.error || !res.response.ok) {
          throwApiError("/api/v1/auth/me", res.response, res.error);
        }

        if (res.response.status !== 200 || !isUser(res.data)) {
          throwApiError("/api/v1/auth/me", res.response, undefined);
        }
        return res.data;
      }).catch((err: ApiError) => {
        if (err.status === 401) {
          return undefined;
        }
        throw err;
      });
    },
    {
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: (err) => {
        return !(err instanceof ApiError && err.status === 401);
      },
    },
  );
  const mutate = resp.mutate;
  const signedIn = !!resp.data;

  useEffect(() => {
    // A different tab may have revoked the cookie. Leave a guest's Google sign-in popup alone.
    if (!signedIn) {
      return;
    }
    const refresh = () => {
      void mutate();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) {
        refresh();
      }
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", restore);
    };
  }, [mutate, signedIn]);

  const loginWithGoogle = useCallback(
    (credential: string) => {
      return withApiResult<User, GoogleAuthErrorBody>(
        "/api/v1/auth/google",
        async () => {
          const res = await apiClient.POST("/api/v1/auth/google", {
            body: { credential },
          });
          if (res.error || !res.response.ok) {
            return apiError("/api/v1/auth/google", res.response, res.error);
          }

          if (res.response.status !== 200 || !isUser(res.data?.user)) {
            return apiError("/api/v1/auth/google", res.response, undefined);
          }
          await mutate(res.data.user, false);
          return apiOk(res.data.user);
        },
      );
    },
    [mutate],
  );

  const logout = useCallback(() => {
    return withApiResult<void, LogoutErrorBody>(
      "/api/v1/auth/logout",
      async () => {
        const res = await apiClient.POST("/api/v1/auth/logout");
        if (res.error || !res.response.ok) {
          return apiError("/api/v1/auth/logout", res.response, res.error);
        }

        await mutate(undefined, false);
        return apiOk(undefined);
      },
    );
  }, [mutate]);

  return createAuthReturn(resp, {
    loginWithGoogle,
    logout,
  });
}
