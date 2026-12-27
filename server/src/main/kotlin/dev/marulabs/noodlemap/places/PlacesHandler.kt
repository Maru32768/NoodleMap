package dev.marulabs.noodlemap.places

import dev.marulabs.noodlemap.auth.SessionService
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthGooglePlacesAutocompleteController
import dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall
import dev.marulabs.noodlemap.generated.models.PlaceSuggestion
import dev.marulabs.noodlemap.generated.models.PlaceSuggestionsResponse
import dev.marulabs.noodlemap.http.sendLookup
import dev.marulabs.noodlemap.http.trimLookupText
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.time.Duration
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject

/**
 * Admin-only proxy to Google Places API (New) autocomplete, used only to find a googlePlaceId.
 * Coordinates and shop details are never fetched from Google Places.
 * [baseUrl] is injectable so tests can point it at a local fake.
 */
class PlacesHandler(
    private val sessions: SessionService,
    private val apiKey: String,
    private val baseUrl: String = "https://places.googleapis.com",
    private val http: HttpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build(),
) : ApiV1AuthGooglePlacesAutocompleteController {

    override suspend fun googlePlacesAutocomplete(
        q: String,
        sessionToken: String?,
        lat: Double?,
        lng: Double?,
        call: TypedApplicationCall<PlaceSuggestionsResponse>,
    ) {
        sessions.requireShopEditor(call)
        requireKey()
        if (sessionToken != null) requireSessionToken(sessionToken)
        val near = if (lat != null && lng != null) lat to lng else null
        if (near != null && (near.first !in -90.0..90.0 || near.second !in -180.0..180.0)) {
            throw DomainException.InvalidRequest("invalid location")
        }
        val input = q.trimLookupText()
        if (input.isEmpty()) {
            call.respondTyped(PlaceSuggestionsResponse(emptyList()))
            return
        }

        val body = buildJsonObject {
            put("input", input)
            if (sessionToken != null) put("sessionToken", sessionToken)
            put("languageCode", "ja")
            put("regionCode", "JP")
            putJsonArray("includedRegionCodes") { add("jp") }
            if (near != null) {
                putJsonObject("locationBias") {
                    putJsonObject("circle") {
                        putJsonObject("center") {
                            put("latitude", near.first)
                            put("longitude", near.second)
                        }
                        put("radius", LOCATION_BIAS_RADIUS_M)
                    }
                }
            }
        }
        val request = request("/v1/places:autocomplete", AUTOCOMPLETE_FIELDS)
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
        val res = send(request)

        call.respondTyped(
            PlaceSuggestionsResponse(
                res.suggestions.mapNotNull { suggestion ->
                    val prediction = suggestion.placePrediction ?: return@mapNotNull null
                    val format = prediction.structuredFormat
                    val label = format?.mainText.valueOrNull()
                        ?: prediction.text.valueOrNull()
                        ?: return@mapNotNull null
                    PlaceSuggestion(
                        placeId = prediction.placeId.trimLookupText(),
                        mainText = label,
                        secondaryText = format?.secondaryText.valueOrNull(),
                    )
                },
            ),
        )
    }

    private fun requireKey() {
        if (apiKey.isBlank()) throw DomainException.GooglePlacesNotConfigured()
    }

    private fun requireSessionToken(token: String) {
        if (!SESSION_TOKEN.matches(token)) throw DomainException.InvalidRequest("invalid session token")
    }

    private fun request(path: String, fieldMask: String): HttpRequest.Builder =
        HttpRequest.newBuilder(URI.create(baseUrl + path))
            .timeout(Duration.ofSeconds(10))
            .header("X-Goog-Api-Key", apiKey)
            .header("X-Goog-FieldMask", fieldMask)

    private suspend fun send(request: HttpRequest.Builder): AutocompleteResponse {
        val res = try {
            http.sendLookup(request.build())
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw DomainException.GooglePlacesFailed(e)
        }
        val status = res.statusCode()
        if (status != 200) {
            if (isClientError(status, res.body())) {
                throw DomainException.InvalidRequest("google places rejected the request")
            }
            throw DomainException.GooglePlacesFailed(IllegalStateException("Google Places HTTP $status"))
        }
        return try {
            val body = json.decodeFromString<JsonObject>(res.body())
            // Empty results may be serialized as {} with the selected field mask.
            require(body.isEmpty() || ("suggestions" in body && "error" !in body))
            json.decodeFromJsonElement<AutocompleteResponse>(body).also { response ->
                require(response.suggestions.none { it.placePrediction?.placeId?.trimLookupText()?.isEmpty() == true })
            }
        } catch (_: IllegalArgumentException) {
            // Decoder exceptions can include private fragments of the upstream response.
            throw DomainException.GooglePlacesFailed(IllegalStateException("Invalid Google Places response"))
        }
    }

    companion object {
        private val json = Json { ignoreUnknownKeys = true }
        private val SESSION_TOKEN = Regex("^[A-Za-z0-9_-]{1,36}$")
        // A bias, not a restriction: a shop the admin names outright still shows when it is farther.
        private const val LOCATION_BIAS_RADIUS_M = 300.0
        private const val AUTOCOMPLETE_FIELDS =
            "suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat"

        /**
         * Bad input is the caller's error; key, quota, and permission problems such as 400 API_KEY_INVALID
         * or 403 are ours and stay 502.
         */
        private fun isClientError(status: Int, body: String): Boolean {
            if (status != 400 || "API_KEY" in body) return false
            val response = try {
                json.decodeFromString<ErrorResponse>(body)
            } catch (_: IllegalArgumentException) {
                return false
            }
            return response.error.status == "INVALID_ARGUMENT"
        }
    }
}

@Serializable
private data class ErrorResponse(val error: PlacesError)

@Serializable
private data class PlacesError(val status: String)

@Serializable
private data class AutocompleteResponse(val suggestions: List<Suggestion> = emptyList())

@Serializable
private data class Suggestion(val placePrediction: PlacePrediction? = null)

@Serializable
private data class PlacePrediction(
    val placeId: String,
    val text: LocalizedText? = null,
    val structuredFormat: StructuredFormat? = null,
)

@Serializable
private data class StructuredFormat(val mainText: LocalizedText? = null, val secondaryText: LocalizedText? = null)

@Serializable
private data class LocalizedText(val text: String = "")

private fun LocalizedText?.valueOrNull(): String? = this?.text?.trimLookupText()?.ifEmpty { null }
