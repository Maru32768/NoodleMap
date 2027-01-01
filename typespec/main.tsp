import "@typespec/http";

using TypeSpec.Http;

@service(#{ title: "NoodleMap API" })
@server("/", "Current origin")
@route("/api/v1")
namespace NoodleMap;

@doc("UUID serialized as a string.")
scalar uuid extends string;

union ErrorType {
  "request_body_too_large",
  "request_body_busy",
  "request_body_timeout",
  "backup_busy",
  "invalid_request",
  "authentication_required",
  "permission_denied",
  "google_auth_failed",
  "session_creation_failed",
  "not_found",
  "internal_error",
  "google_places_not_configured",
  "google_places_failed",
  "geocode_failed",
  "shop_has_meal_records",
  "meal_record_image_limit_reached",
  "meal_record_image_processing_busy",
  "meal_record_images_storage_unconfigured",
}

union FieldErrorType {
  "required",
  "invalid_format",
  "out_of_range",
  "too_long",
  "duplicate",
  "unknown",
}

union GoogleAuthField {
  "credential",
}

union AddShopField {
  "name",
  "nameKana",
  "lat",
  "lng",
  "address",
  "openedAt",
  "closedAt",
  "temporaryClosure",
  "businessHours",
  "googlePlaceId",
  "category",
  "tagIds",
  "links",
  "wishLevel",
  "publicNote",
}

union CategorySlug {
  "ramen",
  "udon",
}

@doc("The kind of a shop link. The order here is the display order of a shop's links.")
union ShopLinkType {
  "official",
  "twitter",
  "instagram",
  "facebook",
  "tabelog",
  "reservation",
  "other",
}

union UpdateShopField {
  "name",
  "nameKana",
  "lat",
  "lng",
  "address",
  "openedAt",
  "closedAt",
  "temporaryClosure",
  "businessHours",
  "googlePlaceId",
  "category",
  "eaten",
  "rate",
  "tagIds",
  "links",
  "wishLevel",
  "publicNote",
}

@doc("気になる度 of a shop not eaten yet: low = ちょっと行きたい, medium = 行きたい, high = 絶対行きたい.")
union WishLevel {
  "low",
  "medium",
  "high",
}

@doc("`menuItems` covers the list and each item; the message names the item (`menuItems[0].name`).")
union MealRecordField {
  "shopIds",
  "eatenOn",
  "menuItems",
  "rate",
  "rateShopIds",
  "venueName",
  "publicNote",
  "privateNote",
}

@doc("`file` is the uploaded image part; `imageIds` is the full ordered id list of a reorder.")
union MealRecordImageField {
  "file",
  "caption",
  "imageIds",
}

union TagField {
  "category",
  "label",
  "slug",
  "color",
  "sortOrder",
}

model GoogleAuthFieldError {
  field: GoogleAuthField;
  type: FieldErrorType;
  message?: string;
}

model AddShopFieldError {
  field: AddShopField;
  type: FieldErrorType;
  message?: string;
}

model UpdateShopFieldError {
  field: UpdateShopField;
  type: FieldErrorType;
  message?: string;
}

model MealRecordFieldError {
  field: MealRecordField;
  type: FieldErrorType;
  message?: string;
}

model MealRecordImageFieldError {
  field: MealRecordImageField;
  type: FieldErrorType;
  message?: string;
}

model TagFieldError {
  field: TagField;
  type: FieldErrorType;
  message?: string;
}

model InvalidRequestErrorBody {
  type: "invalid_request";
  message?: string;
}

model GoogleAuthBadRequestErrorBody {
  type: "invalid_request" | "google_auth_failed";
  message?: string;
  fieldErrors?: GoogleAuthFieldError[];
}

model AddShopBadRequestErrorBody {
  type: "invalid_request";
  message?: string;
  fieldErrors?: AddShopFieldError[];
}

model UpdateShopBadRequestErrorBody {
  type: "invalid_request";
  message?: string;
  fieldErrors?: UpdateShopFieldError[];
}

model MealRecordBadRequestErrorBody {
  type: "invalid_request";
  message?: string;
  fieldErrors?: MealRecordFieldError[];
}

model MealRecordImageBadRequestErrorBody {
  type: "invalid_request";
  message?: string;
  fieldErrors?: MealRecordImageFieldError[];
}

model TagBadRequestErrorBody {
  type: "invalid_request";
  message?: string;
  fieldErrors?: TagFieldError[];
}

model AuthenticationRequiredErrorBody {
  type: "authentication_required";
  message?: string;
}

model PermissionDeniedErrorBody {
  type: "permission_denied";
  message?: string;
}

model SessionCreationFailedErrorBody {
  type: "session_creation_failed";
  message?: string;
}

model NotFoundErrorBody {
  type: "not_found";
  message?: string;
}

@doc("The shop has meal records, so it cannot be deleted.")
model ShopHasMealRecordsErrorBody {
  type: "shop_has_meal_records";
  message?: string;
}

@doc("The meal record already has the maximum number of images (10).")
model MealRecordImageLimitReachedErrorBody {
  type: "meal_record_image_limit_reached";
  message?: string;
}

@doc("Too many images are being processed right now; retry shortly.")
model MealRecordImageProcessingBusyErrorBody {
  type: "meal_record_image_processing_busy";
  message?: string;
}

@doc("The server has no storage for meal record images configured.")
model MealRecordImagesStorageUnconfiguredErrorBody {
  type: "meal_record_images_storage_unconfigured";
  message?: string;
}

model InternalErrorBody {
  type: "internal_error";
  message?: string;
}

model RequestBodyTooLargeErrorBody { type: "request_body_too_large"; message?: string; }
model RequestBodyBusyErrorBody { type: "request_body_busy"; message?: string; }
model RequestBodyTimeoutErrorBody { type: "request_body_timeout"; message?: string; }
model BackupBusyErrorBody { type: "backup_busy"; message?: string; }

// JSON bodies are limited to 256 KiB, eight concurrent calls, and ten seconds receiving time.
alias RequestBodyErrorResponse =
  { @statusCode statusCode: 413; @body body: RequestBodyTooLargeErrorBody; } |
  { @statusCode statusCode: 408; @body body: RequestBodyTimeoutErrorBody; } |
  ServiceUnavailableResponse<RequestBodyBusyErrorBody>;

@doc("The server has no Google Places API key configured.")
model GooglePlacesNotConfiguredErrorBody {
  type: "google_places_not_configured";
  message?: string;
}

@doc("The Google Places API request failed or returned an unusable response.")
model GooglePlacesFailedErrorBody {
  type: "google_places_failed";
  message?: string;
}

@doc("The geocoding API request failed or returned an unusable response.")
model GeocodeFailedErrorBody {
  type: "geocode_failed";
  message?: string;
}

alias ErrorBody =
  RequestBodyTooLargeErrorBody |
  RequestBodyBusyErrorBody |
  RequestBodyTimeoutErrorBody |
  BackupBusyErrorBody |
  InvalidRequestErrorBody |
  GoogleAuthBadRequestErrorBody |
  AddShopBadRequestErrorBody |
  UpdateShopBadRequestErrorBody |
  TagBadRequestErrorBody |
  AuthenticationRequiredErrorBody |
  PermissionDeniedErrorBody |
  SessionCreationFailedErrorBody |
  NotFoundErrorBody |
  ShopHasMealRecordsErrorBody |
  MealRecordBadRequestErrorBody |
  MealRecordImageBadRequestErrorBody |
  MealRecordImageLimitReachedErrorBody |
  MealRecordImageProcessingBusyErrorBody |
  MealRecordImagesStorageUnconfiguredErrorBody |
  InternalErrorBody |
  GooglePlacesNotConfiguredErrorBody |
  GooglePlacesFailedErrorBody |
  GeocodeFailedErrorBody;

model BadRequestResponse<TError> {
  @statusCode statusCode: 400;
  @body body: TError;
}

model UnauthorizedResponse<TError> {
  @statusCode statusCode: 401;
  @body body: TError;
}

model ForbiddenResponse<TError> {
  @statusCode statusCode: 403;
  @body body: TError;
}

model NotFoundResponse<TError> {
  @statusCode statusCode: 404;
  @body body: TError;
}

model ConflictResponse<TError> {
  @statusCode statusCode: 409;
  @body body: TError;
}

model InternalServerErrorResponse<TError> {
  @statusCode statusCode: 500;
  @body body: TError;
}

model BadGatewayResponse<TError> {
  @statusCode statusCode: 502;
  @body body: TError;
}

model ServiceUnavailableResponse<TError> {
  @statusCode statusCode: 503;
  @body body: TError;
}

model OkResponse<T> {
  @statusCode statusCode: 200;
  @body body: T;
}

model OkEmptyResponse {
  @statusCode statusCode: 200;
}

model NoContentResponse {
  @statusCode statusCode: 204;
}

model User {
  id: uuid;
  email: string;
  isAdmin: boolean;
}

model GoogleAuthRequest {
  credential: string;
}

model AuthResponse {
  user: User;
}

@doc("A signed-in session (device) of the current user. `id` is not the session token.")
model AuthSession {
  id: uuid;
  userAgent?: string;

  @doc("Login time, ISO 8601 UTC.")
  createdAt: string;

  @doc("Approximate last use (expiry minus TTL; the expiry slides at most every 12 hours), ISO 8601 UTC.")
  lastUsedAt: string;

  @doc("True for the session that made this request.")
  current: boolean;
}

model SessionsResponse {
  sessions: AuthSession[];
}

@doc("A short-lived admin Bearer token scoped to shop registration and updates. `id` is not the raw token.")
model ApiToken {
  id: uuid;
  name: string;

  @doc("Leading characters of the raw token for identification, never the full secret.")
  tokenPrefix: string;

  @doc("Creation time, ISO 8601 UTC.")
  createdAt: string;

  @doc("Most recent use time, ISO 8601 UTC. Absent until used.")
  lastUsedAt?: string;

  @doc("Expiration time (24 hours after creation), ISO 8601 UTC.")
  expiresAt: string;
}

model ApiTokensResponse {
  apiTokens: ApiToken[];
}

model RequestTally {
  @doc("Responses with a status below 400.")
  succeeded: int32;

  @doc("Responses with a 4xx status.")
  clientErrors: int32;

  @doc("Responses with a 5xx status.")
  serverErrors: int32;

  @doc("The same responses by the time they took: one count for each bound in `latencyBoundsMs` (no slower than it, slower than the bound before), then one for those slower than the last bound.")
  latency: int32[];
}

@doc("The /api/v1 requests that the server answered within one hour. The monitor's checks of the site and the admin dashboard's own reads are left out.")
model RequestCount {
  @doc("Start of the hour, ISO 8601 UTC.")
  hour: string;

  ...RequestTally;
}

@doc("The requests one route answered over the hours asked for.")
model RouteRequestCount {
  @doc("Method and route template, such as `GET /api/v1/shops/{id}`; `unmatched` for requests that no route took.")
  route: string;

  ...RequestTally;
}

model RequestCountsResponse {
  @doc("Upper bounds of the latency buckets in milliseconds, ascending.")
  latencyBoundsMs: int32[];

  @doc("The hours that had a request, oldest first.")
  requestCounts: RequestCount[];

  @doc("Every route that answered a request in those hours, whichever route was asked for.")
  routes: RouteRequestCount[];
}

union HostMetric {
  "cpu",
  "memory",
  "swap",
  "rootDisk",
  "dataDisk",
}

@doc("How much of one resource of the server's host was in use within one hour, from a sample a minute.")
model HostUsage {
  @doc("Start of the hour, ISO 8601 UTC.")
  hour: string;

  @doc("`cpu` is the time the processors were busy, `memory` the memory that is not available to programs, `swap` the swap in use, and `rootDisk` and `dataDisk` the space in use on the boot disk and on the disk that holds the database.")
  metric: HostMetric;

  @doc("The samples taken in the hour: one a minute, and one more each time the server started.")
  samples: int32;

  @doc("Mean of the samples, in percent.")
  average: float64;

  @doc("Highest sample, in percent.")
  peak: float64;
}

@doc("A problem that the monitor announced, from when it began to when it ended.")
model MonitorIncident {
  @doc("Names the kind of problem, such as `disk-root` or `site`.")
  id: string;

  @doc("The message that was announced when the problem began.")
  message: string;

  @doc("When the problem was announced, ISO 8601 UTC.")
  from: string;

  @doc("When its end was announced, ISO 8601 UTC. Absent while the problem lasts.")
  to?: string;
}

@doc("The monitor's checks of the site from outside within one hour, one every five minutes.")
model SiteChecks {
  @doc("Start of the hour, ISO 8601 UTC.")
  hour: string;

  total: int32;

  @doc("The checks that did not get a 200 from the site.")
  failed: int32;
}

model MonitorHistory {
  @doc("The problems announced last, oldest first.")
  incidents: MonitorIncident[];

  @doc("The hours of the last 30 days that had a check, oldest first.")
  siteChecks: SiteChecks[];
}

model MonitoringResponse {
  @doc("The hours and metrics that had a sample, oldest hour first.")
  hostUsage: HostUsage[];

  @doc("What the monitor outside the server has seen. Absent when no monitor is configured or it did not answer.")
  monitor?: MonitorHistory;
}

model CreateApiTokenRequest {
  @doc("Optional label for this token, trimmed. Defaults to MCPトークン when omitted or blank.")
  @maxLength(60)
  name?: string;
}

model CreateApiTokenResponse {
  @doc("Raw Bearer token, returned once on creation and never stored in plaintext.")
  token: string;
  apiToken: ApiToken;
}

model Shop {
  id: uuid;
  name: string;

  @doc("Hiragana reading of the shop name, used for search. Absent when not set.")
  nameKana?: string;

  @minValue(-90)
  @maxValue(90)
  lat: float64;

  @minValue(-180)
  @maxValue(180)
  lng: float64;

  @doc("Opening date as an ISO 8601 calendar date (YYYY-MM-DD). Absent when unknown.")
  openedAt?: string;

  @doc("Closing date as an ISO 8601 calendar date (YYYY-MM-DD). Absent when the shop is not closing.")
  closedAt?: string;

  @doc("臨時休業, past, current or upcoming. Absent when none is set. Clients judge it against today; a closed shop is closed, not on 臨時休業.")
  temporaryClosure?: TemporaryClosure;

  @doc("営業時間. Absent when unknown (営業時間不明).")
  businessHours?: BusinessHours;

  address: string;

  @doc("Google Places place id. Absent when the shop was entered by hand.")
  googlePlaceId?: string;

  @doc("Derived on the server from 国土数値情報 鉄道データ: the station closest in a straight line. Absent when none is within 5 km. Read-only.")
  nearestStation?: NearestStation;

  @doc("Derived on the server: true when the shop has at least one meal record. Read-only.")
  eaten: boolean;

  @doc("The shop's own お気に入り度, 0 to 100, set apart from its meal records' rates. Absent when not set.")
  rate?: float64;

  @doc("Derived on the server: true when the shop's rate is 80 or more. Read-only.")
  favorite: boolean;

  @doc("Number of meal records of the shop. Read-only.")
  mealRecordCount: int32;

  @doc("気になる度. Absent when not set. Kept after the shop is eaten, but only meaningful before.")
  wishLevel?: WishLevel;

  @doc("公開メモ, such as the menu to order. Shown to everyone. Absent when not set.")
  publicNote?: string;

  category: CategorySlug;
  tags: Tag[];

  @doc("External links (official site, SNS, ...) in display order: by type, in ShopLinkType order; links of one type keep the order they were sent in.")
  links: ShopLink[];

  @doc("The selected representative meal record of this shop. Absent for automatic selection.")
  representativeMealRecordId?: uuid;

  @doc("First image of the selected representative meal record, falling back to the latest record with images. Absent when none has.")
  coverPhotoUrl?: string;

  @doc("Thumbnail (400 px long edge) of coverPhotoUrl when available.")
  coverThumbUrl?: string;
}

model SetShopRateRequest {
  @doc("0 to 100. Omit to clear.")
  @minValue(0)
  @maxValue(100)
  rate?: float64;
}

model SetRepresentativeMealRecordRequest {
  @doc("A meal record linked to this shop. Omit to return to automatic selection.")
  mealRecordId?: uuid;
}

@doc("One 食べた記録. Meal records are listed newest first: by eatenOn, those without one last, then by creation.")
model MealRecord {
  id: uuid;
  shops: MealRecordShop[];
  venue?: Venue;

  @doc("Eating date as an ISO 8601 calendar date (YYYY-MM-DD). Absent when unknown.")
  eatenOn?: string;

  @doc("食べたメニュー in display order.")
  menuItems: MenuItem[];

  @doc("Derived on the server: the sum of the menu item prices. Absent when no item has a price.")
  totalPrice?: int32;

  @doc("0 to 100. Absent when the meal record is not rated.")
  rate?: float64;


  publicNote?: string;

  @doc("Only in responses to the admin; omitted for everyone else.")
  privateNote?: string;

  @doc("The meal record's images in display order; the first one represents the mealRecord.")
  images: MealRecordImage[];
}

model MealRecordShop {
  id: uuid;
  name: string;
}

model Venue {
  id: uuid;
  name: string;
}

model VenuesResponse {
  venues: Venue[];
}

model VenueMealRecordsResponse {
  venue: Venue;
  mealRecords: MealRecord[];
}

@doc("One 食べたメニュー of a meal record.")
model MenuItem {
  name: string;

  @doc("True for a 限定メニュー.")
  isLimited: boolean;

  @doc("Price in yen. Absent when not recorded.")
  price?: int32;
}

@doc("One 記録の画像: a JPEG whose long edge is at most 2048 px, already rotated upright.")
model MealRecordImage {
  id: uuid;

  @doc("Absolute URL of the JPEG.")
  url: string;

  @doc("Absolute URL of the thumbnail JPEG (400 px long edge) when available.")
  thumbUrl?: string;

  width: int32;
  height: int32;

  caption?: string;
}

model MealRecordImagesResponse {
  images: MealRecordImage[];
}

@doc("A JPEG or PNG of at most 15 MB. HEIC and WebP are converted to JPEG by the client before upload.")
model UploadMealRecordImageRequest {
  file: HttpPart<File>;
}

@doc("Trimmed; blank or omitted clears the caption.")
model UpdateMealRecordImageRequest {
  @maxLength(100)
  caption?: string;
}

@doc("Every image id of the meal record exactly once, in the new display order.")
model ReorderMealRecordImagesRequest {
  @maxItems(10)
  imageIds: uuid[];
}

model MealRecordsResponse {
  mealRecords: MealRecord[];
}

@doc("An unpublished draft of a 食べた記録 stored separately from published meal records and public images. Admin only.")
model MealRecordDraft {
  id: uuid;
  shops: MealRecordShop[];
  venueName?: string;

  @doc("Eating date as an ISO 8601 calendar date (YYYY-MM-DD). Absent when unknown.")
  eatenOn?: string;

  menuItems: MenuItem[];
  totalPrice?: int32;

  @doc("0 to 100. Absent when not rated.")
  rate?: float64;

  @doc("Selected shops whose own お気に入り度 will be updated to rate upon publish.")
  rateShopIds: uuid[];

  publicNote?: string;
  privateNote?: string;

  @doc("Private draft images served via the admin-only image route in display order.")
  images: MealRecordImage[];
}

model MealRecordDraftsResponse {
  drafts: MealRecordDraft[];
}

@doc("Draft input for an unpublished 食べた記録. May omit both shopIds and venueName.")
model MealRecordDraftInput {
  shopIds: uuid[];

  @doc("ISO 8601 calendar date (YYYY-MM-DD), no later than tomorrow. Omit when unknown.")
  eatenOn?: string;

  @maxItems(10)
  menuItems?: MenuItemInput[];

  @minValue(0)
  @maxValue(100)
  rate?: float64;

  rateShopIds?: uuid[];

  @maxLength(100)
  venueName?: string;

  @maxLength(2000)
  publicNote?: string;

  @maxLength(2000)
  privateNote?: string;
}

@doc("""
  A meal record as written by the admin. Strings are trimmed and a blank string means not set.
  On update every field is replaced, so an omitted field is cleared.
  """)
model MealRecordInput {
  @doc("提供店舗 in display order. May be empty only when venueName is set, so the record stays reachable from its venue.")
  shopIds: uuid[];
  @doc("ISO 8601 calendar date (YYYY-MM-DD), no later than tomorrow. Omit when unknown.")
  eatenOn?: string;

  @doc("食べたメニュー in display order, at most 10. Omit for none.")
  @maxItems(10)
  menuItems?: MenuItemInput[];

  @doc("0 to 100. Omit when not rated.")
  @minValue(0)
  @maxValue(100)
  rate?: float64;

  @doc("Shops among shopIds whose own お気に入り度 is set to this rate on save. Ignored when rate is omitted.")
  rateShopIds?: uuid[];

  @maxLength(100)
  venueName?: string;

  @maxLength(2000)
  publicNote?: string;

  @maxLength(2000)
  privateNote?: string;
}

@doc("One 食べたメニュー as written by the admin. The name is trimmed and must not be blank.")
model MenuItemInput {
  @maxLength(200)
  name: string;

  @doc("True for a 限定メニュー. Omit for false.")
  isLimited?: boolean;

  @doc("Price in yen, 0 to 10,000,000. Omit when not recorded.")
  @minValue(0)
  @maxValue(10000000)
  price?: int32;
}

model NearestStation {
  @doc("Station name without the 駅 suffix, e.g. 渋谷.")
  name: string;

  @doc("Straight-line distance from the shop, in meters.")
  distanceMeters: int32;
}

model TemporaryClosure {
  @doc("First day of the closure (YYYY-MM-DD).")
  startsOn: string;

  @doc("Day the shop opens again (YYYY-MM-DD), after startsOn. Absent when not decided.")
  reopensOn?: string;
}

@doc("A blank or missing startsOn means no 臨時休業. reopensOn needs startsOn and must come after it.")
model TemporaryClosureInput {
  startsOn?: string;
  reopensOn?: string;
}

@doc("weekly = a fixed 週間スケジュール in days; irregular = 不定休, no schedule.")
union BusinessHoursKind {
  "weekly",
  "irregular",
}

@doc("The row a schedule is for: a weekday, or holiday for 祝日.")
union BusinessDay {
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
  "holiday",
}

@doc("One time range of a business day. Times are HH:MM in Japan time.")
model BusinessPeriod {
  @doc("From 00:00 to 23:59.")
  opensAt: string;

  @doc("After opensAt and at most 24 hours later. Past midnight counts on from 24:00, so 2 a.m. the next morning is 26:00.")
  closesAt: string;
}

model BusinessDayHours {
  day: BusinessDay;

  @doc("Time ranges in order, not overlapping, at most 4. Empty on a 定休日.")
  periods: BusinessPeriod[];

  @doc("Weeks of the month (1 to 5, ascending) on which this weekday is closed, e.g. [2, 4] for 第2・第4. Absent when none. Weekdays with periods only.")
  closedWeeks?: int32[];
}

model BusinessHours {
  kind: BusinessHoursKind;

  @doc("For weekly, one row for each weekday mon to sun, then an optional holiday row; without it 祝日 follow their weekday. Empty for irregular.")
  days: BusinessDayHours[];

  @doc("補足, at most 500 characters: what the schedule cannot express. Absent when not set.")
  note?: string;

  @doc("確認日 (YYYY-MM-DD): when the hours were last confirmed. Absent when not recorded.")
  checkedOn?: string;
}

@doc("A missing kind means 営業時間不明 and clears the stored hours. Otherwise the same shape as BusinessHours; a blank note or checkedOn means not set.")
model BusinessHoursInput {
  kind?: BusinessHoursKind;
  days?: BusinessDayHours[];
  note?: string;
  checkedOn?: string;
}

model ShopLink {
  type: ShopLinkType;

  @doc("Display text. Absent when not set; clients fall back to the type name.")
  label?: string;

  url: string;
}

@doc("An http(s) URL of at most 2048 characters with an optional label of at most 100 characters.")
model ShopLinkInput {
  type: ShopLinkType;

  @maxLength(100)
  label?: string;

  @maxLength(2048)
  url: string;
}

model Tag {
  id: uuid;
  category?: CategorySlug;
  label: string;
  slug: string;
  color: string;
  sortOrder: int32;
}

model ShopsResponse {
  shops: Shop[];
}

model TagsResponse {
  tags: Tag[];
}

model TagInput {
  id?: uuid;
  category?: CategorySlug;
  label: string;
  slug: string;
  color: string;
  sortOrder: int32;
}

model SaveTagsRequest {
  tags: TagInput[];
}

model AddShopRequest {
  @doc("The shop name must contain a character other than whitespace or U+FEFF.")
  @minLength(1)
  name: string;
  nameKana?: string;
  @minValue(-90)
  @maxValue(90)
  lat: float64;

  @minValue(-180)
  @maxValue(180)
  lng: float64;
  address: string;
  openedAt?: string;
  closedAt?: string;

  @doc("Omit when the shop has no 臨時休業.")
  temporaryClosure?: TemporaryClosureInput;

  @doc("Omit when the 営業時間 are unknown.")
  businessHours?: BusinessHoursInput;

  @doc("Omit (or send a blank string) for a shop entered by hand. Must be unique among shops when set.")
  googlePlaceId?: string;

  category: CategorySlug;
  tagIds: uuid[];

  @doc("Omit when not set.")
  wishLevel?: WishLevel;

  @doc("公開メモ, trimmed. Omit (or send a blank string) for none.")
  @maxLength(2000)
  publicNote?: string;

  @doc("At most 10 links. Array order only matters among links of the same type. Omit for none.")
  @maxItems(10)
  links?: ShopLinkInput[];
}

model UpdateShopRequest {
  @doc("The shop name must contain a character other than whitespace or U+FEFF.")
  @minLength(1)
  name: string;

  @doc("Omit to keep the stored reading (older clients); a blank string clears it.")
  nameKana?: string;

  @minValue(-90)
  @maxValue(90)
  lat: float64;

  @minValue(-180)
  @maxValue(180)
  lng: float64;
  address: string;
  @doc("Omit to clear the stored date (unlike other optional fields, which keep stored values when omitted).")
  openedAt?: string;

  @doc("Omit to clear the stored date (unlike other optional fields, which keep stored values when omitted).")
  closedAt?: string;

  @doc("Omit to keep the stored 臨時休業 (older clients); an object without startsOn clears it.")
  temporaryClosure?: TemporaryClosureInput;

  @doc("Omit to keep the stored 営業時間 (older clients); an object without kind clears them.")
  businessHours?: BusinessHoursInput;

  @doc("Omit to keep the stored place id (older clients); a blank string clears it.")
  googlePlaceId?: string;

  category: CategorySlug;

  @doc("Deprecated and ignored by the server: 食べた is derived from meal records. Older clients still send it.")
  eaten?: boolean;

  @doc("Deprecated and ignored by the server: the shop's rate is set with setShopRate. Older clients still send it.")
  rate?: float64;

  tagIds: uuid[];

  @doc("Omit to keep the stored 気になる度 (older clients); an empty string clears it.")
  wishLevel?: WishLevel | "";

  @doc("公開メモ, trimmed. Omit to keep the stored one (older clients); a blank string clears it.")
  @maxLength(2000)
  publicNote?: string;

  @doc("Omit to keep the stored links (older clients); an array replaces them all. Array order only matters among links of the same type. At most 10.")
  @maxItems(10)
  links?: ShopLinkInput[];
}

model PlaceSuggestion {
  placeId: string;
  mainText: string;
  secondaryText?: string;
}

model PlaceSuggestionsResponse {
  suggestions: PlaceSuggestion[];
}

model GeocodeCandidate {
  @doc("Matched address label returned by the GSI address search API.")
  title: string;

  lat: float64;
  lng: float64;
}

model GeocodeResponse {
  candidates: GeocodeCandidate[];
}

@get
@route("/shops")
op listShops(): OkResponse<ShopsResponse> | InternalServerErrorResponse<InternalErrorBody>;

@get
@route("/tags")
op listTags(): OkResponse<TagsResponse> | InternalServerErrorResponse<InternalErrorBody>;

@put
@route("/auth/tags")
op saveTags(
  @body body: SaveTagsRequest,
): RequestBodyErrorResponse | OkResponse<TagsResponse> | BadRequestResponse<TagBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@post
@route("/auth/google")
@doc("Signs the administrator in. Once an administrator is bound, every other Google account gets 403 and nothing about it is stored.")
op googleAuth(@body body: GoogleAuthRequest): RequestBodyErrorResponse | OkResponse<AuthResponse> | BadRequestResponse<GoogleAuthBadRequestErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | InternalServerErrorResponse<SessionCreationFailedErrorBody>;

@get
@route("/auth/me")
op me(): OkResponse<User> | BadRequestResponse<InvalidRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@post
@route("/auth/logout")
op logout(): OkEmptyResponse | BadRequestResponse<InvalidRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@get
@route("/auth/sessions")
op listSessions(): OkResponse<SessionsResponse> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Revokes one of the current user's sessions. Revoking the current session also clears the cookie.")
@delete
@route("/auth/sessions/{id}")
op revokeSession(
  @path id: uuid,
): OkEmptyResponse | UnauthorizedResponse<AuthenticationRequiredErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Revokes every session of the current user except the current one.")
@post
@route("/auth/sessions/revoke-others")
op revokeOtherSessions(): OkEmptyResponse | UnauthorizedResponse<AuthenticationRequiredErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Lists the admin's active short-lived API tokens. Cookie admin session only.")
@get
@route("/auth/api-tokens")
op listApiTokens(): OkResponse<ApiTokensResponse> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Issues a 24-hour admin API token scoped to shop writes, geocoding, and Google Places Place ID lookup. Cookie admin session only.")
@post
@route("/auth/api-tokens")
op createApiToken(
  @body body: CreateApiTokenRequest,
): RequestBodyErrorResponse | OkResponse<CreateApiTokenResponse> | BadRequestResponse<InvalidRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Revokes one of the admin's API tokens. Cookie admin session only.")
@delete
@route("/auth/api-tokens/{id}")
op revokeApiToken(
  @path id: uuid,
): OkEmptyResponse | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Admin-only forced backup, even when the DB has not changed. Requires application/json Content-Type. Returns after snapshot and configured R2 upload complete.")
@post
@route("/auth/admin/backups")
op forceBackup(): NoContentResponse | BadRequestResponse<InvalidRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | ServiceUnavailableResponse<BackupBusyErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Counts and latencies of API requests by the hour, kept for 30 days. Cookie admin session only.")
@get
@route("/auth/admin/request-counts")
op listRequestCounts(
  @doc("Start of the first hour to cover, as an ISO 8601 UTC instant. From the oldest hour kept when omitted.")
  @query
  since?: string,

  @doc("Start of the last hour to cover, as an ISO 8601 UTC instant. Up to the current hour when omitted.")
  @query
  until?: string,

  @doc("Limits `requestCounts` to one route, named as in `routes`.")
  @query
  route?: string,
): OkResponse<RequestCountsResponse> | BadRequestResponse<InvalidRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Use of the host's CPU, memory and disks by the hour, kept for 30 days, and the monitor's record of problems and of its checks of the site. Cookie admin session only.")
@get
@route("/auth/admin/monitoring")
op getMonitoring(
  @doc("Start of the first hour of `hostUsage` to cover, as an ISO 8601 UTC instant. From the oldest hour kept when omitted.")
  @query
  since?: string,

  @doc("Start of the last hour of `hostUsage` to cover, as an ISO 8601 UTC instant. Up to the current hour when omitted.")
  @query
  until?: string,
): OkResponse<MonitoringResponse> | BadRequestResponse<InvalidRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Adds a shop. Accepts an admin cookie session or a short-lived admin Bearer API token.")
@post
@route("/auth/shops")
op addShop(
  @body body: AddShopRequest,
): RequestBodyErrorResponse | OkResponse<Shop> | BadRequestResponse<AddShopBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Replaces a shop's fields (omitted openedAt and closedAt clear stored dates; other omitted optional fields keep stored values). Accepts an admin cookie session or a short-lived admin Bearer API token.")
@put
@route("/auth/shops/{id}")
op updateShop(
  @path id: uuid,
  @body body: UpdateShopRequest,
): RequestBodyErrorResponse | OkResponse<Shop> | BadRequestResponse<UpdateShopBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Deletes a shop with its tags and links. A shop with meal records cannot be deleted (409).")
@delete
@route("/auth/shops/{id}")
op deleteShop(
  @path id: uuid,
): NoContentResponse | BadRequestResponse<InvalidRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | ConflictResponse<ShopHasMealRecordsErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@put
@route("/auth/shops/{id}/rate")
op setShopRate(
  @path id: uuid,
  @body body: SetShopRateRequest,
): RequestBodyErrorResponse | NoContentResponse | BadRequestResponse<InvalidRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@put
@route("/auth/shops/{id}/representative-meal-record")
op setRepresentativeMealRecord(
  @path id: uuid,
  @body body: SetRepresentativeMealRecordRequest,
): RequestBodyErrorResponse | NoContentResponse | BadRequestResponse<InvalidRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("A shop's meal records, newest first. privateNote is included only for the admin.")
@get
@route("/shops/{id}/meal-records")
op listMealRecords(
  @path id: uuid,
): OkResponse<MealRecordsResponse> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Every meal record, newest first. privateNote is included only for the admin.")
@get
@route("/meal-records")
op listAllMealRecords(): OkResponse<MealRecordsResponse> | InternalServerErrorResponse<InternalErrorBody>;

@doc("A single meal record by id. privateNote is included only for the admin.")
@get
@route("/meal-records/{mealRecordId}")
op getMealRecord(
  @path mealRecordId: uuid,
): OkResponse<MealRecord> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@post
@route("/auth/meal-records")
op addMealRecord(
  @body body: MealRecordInput,
): RequestBodyErrorResponse | OkResponse<MealRecord> | BadRequestResponse<MealRecordBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@get
@route("/venues")
op listVenues(): OkResponse<VenuesResponse> | InternalServerErrorResponse<InternalErrorBody>;

@get
@route("/venues/{venueId}/meal-records")
op listVenueMealRecords(@path venueId: uuid): OkResponse<VenueMealRecordsResponse> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Replaces every field of a meal record.")
@put
@route("/auth/meal-records/{mealRecordId}")
op updateMealRecord(
  @path mealRecordId: uuid,
  @body body: MealRecordInput,
): RequestBodyErrorResponse | OkResponse<MealRecord> | BadRequestResponse<MealRecordBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Deletes a meal record with its images.")
@delete
@route("/auth/meal-records/{mealRecordId}")
op deleteMealRecord(
  @path mealRecordId: uuid,
): NoContentResponse | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("""
  Adds an image at the end of a meal record's images (at most 10). The server applies the EXIF orientation,
  scales the long edge down to 2048 px and stores a JPEG without metadata.
  The request's Origin must be the site's own origin, or a localhost one on an http (local development) site;
  403 otherwise.
  """)
@post
@route("/auth/meal-records/{mealRecordId}/images")
op uploadMealRecordImage(
  @path mealRecordId: uuid,
  @header contentType: "multipart/form-data",
  @multipartBody body: UploadMealRecordImageRequest,
): OkResponse<MealRecordImage> | BadRequestResponse<MealRecordImageBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | ConflictResponse<MealRecordImageLimitReachedErrorBody> | InternalServerErrorResponse<InternalErrorBody> | ServiceUnavailableResponse<MealRecordImageProcessingBusyErrorBody | MealRecordImagesStorageUnconfiguredErrorBody>;

@doc("Replaces the display order of a meal record's images.")
@put
@route("/auth/meal-records/{mealRecordId}/images/order")
op reorderMealRecordImages(
  @path mealRecordId: uuid,
  @body body: ReorderMealRecordImagesRequest,
): RequestBodyErrorResponse | OkResponse<MealRecordImagesResponse> | BadRequestResponse<MealRecordImageBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Updates an image's caption.")
@put
@route("/auth/meal-record-images/{imageId}")
op updateMealRecordImage(
  @path imageId: uuid,
  @body body: UpdateMealRecordImageRequest,
): RequestBodyErrorResponse | OkResponse<MealRecordImage> | BadRequestResponse<MealRecordImageBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@delete
@route("/auth/meal-record-images/{imageId}")
op deleteMealRecordImage(
  @path imageId: uuid,
): NoContentResponse | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Lists the admin's unpublished meal record drafts, newest first. Admin cookie session only.")
@get
@route("/auth/meal-record-drafts")
op listMealRecordDrafts(): OkResponse<MealRecordDraftsResponse> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Creates a new unpublished meal record draft. Admin cookie session only.")
@post
@route("/auth/meal-record-drafts")
op createMealRecordDraft(
  @body body: MealRecordDraftInput,
): RequestBodyErrorResponse | OkResponse<MealRecordDraft> | BadRequestResponse<MealRecordBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Reads a single meal record draft. Admin cookie session only.")
@get
@route("/auth/meal-record-drafts/{draftId}")
op getMealRecordDraft(
  @path draftId: uuid,
): OkResponse<MealRecordDraft> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Replaces every field of a meal record draft. Admin cookie session only.")
@put
@route("/auth/meal-record-drafts/{draftId}")
op updateMealRecordDraft(
  @path draftId: uuid,
  @body body: MealRecordDraftInput,
): RequestBodyErrorResponse | OkResponse<MealRecordDraft> | BadRequestResponse<MealRecordBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Deletes a meal record draft and its private draft images. Admin cookie session only.")
@delete
@route("/auth/meal-record-drafts/{draftId}")
op deleteMealRecordDraft(
  @path draftId: uuid,
): NoContentResponse | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Promotes a meal record draft to a published meal record, copying its private images to public storage and removing the draft. Admin cookie session only.")
@post
@route("/auth/meal-record-drafts/{draftId}/publish")
op publishMealRecordDraft(
  @path draftId: uuid,
): OkResponse<MealRecord> | BadRequestResponse<MealRecordBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody> | ServiceUnavailableResponse<MealRecordImagesStorageUnconfiguredErrorBody>;

@doc("Adds a private image to a meal record draft (at most 10). Same Origin check and JPEG processing as published meal record images.")
@post
@route("/auth/meal-record-drafts/{draftId}/images")
op uploadMealRecordDraftImage(
  @path draftId: uuid,
  @header contentType: "multipart/form-data",
  @multipartBody body: UploadMealRecordImageRequest,
): OkResponse<MealRecordImage> | BadRequestResponse<MealRecordImageBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | ConflictResponse<MealRecordImageLimitReachedErrorBody> | InternalServerErrorResponse<InternalErrorBody> | ServiceUnavailableResponse<MealRecordImageProcessingBusyErrorBody | MealRecordImagesStorageUnconfiguredErrorBody>;

@doc("Replaces the display order of a draft's images.")
@put
@route("/auth/meal-record-drafts/{draftId}/images/order")
op reorderMealRecordDraftImages(
  @path draftId: uuid,
  @body body: ReorderMealRecordImagesRequest,
): RequestBodyErrorResponse | OkResponse<MealRecordImagesResponse> | BadRequestResponse<MealRecordImageBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Updates a draft image's caption.")
@put
@route("/auth/meal-record-draft-images/{imageId}")
op updateMealRecordDraftImage(
  @path imageId: uuid,
  @body body: UpdateMealRecordImageRequest,
): RequestBodyErrorResponse | OkResponse<MealRecordImage> | BadRequestResponse<MealRecordImageBadRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Deletes a private draft image.")
@delete
@route("/auth/meal-record-draft-images/{imageId}")
op deleteMealRecordDraftImage(
  @path imageId: uuid,
): NoContentResponse | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | NotFoundResponse<NotFoundErrorBody> | InternalServerErrorResponse<InternalErrorBody>;

@doc("Admin Google Places (New) autocomplete proxy used to look up a googlePlaceId (accepts admin cookie session or Bearer API token). A blank query returns no suggestions.")
@get
@route("/auth/google-places/autocomplete")
op googlePlacesAutocomplete(
  @query q: string,
  @doc("Optional client-generated session token.")
  @maxLength(36)
  @pattern("^[A-Za-z0-9_-]{1,36}$")
  @query
  sessionToken?: string,
  @doc("With lng, biases suggestions toward this point, e.g. where a photo was taken. Ignored alone.")
  @minValue(-90)
  @maxValue(90)
  @query
  lat?: float64,
  @doc("With lat, biases suggestions toward this point. Ignored alone.")
  @minValue(-180)
  @maxValue(180)
  @query
  lng?: float64,
): OkResponse<PlaceSuggestionsResponse> | BadRequestResponse<InvalidRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | InternalServerErrorResponse<InternalErrorBody> | BadGatewayResponse<GooglePlacesFailedErrorBody> | ServiceUnavailableResponse<GooglePlacesNotConfiguredErrorBody>;

@doc("Admin Japanese address geocoding proxy backed by the GSI address search API (accepts admin cookie session or Bearer API token). A blank query returns no candidates.")
@get
@route("/auth/geocode")
op geocodeAddress(
  @query q: string,
): OkResponse<GeocodeResponse> | BadRequestResponse<InvalidRequestErrorBody> | UnauthorizedResponse<AuthenticationRequiredErrorBody> | ForbiddenResponse<PermissionDeniedErrorBody> | InternalServerErrorResponse<InternalErrorBody> | BadGatewayResponse<GeocodeFailedErrorBody>;
