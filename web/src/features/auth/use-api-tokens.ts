import {
  validIssuedToken,
  validTokens,
} from "@/features/auth/account-response.ts";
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
  responseJson,
  responseList,
  throwApiError,
  withApiError,
  withApiResult,
} from "@/utils/request.ts";
import { toastApiError } from "@/utils/toast.ts";
import { useCallback } from "react";
import useSWR, { SWRResponse, useSWRConfig } from "swr";

export type ApiToken = components["schemas"]["ApiToken"];
export type CreateApiTokenResponse =
  components["schemas"]["CreateApiTokenResponse"];
type CreateApiTokenErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/api-tokens",
  "post"
>;
type RevokeApiTokenErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/api-tokens/{id}",
  "delete"
>;

function createApiTokensReturn<TActions extends Record<string, unknown>>(
  resp: SWRResponse<ApiToken[], ApiError>,
  actions: TActions,
) {
  return {
    get apiTokens() {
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

export function useApiTokens() {
  const { cache } = useSWRConfig();
  const currentUser = useCurrentUser();
  const key =
    currentUser.type === "admin"
      ? (["/api/v1/auth/api-tokens", currentUser.id] as const)
      : null;

  const resp = useSWR(
    key,
    () =>
      withApiError("/api/v1/auth/api-tokens", async () => {
        const res = await apiClient.GET("/api/v1/auth/api-tokens", {
          parseAs: "arrayBuffer",
        });
        if (res.error || !res.response.ok) {
          throwApiError("/api/v1/auth/api-tokens", res.response, res.error);
        }
        const tokens = responseList(res.data, "apiTokens");
        if (res.response.status !== 200 || !validTokens(tokens)) {
          throwApiError("/api/v1/auth/api-tokens", res.response, undefined);
        }
        return tokens;
      }),
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      shouldRetryOnError: (err) =>
        !(
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403)
        ),
      onError: (err: ApiError, cacheKey: string) => {
        if (err.status === 401) {
          redirectToLogin();
          return;
        }
        if (cache.get(cacheKey)?.data) {
          toastApiError(err, {
            id: "api-tokens-revalidate-error",
            fallbackTitle: "一時APIトークンを読み込めませんでした",
          });
        }
      },
    },
  );
  const { mutate } = resp;

  const createApiToken = useCallback(
    (name?: string) =>
      withApiResult<CreateApiTokenResponse, CreateApiTokenErrorBody>(
        "/api/v1/auth/api-tokens",
        async () => {
          const trimmed = name?.trim();
          const res = await apiClient.POST("/api/v1/auth/api-tokens", {
            body: trimmed ? { name: trimmed } : {},
            parseAs: "arrayBuffer",
          });
          const issued = responseJson<CreateApiTokenResponse>(res.data);
          if (res.response.status !== 200 || !validIssuedToken(issued)) {
            if (res.response.status === 401) {
              redirectToLogin();
            }
            return apiError(
              "/api/v1/auth/api-tokens",
              res.response,
              res.error as CreateApiTokenErrorBody,
            );
          }

          await mutate(
            (current) => (current ? [issued.apiToken, ...current] : undefined),
            { revalidate: true },
          );
          return apiOk(issued);
        },
      ),
    [mutate],
  );

  const revokeApiToken = useCallback(
    (id: string) =>
      withApiResult<void, RevokeApiTokenErrorBody>(
        "/api/v1/auth/api-tokens/{id}",
        async () => {
          const res = await apiClient.DELETE("/api/v1/auth/api-tokens/{id}", {
            parseAs: "arrayBuffer",
            params: { path: { id } },
          });
          if (!isEmptyOk(res) && !isApiNotFound(res)) {
            if (res.response.status === 401) {
              redirectToLogin();
            }
            return apiError(
              "/api/v1/auth/api-tokens/{id}",
              res.response,
              res.error as RevokeApiTokenErrorBody,
            );
          }

          await mutate(
            (current) => current?.filter((token) => token.id !== id),
            false,
          );
          return apiOk(undefined);
        },
      ),
    [mutate],
  );

  return createApiTokensReturn(resp, {
    mutate,
    createApiToken,
    revokeApiToken,
  });
}
