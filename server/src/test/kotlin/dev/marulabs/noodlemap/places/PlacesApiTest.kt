package dev.marulabs.noodlemap.places

import com.sun.net.httpserver.HttpServer
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.captureServerLogs
import dev.marulabs.noodlemap.errors.ErrorBody
import dev.marulabs.noodlemap.errors.ErrorType
import dev.marulabs.noodlemap.generated.models.PlaceSuggestion
import dev.marulabs.noodlemap.generated.models.PlaceSuggestionsResponse
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import io.kotest.matchers.shouldBe
import io.kotest.matchers.string.shouldContain
import io.kotest.matchers.string.shouldNotContain
import io.ktor.client.request.get
import io.ktor.http.HttpStatusCode
import java.net.InetSocketAddress
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Test

class PlacesApiTest {

    private data class Recorded(val method: String, val uri: String, val headers: Map<String, String?>, val body: String)

    /** A local stand-in for places.googleapis.com that answers every request with [status]/[body]. */
    private class FakeGoogle(status: Int, body: String) : AutoCloseable {
        val requests = mutableListOf<Recorded>()
        private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/") { ex ->
                requests += Recorded(
                    ex.requestMethod,
                    ex.requestURI.toString(),
                    ex.requestHeaders.mapValues { it.value.firstOrNull() }.mapKeys { it.key.lowercase() },
                    ex.requestBody.readBytes().decodeToString(),
                )
                val bytes = body.encodeToByteArray()
                ex.sendResponseHeaders(status, bytes.size.toLong())
                ex.responseBody.use { it.write(bytes) }
            }
            start()
        }
        val url = "http://127.0.0.1:${server.address.port}"
        override fun close() = server.stop(0)
    }

    private val autocompletePath = "/api/v1/auth/google-places/autocomplete?q=%E3%83%A9%E3%83%BC%E3%83%A1%E3%83%B3&sessionToken=tok-1"

    @Test
    fun `guests get 401 and non-admins get 403`() = testApp(placesApiKey = "key") { t ->
        client.get(autocompletePath).status shouldBe HttpStatusCode.Unauthorized
        client.get(autocompletePath) { session(t.userToken()) }.status shouldBe HttpStatusCode.Forbidden
    }

    @Test
    fun `missing api key returns 503 google_places_not_configured`() = testApp { t ->
        val res = client.get(autocompletePath) { session(t.adminToken()) }
        res.status shouldBe HttpStatusCode.ServiceUnavailable
        res.body<ErrorBody>().type shouldBe ErrorType.GOOGLE_PLACES_NOT_CONFIGURED
    }

    @Test
    fun `autocomplete proxies to Places API (New) and maps suggestions`() = FakeGoogle(
        200,
        """
        {"suggestions":[
          {"placePrediction":{"placeId":"p1","text":{"text":"ラーメン太郎 新宿"},
            "structuredFormat":{"mainText":{"text":"ラーメン太郎"},"secondaryText":{"text":"東京都新宿区"}}}},
          {"queryPrediction":{"text":{"text":"ラーメン 近く"}}},
          {"placePrediction":{"placeId":"p2","text":{"text":"麺屋"}}},
          {"placePrediction":{"placeId":"p3","text":{}}},
          {"placePrediction":{"placeId":"p4","text":{"text":"麺処"},"structuredFormat":{"mainText":{}}}}
        ]}
        """,
    ).use { google ->
        testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
            val res = client.get(autocompletePath) { session(t.adminToken()) }

            res.status shouldBe HttpStatusCode.OK
            res.body<PlaceSuggestionsResponse>().suggestions shouldBe listOf(
                PlaceSuggestion("p1", "ラーメン太郎", "東京都新宿区"),
                PlaceSuggestion("p2", "麺屋", null),
                PlaceSuggestion("p4", "麺処", null),
            )
            val req = google.requests.single()
            req.method shouldBe "POST"
            req.uri shouldBe "/v1/places:autocomplete"
            req.headers["x-goog-api-key"] shouldBe "secret"
            req.headers["x-goog-fieldmask"]!! shouldContain "suggestions.placePrediction.placeId"
            req.body shouldContain "\"input\":\"ラーメン\""
            req.body shouldContain "\"sessionToken\":\"tok-1\""
            req.body shouldContain "\"includedRegionCodes\":[\"jp\"]"
            req.body shouldNotContain "locationBias"
        }
    }

    @Test
    fun `autocomplete skips blank labels without hiding usable suggestions`() = FakeGoogle(
        200,
        """
        {"suggestions":[
          {"placePrediction":{"placeId":"p1","text":{"text":"麺屋"}}},
          {"placePrediction":{"placeId":" p2　","text":{"text":"　麺 𠮷野　"},
            "structuredFormat":{"mainText":{"text":"　\ufeff "},"secondaryText":{"text":" \t "}}}},
          {"placePrediction":{"placeId":"p3","text":{"text":"　\t"},"structuredFormat":{"mainText":{"text":" "}}}},
          {"placePrediction":{"placeId":"p4","text":{"text":"\ufeff"}}},
          {"placePrediction":{"placeId":"p5","text":{"text":"別の表記"},
            "structuredFormat":{"mainText":{"text":"\ufeff 味噌 "},"secondaryText":{"text":" 新宿 区　"}}}}
        ]}
        """,
    ).use { google ->
        testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
            val res = client.get(autocompletePath) { session(t.adminToken()) }
            res.status shouldBe HttpStatusCode.OK
            res.body<PlaceSuggestionsResponse>().suggestions shouldBe listOf(
                PlaceSuggestion("p1", "麺屋", null),
                PlaceSuggestion("p2", "麺 𠮷野", null),
                PlaceSuggestion("p5", "味噌", "新宿 区"),
            )
        }
    }

    @Test
    fun `an empty response object is a valid field-masked result`() = FakeGoogle(200, "{}").use { google ->
        testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
            val res = client.get(autocompletePath) { session(t.adminToken()) }
            res.status shouldBe HttpStatusCode.OK
            res.body<PlaceSuggestionsResponse>().suggestions shouldBe emptyList()
        }
    }

    @Test
    fun `autocomplete works without sessionToken`() = FakeGoogle(200, """{"suggestions":[]}""").use { google ->
        testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
            val res = client.get("/api/v1/auth/google-places/autocomplete?q=%E3%83%A9%E3%83%BC%E3%83%A1%E3%83%B3") {
                session(t.adminToken())
            }

            res.status shouldBe HttpStatusCode.OK
            val req = google.requests.single()
            req.body shouldNotContain "sessionToken"
        }
    }

    @Test
    fun `autocomplete biases toward a given point, and only when both coordinates are given`() =
        FakeGoogle(200, """{"suggestions":[]}""").use { google ->
            testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
                val admin = t.adminToken()

                client.get("$autocompletePath&lat=35.6812&lng=139.7671") { session(admin) }.status shouldBe HttpStatusCode.OK
                client.get("$autocompletePath&lat=35.6812") { session(admin) }.status shouldBe HttpStatusCode.OK

                val (biased, alone) = google.requests.map { Json.parseToJsonElement(it.body).jsonObject }
                biased["locationBias"] shouldBe Json.parseToJsonElement(
                    """{"circle":{"center":{"latitude":35.6812,"longitude":139.7671},"radius":300.0}}""",
                )
                alone["locationBias"] shouldBe null
            }
        }

    @Test
    fun `an out-of-range point is rejected without calling Google`() = FakeGoogle(500, "").use { google ->
        testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
            val res = client.get("$autocompletePath&lat=91&lng=139.7") { session(t.adminToken()) }

            res.status shouldBe HttpStatusCode.BadRequest
            res.body<ErrorBody>().type shouldBe ErrorType.INVALID_REQUEST
            google.requests shouldBe emptyList()
        }
    }

    @Test
    fun `blank query returns no suggestions without calling Google`() = FakeGoogle(500, "").use { google ->
        testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
            val admin = t.adminToken()
            for (q in listOf("%20", "%20%EF%BB%BF%E3%80%80")) {
                val res = client.get("/api/v1/auth/google-places/autocomplete?q=$q&sessionToken=tok") { session(admin) }
                res.status shouldBe HttpStatusCode.OK
                res.body<PlaceSuggestionsResponse>().suggestions shouldBe emptyList()
            }
            google.requests shouldBe emptyList()
        }
    }

    @Test
    fun `Google errors and unusable responses become 502 google_places_failed`() {
        val keyInvalid = """{"error":{"code":400,"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}"""
        for ((status, body) in listOf(
            403 to """{"error":{"status":"PERMISSION_DENIED"}}""",
            400 to keyInvalid,
            200 to "not json",
            200 to """{"error":{"status":"UNAVAILABLE"}}""",
            200 to """{"unrelated":true}""",
            200 to """{"suggestions":[{"placePrediction":{"placeId":" ","text":{"text":"麺"}}}]}""",
            200 to """{"suggestions":[{"placePrediction":{"placeId":"\ufeff　","text":{"text":"麺"}}}]}""",
            206 to """{"suggestions":[]}""",
            200 to "{}".padEnd(1024 * 1024 + 1),
            400 to """{"error":{"status":"FAILED_PRECONDITION","message":"INVALID_ARGUMENT"}}""",
            400 to "INVALID_ARGUMENT",
        )) {
            FakeGoogle(status, body).use { google ->
                testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
                    val res = client.get(autocompletePath) { session(t.adminToken()) }

                    res.status shouldBe HttpStatusCode.BadGateway
                    res.body<ErrorBody>() shouldBe ErrorBody(ErrorType.GOOGLE_PLACES_FAILED, "google places request failed")
                }
            }
        }
    }

    @Test
    fun `Google errors never copy the response into logs or exception chains`() {
        val logs = captureServerLogs(PlacesHandler::class.java) {
            for ((status, body) in listOf(
                403 to """{"error":{"message":"private-input"}}""",
                200 to """{"suggestions":"private-input"}""",
            )) {
                FakeGoogle(status, body).use { google ->
                    testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
                        client.get(autocompletePath) { session(t.adminToken()) }.status shouldBe HttpStatusCode.BadGateway
                    }
                }
            }
        }
        logs shouldContain "domain error"
        logs shouldNotContain "private-input"
    }

    @Test
    fun `Google rejecting the input becomes 400 invalid_request`() {
        FakeGoogle(400, """{"error":{"code":400,"status":"INVALID_ARGUMENT","message":"Invalid input."}}""").use { google ->
            testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
                val res = client.get(autocompletePath) { session(t.adminToken()) }

                res.status shouldBe HttpStatusCode.BadRequest
                res.body<ErrorBody>().type shouldBe ErrorType.INVALID_REQUEST
            }
        }
    }

    @Test
    fun `session tokens that are not short URL-safe strings are rejected before calling Google`() = FakeGoogle(200, "{}").use { google ->
        testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
            val admin = t.adminToken()
            for (token in listOf("a%26b", "x".repeat(37), "")) {
                val res = client.get("/api/v1/auth/google-places/autocomplete?q=a&sessionToken=$token") { session(admin) }
                res.status shouldBe HttpStatusCode.BadRequest
            }
            google.requests shouldBe emptyList()
        }
    }

    @Test
    fun `unreachable Google becomes 502`() = testApp(placesApiKey = "secret") { t ->
        val res = client.get(autocompletePath) { session(t.adminToken()) }

        res.status shouldBe HttpStatusCode.BadGateway
        res.body<ErrorBody>().type shouldBe ErrorType.GOOGLE_PLACES_FAILED
    }

    @Test
    fun `place details endpoint is removed`() = testApp(placesApiKey = "secret") { t ->
        val res = client.get("/api/v1/auth/google-places/details?placeId=ChIJ_abc-1&sessionToken=tok-1") {
            session(t.adminToken())
        }
        res.status shouldBe HttpStatusCode.NotFound
    }
}
