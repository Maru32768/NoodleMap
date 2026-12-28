import type { components } from "@/generated/api.ts";
import { isApiUuid } from "@/utils/api-values.ts";
import {
  ApiError,
  ApiErrorBodyFor,
  apiClient,
  apiError,
  apiOk,
  isEmptyOk,
  responseJson,
  throwApiError,
  withApiError,
  withApiResult,
} from "@/utils/request.ts";
import { useCallback, useEffect, useState } from "react";
import useSWR, { SWRResponse } from "swr";

export const CURRENT_USER_KEY = "useAuth-currentUser";
export type User = components["schemas"]["User"];
type GoogleAuthErrorBody = ApiErrorBodyFor<"/api/v1/auth/google", "post">;
type LogoutErrorBody = ApiErrorBodyFor<"/api/v1/auth/logout", "post">;

function readUser(user: User | undefined): User | undefined {
  if (
    typeof user?.id !== "string" ||
    typeof user.email !== "string" ||
    !user.email.trim() ||
    typeof user.isAdmin !== "boolean"
  ) {
    return undefined;
  }
  // The editor and account caches use this ID as their owner key.
  const id = user.id.toLowerCase();
  return isApiUuid(id) ? { ...user, id } : undefined;
}

function createAuthReturn<TActions extends Record<string, unknown>>(
  resp: SWRResponse<User | undefined, ApiError>,
  clearedError: ApiError | undefined,
  actions: TActions,
) {
  return {
    get currentUser() {
      return resp.data;
    },
    get isLoading() {
      return resp.isLoading;
    },
    // Set when /auth/me failed for a reason other than being signed out.
    get error() {
      return resp.error === clearedError ? undefined : resp.error;
    },
    ...actions,
  };
}

export function useAuth() {
  const resp = useSWR(
    CURRENT_USER_KEY,
    () => {
      return withApiError("/api/v1/auth/me", async () => {
        const res = await apiClient.GET("/api/v1/auth/me", {
          parseAs: "arrayBuffer",
        });
        if (res.error || !res.response.ok) {
          throwApiError("/api/v1/auth/me", res.response, res.error);
        }

        const user = readUser(responseJson<User>(res.data));
        if (res.response.status !== 200 || !user) {
          throwApiError("/api/v1/auth/me", res.response, undefined);
        }
        return user;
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
  const [clearedError, setClearedError] = useState<ApiError>();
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
            parseAs: "arrayBuffer",
          });
          if (res.error || !res.response.ok) {
            return apiError("/api/v1/auth/google", res.response, res.error);
          }

          const user = readUser(
            responseJson<components["schemas"]["AuthResponse"]>(res.data)?.user,
          );
          if (res.response.status !== 200 || !user) {
            return apiError("/api/v1/auth/google", res.response, undefined);
          }
          setClearedError(resp.error);
          await mutate(user, false);
          return apiOk(user);
        },
      );
    },
    [mutate, resp.error],
  );

  const logout = useCallback(() => {
    return withApiResult<void, LogoutErrorBody>(
      "/api/v1/auth/logout",
      async () => {
        const res = await apiClient.POST("/api/v1/auth/logout", {
          parseAs: "arrayBuffer",
        });
        if (!isEmptyOk(res)) {
          return apiError("/api/v1/auth/logout", res.response, res.error);
        }

        setClearedError(resp.error);
        await mutate(undefined, false);
        return apiOk(undefined);
      },
    );
  }, [mutate, resp.error]);

  return createAuthReturn(resp, clearedError, {
    loginWithGoogle,
    logout,
  });
}
