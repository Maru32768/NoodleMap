import type { components, paths } from "@/generated/api.ts";
import type { Result } from "@/utils/result.ts";
import { err, ok } from "@/utils/result.ts";
import createClient from "openapi-fetch";

type Schema = components["schemas"];

export type ApiErrorBody = Schema[Extract<keyof Schema, `${string}ErrorBody`>];

type ErrorType = components["schemas"]["ErrorType"];

type HttpMethod =
  | "get"
  | "put"
  | "post"
  | "delete"
  | "options"
  | "head"
  | "patch";

type OperationFor<
  TPath extends keyof paths,
  TMethod extends keyof paths[TPath] & HttpMethod,
> = NonNullable<paths[TPath][TMethod]>;

type ErrorResponseStatus<TStatus extends string | number> =
  `${TStatus}` extends `2${string}` ? never : TStatus;

type JsonResponseBody<TResponse> = TResponse extends {
  content: {
    "application/json": infer TBody;
  };
}
  ? TBody
  : never;

export type ApiErrorBodyFor<
  TPath extends keyof paths,
  TMethod extends keyof paths[TPath] & HttpMethod,
> = Extract<
  JsonResponseBody<
    OperationFor<TPath, TMethod> extends {
      responses: infer TResponses;
    }
      ? TResponses[ErrorResponseStatus<
          Extract<keyof TResponses, string | number>
        >]
      : never
  >,
  ApiErrorBody
>;

export type ApiMutationResult<TData, TBody extends ApiErrorBody> = Result<
  TData,
  ApiError<TBody | undefined>
>;

type ApiErrorType<TBody> = TBody extends { type: infer TType }
  ? TType extends ErrorType
    ? TType
    : undefined
  : undefined;

type ListResponses = Schema["SessionsResponse"] &
  Schema["ApiTokensResponse"] &
  Schema["RequestCountsResponse"] &
  Schema["ShopsResponse"] &
  Schema["TagsResponse"] &
  Schema["GeocodeResponse"] &
  Schema["PlaceSuggestionsResponse"] &
  Schema["MealRecordsResponse"] &
  Schema["MealRecordDraftsResponse"] &
  Schema["MealRecordImagesResponse"] &
  Schema["VenuesResponse"];

