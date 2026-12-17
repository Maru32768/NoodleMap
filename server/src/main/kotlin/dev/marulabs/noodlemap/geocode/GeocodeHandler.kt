package dev.marulabs.noodlemap.geocode

import dev.marulabs.noodlemap.auth.SessionService
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthGeocodeController
import dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall
import dev.marulabs.noodlemap.generated.models.GeocodeCandidate
import dev.marulabs.noodlemap.generated.models.GeocodeResponse
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.future.await
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.slf4j.LoggerFactory

/**
 * Admin-only proxy to the GSI address search API (https://msearch.gsi.go.jp/address-search/AddressSearch).
 * [baseUrl] is injectable so tests can point it at a local fake.
 */
class GeocodeHandler(
    private val sessions: SessionService,
    private val baseUrl: String = "https://msearch.gsi.go.jp",
    private val http: HttpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build(),
) : ApiV1AuthGeocodeController {

    override suspend fun geocodeAddress(q: String, call: TypedApplicationCall<GeocodeResponse>) {
        sessions.requireShopEditor(call)
        val trimmed = q.trim()
        if (trimmed.length > MAX_QUERY_LENGTH) {
            throw DomainException.InvalidRequest("query too long")
        }
        if (trimmed.isEmpty()) {
            call.respondTyped(GeocodeResponse(emptyList()))
            return
        }

        val candidates = buildQueryCandidates(trimmed)
        val expectsLotLevel = HAS_DIGIT.containsMatchIn(trimmed)
        var coarseFallback: List<GeocodeCandidate>? = null
        for (query in candidates) {
            val hits = fetchCandidates(query)
            if (hits.isEmpty()) continue
            if (!expectsLotLevel || hits.any { hasLotLevelMatch(it.title) }) {
                call.respondTyped(GeocodeResponse(hits))
                return
            }
            if (coarseFallback == null) coarseFallback = hits
        }
        call.respondTyped(GeocodeResponse(coarseFallback.orEmpty()))
    }

    private suspend fun fetchCandidates(query: String): List<GeocodeCandidate> {
        val encoded = URLEncoder.encode(query, Charsets.UTF_8)
        val request = HttpRequest.newBuilder(URI.create("$baseUrl/address-search/AddressSearch?q=$encoded"))
            .timeout(Duration.ofSeconds(10))
            .header("User-Agent", USER_AGENT)
            .GET()
            .build()
        val res = try {
            http.sendAsync(request, HttpResponse.BodyHandlers.ofString()).await()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            throw DomainException.GeocodeFailed(e)
        }
        val status = res.statusCode()
        if (status !in 200..299) {
            log.warn("GSI geocode HTTP {}: {}", status, res.body().take(500))
            throw DomainException.GeocodeFailed(IllegalStateException("GSI geocode HTTP $status"))
        }
        val features = try {
            json.decodeFromString<List<GsiFeature>>(res.body())
        } catch (e: Exception) {
            throw DomainException.GeocodeFailed(e)
        }
        return features.mapNotNull { feature ->
            val coords = feature.geometry?.coordinates ?: return@mapNotNull null
            if (coords.size < 2) return@mapNotNull null
            // GeoJSON coordinates are [longitude, latitude].
            val lng = coords[0]
            val lat = coords[1]
            val title = feature.properties?.title?.trim().orEmpty()
            if (title.isEmpty() || !lat.isFinite() || !lng.isFinite() || lat !in -90.0..90.0 || lng !in -180.0..180.0) {
                return@mapNotNull null
            }
            GeocodeCandidate(title = title, lat = lat, lng = lng)
        }.take(MAX_CANDIDATES)
    }

    companion object {
        private val log = LoggerFactory.getLogger(GeocodeHandler::class.java)
        private val json = Json { ignoreUnknownKeys = true }
        private const val USER_AGENT = "NoodleMap/1.0"
        private const val MAX_QUERY_LENGTH = 300
        private const val MAX_CANDIDATES = 10

        // Not \S: in Java that also matches the full-width space U+3000.
        private val LEADING_POSTAL_CODE = Regex("^〒[0-9０-９\\-－]+[\\s　]+")
        private val TRAILING_AFTER_NUMBER = Regex("(?<=[0-9０-９番地号丁目])[\\s　]+.*$")
        private val KYOTO_STREET =
            Regex("(京都市[^区\\s　]{1,4}区)[^0-9０-９\\s　]+?通[^0-9０-９\\s　]*?(?:上る|下る|東入ル?|西入ル?|上ル|下ル)[\\s　]*")
        private val TRAILING_BRANCH_NUMBER = Regex("(?:[\\-－−‐ー][0-9０-９]+|[0-9０-９]+号)$")
        private val HAS_DIGIT = Regex("[0-9０-９]")
        private val LOT_LEVEL_TITLE = Regex("[0-9０-９]+(?:番地?|号)")

        /** True when a GSI result title matched down to a lot/house number rather than a town/city centroid. */
        fun hasLotLevelMatch(title: String): Boolean = LOT_LEVEL_TITLE.containsMatchIn(title)

        /**
         * Builds progressively simpler Japanese address queries for GSI lookup.
         * Keeps the raw cleaned address first so exact lot/house-number matches win when available.
         */
        fun buildQueryCandidates(raw: String): List<String> {
            val cleaned = raw.trim().removePrefix("日本、").replace(LEADING_POSTAL_CODE, "").trim()
            if (cleaned.isEmpty()) return emptyList()

            val result = LinkedHashSet<String>()
            result.add(cleaned)

            val withoutBuilding = cleaned.replace(TRAILING_AFTER_NUMBER, "").trim()
            if (withoutBuilding.isNotEmpty()) result.add(withoutBuilding)

            val base = if (withoutBuilding.isNotEmpty()) withoutBuilding else cleaned
            if ("京都市" in base) {
                val withoutStreet = base.replace(KYOTO_STREET, "$1").trim()
                if (withoutStreet.isNotEmpty()) result.add(withoutStreet)
            }

            val withoutBranch = (result.last()).replace(TRAILING_BRANCH_NUMBER, "").trim()
            if (withoutBranch.isNotEmpty()) result.add(withoutBranch)

            return result.toList()
        }
    }
}

@Serializable
private data class GsiFeature(
    val geometry: GsiGeometry? = null,
    val properties: GsiProperties? = null,
)

@Serializable
private data class GsiGeometry(
    val coordinates: List<Double> = emptyList(),
)

@Serializable
private data class GsiProperties(
    val title: String? = null,
)
