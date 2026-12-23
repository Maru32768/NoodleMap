package dev.marulabs.noodlemap.errors

import io.ktor.http.HttpStatusCode
import kotlinx.serialization.Serializable

typealias ErrorType = dev.marulabs.noodlemap.generated.models.ErrorType
typealias FieldErrorType = dev.marulabs.noodlemap.generated.models.FieldErrorType

@Serializable
data class FieldError(
    val field: String,
    val type: FieldErrorType,
    val message: String? = null,
)

/**
 * Wire body for all error responses. Matches the JSON the frontend already consumes:
 * `{ type, message?, fieldErrors? }`. This is the single serialization point so the
 * shape cannot drift per endpoint.
 */
@Serializable
data class ErrorBody(
    val type: ErrorType,
    val message: String? = null,
    val fieldErrors: List<FieldError>? = null,
)

/**
 * Base for all expected domain failures. Each subtype owns how it surfaces over HTTP
 * (status + type + field errors), so [dev.marulabs.noodlemap.errors.installStatusPages]
 * can render any of them generically — no per-type `when`, no drift.
 */
sealed class DomainException(
    val status: HttpStatusCode,
    val type: ErrorType,
    val publicMessage: String? = null,
    val fieldErrors: List<FieldError> = emptyList(),
    cause: Throwable? = null,
) : RuntimeException(publicMessage, cause) {

    class RequestBodyTooLarge :
        DomainException(HttpStatusCode.PayloadTooLarge, ErrorType.REQUEST_BODY_TOO_LARGE, "request body exceeds 256 KiB")

    class RequestBodyBusy :
        DomainException(HttpStatusCode.ServiceUnavailable, ErrorType.REQUEST_BODY_BUSY, "too many request bodies are being processed")

    class RequestBodyTimeout :
        DomainException(HttpStatusCode.RequestTimeout, ErrorType.REQUEST_BODY_TIMEOUT, "request body receive timed out")

    class BackupBusy :
        DomainException(HttpStatusCode.ServiceUnavailable, ErrorType.BACKUP_BUSY, "backup already running")

    fun toBody(): ErrorBody = ErrorBody(
        type = type,
        message = publicMessage,
        fieldErrors = fieldErrors.ifEmpty { null },
    )

    class AuthenticationRequired :
        DomainException(HttpStatusCode.Unauthorized, ErrorType.AUTHENTICATION_REQUIRED, "authentication required")

    class PermissionDenied :
        DomainException(HttpStatusCode.Forbidden, ErrorType.PERMISSION_DENIED, "permission denied")

    class NotFound :
        DomainException(HttpStatusCode.NotFound, ErrorType.NOT_FOUND, "not found")

    class InvalidRequest(message: String = "invalid request") :
        DomainException(HttpStatusCode.BadRequest, ErrorType.INVALID_REQUEST, message)

    class InvalidRequestWithFields(message: String, fields: List<FieldError>) :
        DomainException(HttpStatusCode.BadRequest, ErrorType.INVALID_REQUEST, message, fields)

    class GoogleAuthFailed(cause: Throwable? = null) :
        DomainException(HttpStatusCode.BadRequest, ErrorType.GOOGLE_AUTH_FAILED, "failed to authenticate with Google", cause = cause)

    class SessionCreationFailed(cause: Throwable? = null) :
        DomainException(HttpStatusCode.InternalServerError, ErrorType.SESSION_CREATION_FAILED, "failed to create session", cause = cause)

    class GooglePlacesNotConfigured :
        DomainException(HttpStatusCode.ServiceUnavailable, ErrorType.GOOGLE_PLACES_NOT_CONFIGURED, "google places is not configured")

    class GooglePlacesFailed(cause: Throwable? = null) :
        DomainException(HttpStatusCode.BadGateway, ErrorType.GOOGLE_PLACES_FAILED, "google places request failed", cause = cause)

    class GeocodeFailed(cause: Throwable? = null) :
        DomainException(HttpStatusCode.BadGateway, ErrorType.GEOCODE_FAILED, "geocode request failed", cause = cause)

    class DuplicateTagSlug :
        DomainException(
            HttpStatusCode.BadRequest, ErrorType.INVALID_REQUEST, "duplicate slug",
            listOf(FieldError("slug", FieldErrorType.DUPLICATE)),
        )

    class DuplicateGooglePlaceId :
        DomainException(
            HttpStatusCode.BadRequest, ErrorType.INVALID_REQUEST, "duplicate google place id",
            listOf(FieldError("googlePlaceId", FieldErrorType.DUPLICATE)),
        )

    class InvalidShopTagIds :
        DomainException(
            HttpStatusCode.BadRequest, ErrorType.INVALID_REQUEST, "invalid tag ids",
            listOf(FieldError("tagIds", FieldErrorType.UNKNOWN)),
        )

    class ShopHasMealRecords :
        DomainException(HttpStatusCode.Conflict, ErrorType.SHOP_HAS_MEAL_RECORDS, "shop has meal records")

    class MealRecordImageLimitReached :
        DomainException(HttpStatusCode.Conflict, ErrorType.MEAL_RECORD_IMAGE_LIMIT_REACHED, "meal record has the maximum number of images")

    class MealRecordImageProcessingBusy :
        DomainException(HttpStatusCode.ServiceUnavailable, ErrorType.MEAL_RECORD_IMAGE_PROCESSING_BUSY, "too many images are being processed")

    class MealRecordImagesStorageUnconfigured :
        DomainException(HttpStatusCode.ServiceUnavailable, ErrorType.MEAL_RECORD_IMAGES_STORAGE_UNCONFIGURED, "mealRecord image storage is not configured")

    class InvalidTagCommand :
        DomainException(HttpStatusCode.BadRequest, ErrorType.INVALID_REQUEST, "invalid tag")
}
