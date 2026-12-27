package dev.marulabs.noodlemap.geocode

import com.sun.net.httpserver.HttpServer
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.captureServerLogs
import dev.marulabs.noodlemap.errors.ErrorBody
import dev.marulabs.noodlemap.errors.ErrorType
import dev.marulabs.noodlemap.generated.models.GeocodeCandidate
import dev.marulabs.noodlemap.generated.models.GeocodeResponse
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import io.kotest.matchers.shouldBe
import io.kotest.matchers.string.shouldContain
import io.kotest.matchers.string.shouldNotContain
import io.ktor.client.request.get
import io.ktor.http.HttpStatusCode
import java.net.InetSocketAddress
import java.net.URLDecoder
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.junit.jupiter.api.Test

class GeocodeApiTest {

    private class FakeGsi(private val handler: (query: String) -> Pair<Int, String>) : AutoCloseable {
        val queries = mutableListOf<String>()
        private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/address-search/AddressSearch") { ex ->
                val rawQuery = ex.requestURI.rawQuery.orEmpty()
                val q = rawQuery.split('&').firstOrNull { it.startsWith("q=") }
                    ?.substringAfter("q=")
                    ?.let { URLDecoder.decode(it, Charsets.UTF_8) }
                    .orEmpty()
                queries += q
                val (status, body) = handler(q)
                val bytes = body.encodeToByteArray()
                ex.sendResponseHeaders(status, bytes.size.toLong())
                ex.responseBody.use { it.write(bytes) }
            }
            start()
        }
        val url = "http://127.0.0.1:${server.address.port}"
        override fun close() = server.stop(0)
    }

    @Test
    fun `guests get 401 and non-admins get 403`() = testApp { t ->
        val path = "/api/v1/auth/geocode?q=%E6%9D%B1%E4%BA%AC%E9%83%BD"
        client.get(path).status shouldBe HttpStatusCode.Unauthorized
        client.get(path) { session(t.userToken()) }.status shouldBe HttpStatusCode.Forbidden
    }

    @Test
    fun `blank query returns empty candidates without calling GSI`() = FakeGsi { 500 to "" }.use { gsi ->
        testApp(geocodeBaseUrl = gsi.url) { t ->
            val admin = t.adminToken()
            for (q in listOf("%20", "%20%EF%BB%BF%E3%80%80")) {
                val res = client.get("/api/v1/auth/geocode?q=$q") { session(admin) }
                res.status shouldBe HttpStatusCode.OK
                res.body<GeocodeResponse>().candidates shouldBe emptyList()
            }
            gsi.queries shouldBe emptyList()
        }
    }

    @Test
    fun `overlong query returns 400 without calling GSI`() = FakeGsi { 500 to "" }.use { gsi ->
        testApp(geocodeBaseUrl = gsi.url) { t ->
            val res = client.get("/api/v1/auth/geocode?q=${"a".repeat(301)}") { session(t.adminToken()) }
            res.status shouldBe HttpStatusCode.BadRequest
            res.body<ErrorBody>().type shouldBe ErrorType.INVALID_REQUEST
            gsi.queries shouldBe emptyList()
        }
    }

    @Test
    fun `maps GeoJSON lng lat order to lat lng and filters invalid entries`() = FakeGsi {
        200 to """
        [
          {"geometry":{"coordinates":[139.767125,35.681236],"type":"Point"},"type":"Feature","properties":{"title":"東京都千代田区丸の内一丁目"}},
          {"geometry":{"coordinates":[200.0,35.0],"type":"Point"},"type":"Feature","properties":{"title":"範囲外"}},
          {"geometry":{"coordinates":[139.7,35.6],"type":"Point"},"type":"Feature","properties":{"title":""}},
          {"geometry":{"coordinates":[139.7],"type":"Point"},"type":"Feature","properties":{"title":"座標不足"}}
        ]
        """
    }.use { gsi ->
        testApp(geocodeBaseUrl = gsi.url) { t ->
            val res = client.get("/api/v1/auth/geocode?q=%E6%9D%B1%E4%BA%AC%E9%83%BD%E5%8D%83%E4%BB%A3%E7%94%B0%E5%8C%BA%E4%B8%B8%E3%81%AE%E5%86%851") {
                session(t.adminToken())
            }
            res.status shouldBe HttpStatusCode.OK
            res.body<GeocodeResponse>().candidates shouldBe listOf(
                GeocodeCandidate(title = "東京都千代田区丸の内一丁目", lat = 35.681236, lng = 139.767125),
            )
            gsi.queries shouldBe listOf("東京都千代田区丸の内1")
        }
    }

    @Test
    fun `a blank address cannot displace a readable geocode candidate`() = FakeGsi {
        200 to """
        [
          {"geometry":{"coordinates":[139.7,35.6]},"properties":{"title":" \ufeff　"}},
          {"geometry":{"coordinates":[139.8,35.7]},"properties":{"title":"\ufeff 東京 駅　"}}
        ]
        """
    }.use { gsi ->
        testApp(geocodeBaseUrl = gsi.url) { t ->
            val res = client.get("/api/v1/auth/geocode?q=%EF%BB%BFtokyo%20") { session(t.adminToken()) }
            res.status shouldBe HttpStatusCode.OK
            res.body<GeocodeResponse>().candidates shouldBe listOf(GeocodeCandidate(title = "東京 駅", lat = 35.7, lng = 139.8))
            gsi.queries shouldBe listOf("tokyo")
        }
    }

    @Test
    fun `falls back to stripped building and Kyoto street name when raw query misses`() = FakeGsi { q ->
        if (q == "京都府京都市下京区泉正寺町463") {
            200 to """[{"geometry":{"coordinates":[135.7621,35.0012],"type":"Point"},"type":"Feature","properties":{"title":"京都府京都市下京区泉正寺町463番地"}}]"""
        } else {
            200 to "[]"
        }
    }.use { gsi ->
        testApp(geocodeBaseUrl = gsi.url) { t ->
            val encoded = java.net.URLEncoder.encode("京都府京都市下京区高辻通堺町西入泉正寺町463 1F", Charsets.UTF_8)
            val res = client.get("/api/v1/auth/geocode?q=$encoded") { session(t.adminToken()) }

            res.status shouldBe HttpStatusCode.OK
            res.body<GeocodeResponse>().candidates shouldBe listOf(
                GeocodeCandidate(title = "京都府京都市下京区泉正寺町463番地", lat = 35.0012, lng = 135.7621),
            )
            gsi.queries shouldBe listOf(
                "京都府京都市下京区高辻通堺町西入泉正寺町463 1F",
                "京都府京都市下京区高辻通堺町西入泉正寺町463",
                "京都府京都市下京区泉正寺町463",
            )
        }
    }

    @Test
    fun `keeps trying fallback queries when initial GSI result is only town or prefecture level`() = FakeGsi { q ->
        when (q) {
            "東京都新宿区新宿3-1-1 テストビル" ->
                200 to """[{"geometry":{"coordinates":[139.69,35.69],"type":"Point"},"type":"Feature","properties":{"title":"東京都新宿区新宿三丁目"}}]"""
            "東京都新宿区新宿3-1-1" ->
                200 to """[{"geometry":{"coordinates":[139.705,35.691],"type":"Point"},"type":"Feature","properties":{"title":"東京都新宿区新宿三丁目1番1号"}}]"""
            else -> 200 to "[]"
        }
    }.use { gsi ->
        testApp(geocodeBaseUrl = gsi.url) { t ->
            val encoded = java.net.URLEncoder.encode("東京都新宿区新宿3-1-1 テストビル", Charsets.UTF_8)
            val res = client.get("/api/v1/auth/geocode?q=$encoded") { session(t.adminToken()) }

            res.status shouldBe HttpStatusCode.OK
            res.body<GeocodeResponse>().candidates shouldBe listOf(
                GeocodeCandidate(title = "東京都新宿区新宿三丁目1番1号", lat = 35.691, lng = 139.705),
            )
            gsi.queries shouldBe listOf(
                "東京都新宿区新宿3-1-1 テストビル",
                "東京都新宿区新宿3-1-1",
            )
        }
    }

    @Test
    fun `GSI errors and invalid JSON become 502 geocode_failed`() {
        for ((status, body) in listOf(
            500 to "err", 503 to "busy", 200 to "not json", 206 to "[]",
            200 to "[]".padEnd(1024 * 1024 + 1),
        )) {
            FakeGsi { status to body }.use { gsi ->
                testApp(geocodeBaseUrl = gsi.url) { t ->
                    val res = client.get("/api/v1/auth/geocode?q=%E6%9D%B1%E4%BA%AC") { session(t.adminToken()) }
                    res.status shouldBe HttpStatusCode.BadGateway
                    res.body<ErrorBody>() shouldBe ErrorBody(ErrorType.GEOCODE_FAILED, "geocode request failed")
                }
            }
        }
    }

    @Test
    fun `GSI error pages and decoder errors never put address data in logs`() {
        val logs = captureServerLogs(GeocodeHandler::class.java) {
            for (status in listOf(200, 503)) {
                FakeGsi { status to "private-address" }.use { gsi ->
                    testApp(geocodeBaseUrl = gsi.url) { t ->
                        val response = client.get("/api/v1/auth/geocode?q=test") { session(t.adminToken()) }
                        response.status shouldBe HttpStatusCode.BadGateway
                    }
                }
            }
        }
        logs shouldContain "domain error"
        logs shouldNotContain "private-address"
    }

    @Test
    fun `unreachable GSI becomes 502 geocode_failed`() = testApp { t ->
        val res = client.get("/api/v1/auth/geocode?q=%E6%9D%B1%E4%BA%AC") { session(t.adminToken()) }
        res.status shouldBe HttpStatusCode.BadGateway
        res.body<ErrorBody>().type shouldBe ErrorType.GEOCODE_FAILED
    }

    @Test
    fun `buildQueryCandidates and hasLotLevelMatch match the shared fixture`() {
        val stream = checkNotNull(javaClass.getResourceAsStream("/geocode-query-cases.json"))
        val fixture = Json.decodeFromString<SharedGeocodeFixture>(stream.bufferedReader(Charsets.UTF_8).readText())
        for (case in fixture.queryCandidates) {
            GeocodeHandler.buildQueryCandidates(case.input) shouldBe case.expected
        }
        for (case in fixture.lotLevelTitles) {
            GeocodeHandler.hasLotLevelMatch(case.title) shouldBe case.expected
        }
    }

    @Serializable
    private data class SharedGeocodeFixture(
        val queryCandidates: List<QueryCase>,
        val lotLevelTitles: List<LotLevelCase>,
    )

    @Serializable
    private data class QueryCase(val input: String, val expected: List<String>)

    @Serializable
    private data class LotLevelCase(val title: String, val expected: Boolean)
}
