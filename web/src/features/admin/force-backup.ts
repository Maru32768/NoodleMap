import {
  ApiErrorBodyFor,
  ApiMutationResult,
  apiClient,
  apiError,
  apiOk,
  withApiResult,
} from "@/utils/request.ts";

export type ForceBackupErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/admin/backups",
  "post"
>;

export function forceBackup(): Promise<
  ApiMutationResult<void, ForceBackupErrorBody>
> {
  return withApiResult<void, ForceBackupErrorBody>(
    "/api/v1/auth/admin/backups",
    async () => {
      const res = await apiClient.POST("/api/v1/auth/admin/backups", {
        // The server requires application/json to force a CORS preflight, and
        // openapi-fetch omits Content-Type when there is no request body.
        headers: { "Content-Type": "application/json" },
        parseAs: "arrayBuffer",
      });
      if (res.response.status !== 204) {
        return apiError(
          "/api/v1/auth/admin/backups",
          res.response,
          res.error as ForceBackupErrorBody | undefined,
        );
      }

      return apiOk(undefined);
    },
  );
}