// Response.json() replaces invalid UTF-8 with U+FFFD. An edit would send that text back to the server.
export function responseJson<T>(bytes: ArrayBuffer | undefined): T | undefined {
  if (!bytes) {
    return undefined;
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function responseList<K extends keyof ListResponses>(
  bytes: ArrayBuffer | undefined,
  key: K,
): ListResponses[K] | undefined {
  return responseJson<Partial<ListResponses>>(bytes)?.[key];
}

export const apiClient = createClient<paths>({
  credentials: "include",
});

interface ApiErrorSource {
  readonly url: RequestInfo | URL;
  readonly ok: boolean;
  readonly invalidJson?: boolean;
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
  readonly body: ApiErrorBody | undefined;
}

export class ApiError<
  TBody extends ApiErrorBody | undefined = ApiErrorBody | undefined,
> extends Error {
  public readonly url: RequestInfo | URL;
  public readonly status: number;
  public readonly statusText: string;
  public readonly headers: Headers;
  public readonly body: TBody;
  public readonly type: ApiErrorType<TBody>;
  public readonly invalidResponse: boolean;

  constructor(response: ApiErrorSource & { body: TBody }, message: string) {
    super(message);

    this.url = response.url;
    this.status = response.status;
    this.invalidResponse = response.ok || response.invalidJson === true;
    this.statusText = response.statusText;
    this.headers = response.headers;
    this.body = response.body;
    this.type = getErrorType(response.body) as ApiErrorType<TBody>;
  }
}

export function toApiError<TBody extends ApiErrorBody | undefined>(
  input: RequestInfo | URL,
  response: Response,
  body: TBody,
): ApiError<TBody> {
  const message = errors[response.status] ?? "Unknown Error";
  return new ApiError<TBody>(
    {
      url: input,
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
      body,
    },
    message,
  );
}

export function toNetworkApiError(
  input: RequestInfo | URL,
  cause: unknown,
): ApiError<undefined> {
  const message = cause instanceof Error ? cause.message : "Network Error";
  return new ApiError<undefined>(
    {
      url: input,
      ok: false,
      // openapi-fetch parses successful JSON before returning the HTTP response.
      invalidJson: cause instanceof SyntaxError,
      status: 0,
      statusText: "Network Error",
      headers: new Headers(),
      body: undefined,
    },
    message,
  );
}

// A proxy can fail after the origin committed a write, without an API error body.
export function isUnconfirmedResponse(error: ApiError) {
  return error.invalidResponse || (error.status >= 500 && !error.type);
}

export function apiErrorCode(error: ApiError): string {
  if (error.status === 0) {
    return error.invalidResponse ? "INVALID_RESPONSE" : "NETWORK_ERROR";
  }
  const status = `HTTP ${error.status}`;
  if (error.invalidResponse) {
    return `${status} · INVALID_RESPONSE`;
  }
  return error.type ? `${status} · ${error.type}` : status;
}

export function isEmptyOk(result: { response: Response; data?: ArrayBuffer }) {
  return (
    result.response.status === 200 &&
    (result.data === undefined || result.data.byteLength === 0)
  );
}

export function isApiNotFound(
  result: ApiError | { response: Response; error?: ApiErrorBody },
) {
  const [status, type] =
    "response" in result
      ? [result.response.status, result.error?.type]
      : [result.status, result.type];
  return status === 404 && type === "not_found";
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

export function throwApiError<TBody extends ApiErrorBody | undefined>(
  input: RequestInfo | URL,
  response: Response,
  body: TBody,
): never {
  throw toApiError(input, response, body);
}

const fieldErrorTypes: Record<Schema["FieldErrorType"], true> = {
  required: true,
  invalid_format: true,
  out_of_range: true,
  too_long: true,
  duplicate: true,
  unknown: true,
};

type FieldErrorOf<TBody> = TBody extends {
  type: "invalid_request";
  fieldErrors?: (infer TFieldError)[];
}
  ? TFieldError
  : never;

/** The field errors of an `invalid_request` body; undefined when it has none. */
export function invalidRequestFieldErrors<
  TBody extends ApiErrorBody | undefined,
>(body: TBody): FieldErrorOf<TBody>[] | undefined {
  if (
    body?.type !== "invalid_request" ||
    !("fieldErrors" in body) ||
    !Array.isArray(body.fieldErrors)
  ) {
    return undefined;
  }
  const fields = body.fieldErrors.filter(
    (entry) =>
      typeof entry?.field === "string" &&
      // New server fields still need a generic message in older clients.
      /^[A-Za-z][A-Za-z0-9_]*$/.test(entry.field) &&
      !Object.hasOwn(Object.prototype, entry.field) &&
      typeof entry.type === "string" &&
      Object.hasOwn(fieldErrorTypes, entry.type) &&
      (entry.message === undefined || typeof entry.message === "string"),
  );
  return fields.length ? (fields as FieldErrorOf<TBody>[]) : undefined;
}

export function apiOk<TData>(data: TData): Result<TData, never> {
  return ok(data);
}

export function apiError<TBody extends ApiErrorBody | undefined>(
  input: RequestInfo | URL,
  response: Response,
  body: TBody,
): Result<never, ApiError<TBody>> {
  return err(toApiError(input, response, body));
}

export async function withApiResult<TData, TBody extends ApiErrorBody>(
  input: RequestInfo | URL,
  task: () => Promise<ApiMutationResult<TData, TBody>>,
): Promise<ApiMutationResult<TData, TBody>> {
  try {
    return await task();
  } catch (err) {
    return apiErrorFromUnknown(input, err);
  }
}

function apiErrorFromUnknown(
  input: RequestInfo | URL,
  cause: unknown,
): Result<never, ApiError<undefined>> {
  return err(toNetworkApiError(input, cause));
}

export async function withApiError<T>(
  input: RequestInfo | URL,
  task: () => Promise<T>,
): Promise<T> {
  try {
    return await task();
  } catch (err) {
    if (isApiError(err)) {
      throw err;
    }

    throw toNetworkApiError(input, err);
  }
}

const errors: Readonly<Record<number, string>> = {
  0: "Network Error",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
};

const errorTypeRecord: Record<ErrorType, true> = {
  request_body_too_large: true,
  request_body_busy: true,
  request_body_timeout: true,
  backup_busy: true,
  invalid_request: true,
  authentication_required: true,
  permission_denied: true,
  google_auth_failed: true,
  session_creation_failed: true,
  not_found: true,
  internal_error: true,
  google_places_not_configured: true,
  google_places_failed: true,
  geocode_failed: true,
  shop_has_meal_records: true,
  meal_record_image_limit_reached: true,
  meal_record_image_processing_busy: true,
  meal_record_images_storage_unconfigured: true,
};

const errorTypes = new Set<ErrorType>(
  Object.keys(errorTypeRecord) as ErrorType[],
);

function getErrorType(body: ApiErrorBody | undefined): ErrorType | undefined {
  if (!isErrorBody(body)) {
    return undefined;
  }

  return body.type;
}

function isErrorBody(body: unknown): body is ApiErrorBody {
  if (!body || typeof body !== "object" || !("type" in body)) {
    return false;
  }

  return isErrorType(body.type);
}

function isErrorType(type: unknown): type is ErrorType {
  return typeof type === "string" && errorTypes.has(type as ErrorType);
}
