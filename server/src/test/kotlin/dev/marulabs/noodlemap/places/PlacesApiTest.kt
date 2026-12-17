package dev.marulabs.noodlemap.places

import com.sun.net.httpserver.HttpServer
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.errors.ErrorBody
import dev.marulabs.noodlemap.errors.ErrorType
import dev.marulabs.noodlemap.generated.models.PlaceDetails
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
    private val detailsPath = "/api/v1/auth/google-places/details?placeId=ChIJ_abc-1&sessionToken=tok-1"

    @Test
    fun `guests get 401 and non-admins get 403`() = testApp(placesApiKey = "key") { t ->
        for (path in listOf(autocompletePath, detailsPath)) {
            client.get(path).status shouldBe HttpStatusCode.Unauthorized
            client.get(path) { session(t.userToken()) }.status shouldBe HttpStatusCode.Forbidden
        }
    }

    @Test
    fun `missing api key returns 503 google_places_not_configured`() = testApp { t ->
        val admin = t.adminToken()
        for (path in listOf(autocompletePath, detailsPath)) {
            val res = client.get(path) { session(admin) }
            res.status shouldBe HttpStatusCode.ServiceUnavailable
            res.body<ErrorBody>().type shouldBe ErrorType.GOOGLE_PLACES_NOT_CONFIGURED
        }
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
            val res = client.get("/api/v1/auth/google-places/autocomplete?q=%20&sessionToken=tok") { session(t.adminToken()) }

            res.body<PlaceSuggestionsResponse>().suggestions shouldBe emptyList()
            google.requests shouldBe emptyList()
        }
    }

    @Test
    fun `details maps the place and normalizes the address`() = FakeGoogle(
        200,
        """
        {"id":"ChIJ_abc-1","displayName":{"text":"ラーメン太郎","languageCode":"ja"},
         "formattedAddress":"日本、〒160-0022 東京都新宿区新宿３丁目１−１",
         "location":{"latitude":35.69,"longitude":139.70},"businessStatus":"CLOSED_PERMANENTLY"}
        """,
    ).use { google ->
        testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
            val res = client.get(detailsPath) { session(t.adminToken()) }

            res.status shouldBe HttpStatusCode.OK
            res.body<PlaceDetails>() shouldBe PlaceDetails(
                placeId = "ChIJ_abc-1", name = "ラーメン太郎",
                address = "東京都新宿区新宿3-1-1", lat = 35.69, lng = 139.70, closed = true,
            )
            val req = google.requests.single()
            req.method shouldBe "GET"
            req.uri shouldBe "/v1/places/ChIJ_abc-1?sessionToken=tok-1&languageCode=ja&regionCode=JP"
            req.headers["x-goog-fieldmask"] shouldBe "id,displayName,formattedAddress,location,businessStatus"
        }
    }

    @Test
    fun `Google errors and unusable responses become 502 google_places_failed`() {
        val keyInvalid = """{"error":{"code":400,"status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}"""
        for ((status, body) in listOf(
            403 to """{"error":{"status":"PERMISSION_DENIED"}}""", 400 to keyInvalid, 200 to "not json", 200 to "{}",
        )) {
            FakeGoogle(status, body).use { google ->
                testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
                    val res = client.get(detailsPath) { session(t.adminToken()) }

                    res.status shouldBe HttpStatusCode.BadGateway
                    res.body<ErrorBody>() shouldBe ErrorBody(ErrorType.GOOGLE_PLACES_FAILED, "google places request failed")
                }
            }
        }
    }

    @Test
    fun `Google rejecting the input becomes 400 invalid_request`() {
        for ((status, body) in listOf(
            400 to """{"error":{"code":400,"status":"INVALID_ARGUMENT","message":"Not a valid Place ID."}}""",
            404 to """{"error":{"code":404,"status":"NOT_FOUND"}}""",
        )) {
            FakeGoogle(status, body).use { google ->
                testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
                    val res = client.get(detailsPath) { session(t.adminToken()) }

                    res.status shouldBe HttpStatusCode.BadRequest
                    res.body<ErrorBody>().type shouldBe ErrorType.INVALID_REQUEST
                }
            }
        }
    }

    @Test
    fun `session tokens that are not short URL-safe strings are rejected before calling Google`() = FakeGoogle(200, "{}").use { google ->
        testApp(placesApiKey = "secret", placesBaseUrl = google.url) { t ->
            val admin = t.adminToken()
            for (token in listOf("a%26b", "x".repeat(37), "")) {
                for (path in listOf("autocomplete?q=a", "details?placeId=ChIJ_abc-1")) {
                    val res = client.get("/api/v1/auth/google-places/$path&sessionToken=$token") { session(admin) }
                    res.status shouldBe HttpStatusCode.BadRequest
                }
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
    fun `place ids that are not path-safe are rejected before calling Google`() = testApp(placesApiKey = "secret") { t ->
        val res = client.get("/api/v1/auth/google-places/details?placeId=..%2Fother&sessionToken=tok") { session(t.adminToken()) }

        res.status shouldBe HttpStatusCode.BadRequest
        res.body<ErrorBody>().type shouldBe ErrorType.INVALID_REQUEST
    }

    @Test
    fun `address normalization keeps addresses without a country or postal prefix`() {
        PlacesHandler.normalizeAddress("〒100-0005 東京都千代田区丸の内１丁目") shouldBe "東京都千代田区丸の内1丁目"
        PlacesHandler.normalizeAddress("日本、東京都千代田区") shouldBe "東京都千代田区"
        PlacesHandler.normalizeAddress("東京都千代田区") shouldBe "東京都千代田区"
        PlacesHandler.normalizeAddress("〒160-0022\u3000ABC\u3000DEF") shouldBe "ABC DEF"
    }

    @Test
    fun `addresses are written half-width with hyphenated block numbers and spaced floors`() {
        mapOf(
            "東京都墨田区向島２丁目１０−２" to "東京都墨田区向島2-10-2",
            "東京都新宿区早稲田町7番地1 コーポプレジデント 101号室" to "東京都新宿区早稲田町7-1 コーポプレジデント 101号室",
            "群馬県高崎市中泉町142番地1" to "群馬県高崎市中泉町142-1",
            "大阪府堺市北区中百舌鳥町２丁３００" to "大阪府堺市北区中百舌鳥町2-300",
            "北海道札幌市中央区南８条西１３丁目３−３５ ビブレ南８条" to "北海道札幌市中央区南8条西13-3-35 ビブレ南8条",
            "東京都千代田区神田神保町１丁目 5 M2 神保町 1F" to "東京都千代田区神田神保町1-5 M2 神保町 1F",
            "埼玉県久喜市樋ノ口584ｰ4" to "埼玉県久喜市樋ノ口584-4",
            "東京都福生市志茂143- 7" to "東京都福生市志茂143-7",
            "京都府京都市中京区三本木町 ４６２−５ １Ｆ" to "京都府京都市中京区三本木町462-5 1F",
            "神奈川県川崎市中原区小杉町１丁目５２０番地６ カサ·コルデロ" to "神奈川県川崎市中原区小杉町1-520-6 カサ･コルデロ",
            "埼玉県朝霞市仲町1丁目10-1キャラット内田店舗D" to "埼玉県朝霞市仲町1-10-1 キャラット内田店舗D",
            "東京都多摩市落合１丁目41−１, マグレブWEST2" to "東京都多摩市落合1-41-1 マグレブWEST2",
            "東京都新宿区新宿１丁目１７−１ LAND・DEN1F" to "東京都新宿区新宿1-17-1 LAND･DEN 1F",
            "神奈川県海老名市中央2-5-41 サティ立体駐車場　1F" to "神奈川県海老名市中央2-5-41 サティ立体駐車場 1F",
        ).forEach { (raw, stored) -> PlacesHandler.normalizeAddress(raw) shouldBe stored }
    }

    @Test
    fun `numbers that belong to a town or building name are kept`() {
        mapOf(
            "新潟県新潟市中央区西堀通８番町１５７６−１３" to "新潟県新潟市中央区西堀通8番町1576-13",
            "香川県高松市番町５丁目２−２３" to "香川県高松市番町5-2-23",
            "大阪府大阪市中央区道頓堀1丁目東6-18 エクセルビル" to "大阪府大阪市中央区道頓堀1丁目東6-18 エクセルビル",
            "東京都新宿区新宿３丁目４−８ 京王フレンテ新宿3丁目" to "東京都新宿区新宿3-4-8 京王フレンテ新宿3丁目",
            "東京都世田谷区玉川３丁目１５−１２ 玉川三丁目マンション 102号" to "東京都世田谷区玉川3-15-12 玉川三丁目マンション 102号",
            "北海道札幌市中央区南６条西４丁目 プラザ6.4ビル 2F" to "北海道札幌市中央区南6条西4丁目 プラザ6.4ビル 2F",
            "東京都千代田区神田佐久間町２丁目 梅屋ビル" to "東京都千代田区神田佐久間町2丁目 梅屋ビル",
            "東京都中央区銀座４丁目 2F" to "東京都中央区銀座4丁目 2F",
            "東京都港区六本木１丁目 101号室" to "東京都港区六本木1丁目 101号室",
            "福岡県福岡市博多区中洲4 銀座3丁目ビル" to "福岡県福岡市博多区中洲4 銀座3丁目ビル",
            "岩手県遠野市宮守町上鱒沢６地割２７−３" to "岩手県遠野市宮守町上鱒沢6地割27-3",
            "東京都港区新橋２丁目２０−１５ 新橋駅前ビル1号館 2F" to "東京都港区新橋2-20-15 新橋駅前ビル1号館 2F",
            "3 Luongo Square, Providence, RI 02903, United States" to "3 Luongo Square, Providence, RI 02903, United States",
        ).forEach { (raw, stored) -> PlacesHandler.normalizeAddress(raw) shouldBe stored }
    }

    @Test
    fun `floors are written as F and rooms are set apart from them`() {
        mapOf(
            "東京都渋谷区宇田川町１５−１ 渋谷PARCOB1F" to "東京都渋谷区宇田川町15-1 渋谷PARCO B1F",
            "東京都世田谷区用賀４丁目９−５ 地下 一階" to "東京都世田谷区用賀4-9-5 B1F",
            "東京都港区六本木６丁目４−１ メトロハット／ハリウッドプラザ 地下２階" to "東京都港区六本木6-4-1 メトロハット/ハリウッドプラザ B2F",
            "東京都中央区八重洲２丁目１ 地下街北 B1階 1号" to "東京都中央区八重洲2-1 地下街北 B1F 1号",
            "東京都品川区大崎２丁目１１−１１ ウィズシティテラス1階103号" to "東京都品川区大崎2-11-11 ウィズシティテラス 1F 103号",
            "茨城県筑西市二木成１０２３ 前田ビル1 階北" to "茨城県筑西市二木成1023 前田ビル 1F北",
            "東京都文京区湯島２丁目１−２ 佐藤ビル 1f" to "東京都文京区湯島2-1-2 佐藤ビル 1F",
            "東京都台東区上野７丁目１−１ 上野駅 中央改札 内 中二階" to "東京都台東区上野7-1-1 上野駅 中央改札 内 中二階",
            "東京都千代田区丸の内1-1 ビル中2階" to "東京都千代田区丸の内1-1 ビル中2階",
            "東京都品川区西五反田５丁目１−20-2F wincove" to "東京都品川区西五反田5-1-20 2F wincove",
            "東京都渋谷区宇田川町１５−１ 渋谷PARCOB1階" to "東京都渋谷区宇田川町15-1 渋谷PARCO B1F",
            "東京都新宿区新宿3-1-1 新宿ビル地下 ２階" to "東京都新宿区新宿3-1-1 新宿ビル B2F",
            "東京都千代田区富士見２丁目１０−２ 飯田橋サクラテラス 1～3F" to "東京都千代田区富士見2-10-2 飯田橋サクラテラス 1~3F",
            "東京都新宿区新宿3-1-1 ｢岩村ビル/2F｣" to "東京都新宿区新宿3-1-1 ｢岩村ビル/2F｣",
            "東京都三鷹市下連雀３丁目２８−２１ 公団三鷹駅前第2アパートB1" to "東京都三鷹市下連雀3-28-21 公団三鷹駅前第2アパート B1",
            "東京都文京区本郷３丁目３０−７ 熊野ビル B101" to "東京都文京区本郷3-30-7 熊野ビル B101",
            "東京都豊島区南池袋3-18-35 橋本荘101" to "東京都豊島区南池袋3-18-35 橋本荘 101",
            "三重県松阪市中道町５３０−４ フードパークこむぎむら1号地" to "三重県松阪市中道町530-4 フードパークこむぎむら 1号地",
        ).forEach { (raw, stored) -> PlacesHandler.normalizeAddress(raw) shouldBe stored }
    }
}
