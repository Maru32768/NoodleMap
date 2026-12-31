package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.TestDb
import dev.marulabs.noodlemap.addShopRequest
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.deleteWithSession
import dev.marulabs.noodlemap.encode
import dev.marulabs.noodlemap.errors.ErrorBody
import dev.marulabs.noodlemap.errors.ErrorType
import dev.marulabs.noodlemap.errors.FieldError
import dev.marulabs.noodlemap.errors.FieldErrorType
import dev.marulabs.noodlemap.generated.models.BusinessDay
import dev.marulabs.noodlemap.generated.models.BusinessDayHours
import dev.marulabs.noodlemap.generated.models.BusinessHours
import dev.marulabs.noodlemap.generated.models.BusinessHoursInput
import dev.marulabs.noodlemap.generated.models.BusinessHoursKind
import dev.marulabs.noodlemap.generated.models.BusinessPeriod
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.generated.models.ShopLink
import dev.marulabs.noodlemap.generated.models.ShopLinkInput
import dev.marulabs.noodlemap.generated.models.ShopLinkType
import dev.marulabs.noodlemap.generated.models.ShopsResponse
import dev.marulabs.noodlemap.generated.models.TemporaryClosure
import dev.marulabs.noodlemap.generated.models.TemporaryClosureInput
import dev.marulabs.noodlemap.generated.models.MealRecord
import dev.marulabs.noodlemap.postJson
import dev.marulabs.noodlemap.putJson
import dev.marulabs.noodlemap.testApp
import dev.marulabs.noodlemap.testJson
import dev.marulabs.noodlemap.toUpdate
import io.kotest.matchers.collections.shouldBeEmpty
import io.kotest.matchers.collections.shouldContainExactly
import io.kotest.matchers.shouldBe
import io.kotest.matchers.shouldNotBe
import io.kotest.matchers.string.shouldNotContainIgnoringCase
import io.kotest.matchers.string.shouldStartWith
import io.ktor.client.HttpClient
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import java.util.UUID
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Test

const val SHOYU = "018ff6e8-5291-7a01-9ab8-000000000001"
const val SHIO = "018ff6e8-5291-7a01-9ab8-000000000002"
const val MISO = "018ff6e8-5291-7a01-9ab8-000000000003"

suspend fun HttpClient.shops(): List<Shop> = get("/api/v1/shops").body<ShopsResponse>().shops

private fun TestDb.countRows(table: String, shopId: String): Long = dataSource.connection.use { c ->
    c.prepareStatement("SELECT count(*) FROM $table WHERE shop_id = ?").use {
        it.setString(1, shopId)
        it.executeQuery().use { rs -> rs.getLong(1) }
    }
}

class ShopApiTest {

    private val invalidTagIds = ErrorBody(ErrorType.INVALID_REQUEST, "invalid tag ids", listOf(FieldError("tagIds", FieldErrorType.UNKNOWN)))
    private val duplicatePlaceId =
        ErrorBody(ErrorType.INVALID_REQUEST, "duplicate google place id", listOf(FieldError("googlePlaceId", FieldErrorType.DUPLICATE)))
    private val tooClose = ErrorBody(
        ErrorType.INVALID_REQUEST,
        "another shop is within 5 meters",
        listOf(FieldError("lat", FieldErrorType.DUPLICATE), FieldError("lng", FieldErrorType.DUPLICATE)),
    )

    @Test
    fun `admin adds a shop and it is listed with its tags`() = testApp { t ->
        val res = client.postJson("/api/v1/auth/shops", encode(addShopRequest(tagIds = listOf(MISO, SHOYU))), t.adminToken())

        res.status shouldBe HttpStatusCode.OK
        val added = res.body<Shop>()
        added.name shouldBe "Ramen Taro"
        added.eaten shouldBe false
        added.rate shouldBe null
        added.favorite shouldBe false
        added.tags.map { it.slug } shouldContainExactly listOf("shoyu-ramen", "miso-ramen")
        client.shops() shouldContainExactly listOf(added)
    }

    @Test
    fun `the shop list answers 304 to its ETag until a shop changes`() = testApp { t ->
        val first = client.get("/api/v1/shops")
        first.headers[HttpHeaders.CacheControl] shouldBe "no-cache"
        val etag = checkNotNull(first.headers[HttpHeaders.ETag])
        etag shouldStartWith "W/\""

        for (sent in listOf(etag, etag.removePrefix("W/"), "\"other\", $etag", "*")) {
            client.get("/api/v1/shops") { header(HttpHeaders.IfNoneMatch, sent) }.let {
                it.status shouldBe HttpStatusCode.NotModified
                it.bodyAsText() shouldBe ""
                it.headers[HttpHeaders.ETag] shouldBe etag
            }
        }
        client.get("/api/v1/shops") { header(HttpHeaders.IfNoneMatch, "W/\"other\"") }.status shouldBe HttpStatusCode.OK
        client.get("/api/v1/shops") { header(HttpHeaders.IfMatch, etag) }.status shouldBe HttpStatusCode.PreconditionFailed

        client.postJson("/api/v1/auth/shops", encode(addShopRequest()), t.adminToken()).status shouldBe HttpStatusCode.OK
        client.get("/api/v1/shops") { header(HttpHeaders.IfNoneMatch, etag) }.let {
            it.status shouldBe HttpStatusCode.OK
            it.body<ShopsResponse>().shops.map { shop -> shop.name } shouldContainExactly listOf("Ramen Taro")
            it.headers[HttpHeaders.ETag] shouldNotBe etag
        }
    }

    @Test
    fun `shop names must contain text on both writes`() = testApp { t ->
        val admin = t.adminToken()
        val path = "/api/v1/auth/shops"
        val req = addShopRequest(placeId = null, tagIds = listOf(SHOYU)).copy(name = "  𠮷野 麺店　")
        val existing = client.postJson(path, encode(req), admin).body<Shop>()
        existing.name shouldBe req.name
        val expected = ErrorBody(ErrorType.INVALID_REQUEST, "shop name required", listOf(FieldError("name", FieldErrorType.REQUIRED)))
        for (name in listOf("", "  ", "\n\t", "　", "\u00a0", "\uFEFF", " \uFEFF　\t")) {
            val blank = req.copy(name = name, tagIds = emptyList())
            for (response in listOf(
                client.postJson(path, encode(blank), admin),
                client.putJson("$path/${existing.id}", encode(blank.toUpdate()), admin),
            )) {
                response.status shouldBe HttpStatusCode.BadRequest
                response.body<ErrorBody>() shouldBe expected
            }
            client.shops() shouldBe listOf(existing)
        }
        val valid = req.copy(name = "麺")
        client.putJson("$path/${existing.id}", encode(valid.toUpdate()), admin).body<Shop>().name shouldBe valid.name
    }

    @Test
    fun `shop coordinates must stay inside the geographic bounds on both writes`() = testApp { t ->
        val admin = t.adminToken()
        val path = "/api/v1/auth/shops"
        val req = addShopRequest(placeId = null, tagIds = listOf(SHOYU))
        val existing = client.postJson(path, encode(req), admin).body<Shop>()
        val latitude = FieldError("lat", FieldErrorType.OUT_OF_RANGE)
        val longitude = FieldError("lng", FieldErrorType.OUT_OF_RANGE)
        for ((lat, lng, errors) in listOf(
            Triple(Math.nextDown(-90.0), 0.0, listOf(latitude)),
            Triple(Math.nextUp(90.0), 0.0, listOf(latitude)),
            Triple(0.0, Math.nextDown(-180.0), listOf(longitude)),
            Triple(0.0, Math.nextUp(180.0), listOf(longitude)),
            Triple(-91.0, 181.0, listOf(latitude, longitude)),
            Triple(1e100, -1e100, listOf(latitude, longitude)),
        )) {
            val bad = req.copy(name = "ignored", lat = lat, lng = lng, tagIds = emptyList())
            for (response in listOf(
                client.postJson(path, encode(bad), admin),
                client.putJson("$path/${existing.id}", encode(bad.toUpdate()), admin),
            )) {
                response.status shouldBe HttpStatusCode.BadRequest
                response.body<ErrorBody>() shouldBe ErrorBody(ErrorType.INVALID_REQUEST, "invalid shop coordinates", errors)
            }
            client.shops() shouldBe listOf(existing)
        }

        for (lat in listOf(-90.0, 90.0)) {
            for (lng in listOf(-180.0, 180.0)) {
                val edge = req.copy(lat = lat, lng = lng)
                val added = client.postJson(path, encode(edge), admin).body<Shop>()
                added.lat shouldBe lat
                added.lng shouldBe lng
                client.deleteWithSession("$path/${added.id}", admin).status shouldBe HttpStatusCode.NoContent
                val updated = client.putJson("$path/${existing.id}", encode(edge.toUpdate()), admin).body<Shop>()
                updated.lat shouldBe lat
                updated.lng shouldBe lng
                client.putJson("$path/${existing.id}", encode(req.toUpdate()), admin).status shouldBe HttpStatusCode.OK
            }
        }
    }

    @Test
    fun `nearest station follows the shop's position and is absent far from any station`() = testApp { t ->
        val admin = t.adminToken()
        // A block west of 渋谷駅's grouped JR, Tokyu and Metro platforms.
        val req = addShopRequest().copy(lat = 35.6590, lng = 139.6990)
        val added = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>()
        added.nearestStation?.name shouldBe "渋谷"
        client.shops().single().nearestStation shouldBe added.nearestStation
        (added.nearestStation!!.distanceMeters in 100..400) shouldBe true

        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(lat = 30.0, lng = 150.0)), admin)
            .status shouldBe HttpStatusCode.OK
        client.shops().single().nearestStation shouldBe null
    }

    @Test
    fun `shop dates are normalized and invalid dates are dropped`() = testApp { t ->
        val res = client.postJson(
            "/api/v1/auth/shops",
            encode(addShopRequest(openedAt = " 2024-01-05 ", closedAt = "2024-13-40")),
            t.adminToken(),
        )

        res.body<Shop>().let {
            it.openedAt shouldBe "2024-01-05"
            it.closedAt shouldBe null
        }
        client.shops().single().let {
            it.openedAt shouldBe "2024-01-05"
            it.closedAt shouldBe null
        }
    }

    @Test
    fun `name kana is trimmed, kept when omitted, and cleared when blank`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest().copy(nameKana = " らーめんたろう ")
        val added = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>()
        added.nameKana shouldBe "らーめんたろう"
        client.shops().single().nameKana shouldBe "らーめんたろう"

        val putRes = client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(nameKana = " たろう ")), admin)
        putRes.status shouldBe HttpStatusCode.OK
        putRes.body<Shop>().nameKana shouldBe "たろう"
        client.shops().single().nameKana shouldBe "たろう"

        // Older clients don't send the field; that must keep the stored reading.
        val withoutKana = JsonObject(testJson.encodeToJsonElement(req.toUpdate()).jsonObject - "nameKana").toString()
        client.putJson("/api/v1/auth/shops/${added.id}", withoutKana, admin).status shouldBe HttpStatusCode.OK
        client.shops().single().nameKana shouldBe "たろう"

        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(nameKana = "")), admin)
            .status shouldBe HttpStatusCode.OK
        client.shops().single().nameKana shouldBe null
    }

    @Test
    fun `too long name kana is a field error and nothing is written`() = testApp { t ->
        val admin = t.adminToken()
        val tooLong = ErrorBody(ErrorType.INVALID_REQUEST, "name kana too long", listOf(FieldError("nameKana", FieldErrorType.TOO_LONG)))
        val req = addShopRequest()

        client.postJson("/api/v1/auth/shops", encode(req.copy(nameKana = "あ".repeat(101))), admin).let {
            it.status shouldBe HttpStatusCode.BadRequest
            it.body<ErrorBody>() shouldBe tooLong
        }
        client.shops().shouldBeEmpty()

        val id = client.postJson("/api/v1/auth/shops", encode(req.copy(nameKana = "あ".repeat(100))), admin).body<Shop>().id
        client.putJson("/api/v1/auth/shops/$id", encode(req.toUpdate().copy(nameKana = "い".repeat(101))), admin)
            .body<ErrorBody>() shouldBe tooLong
        client.shops().single().nameKana shouldBe "あ".repeat(100)
    }

    @Test
    fun `public note is trimmed, kept when omitted, replaced when sent and cleared when blank`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest().copy(publicNote = "\n 味噌がおすすめ\n大盛り無料 \n")
        val added = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>()
        added.publicNote shouldBe "味噌がおすすめ\n大盛り無料"
        client.shops().single().publicNote shouldBe "味噌がおすすめ\n大盛り無料"

        // Older clients don't send the field; that must keep the stored note.
        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate()), admin).status shouldBe HttpStatusCode.OK
        client.shops().single().publicNote shouldBe "味噌がおすすめ\n大盛り無料"

        val putRes = client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(publicNote = " 塩がおすすめ ")), admin)
        putRes.status shouldBe HttpStatusCode.OK
        putRes.body<Shop>().publicNote shouldBe "塩がおすすめ"
        client.shops().single().publicNote shouldBe "塩がおすすめ"

        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(publicNote = " \n ")), admin)
            .status shouldBe HttpStatusCode.OK
        client.shops().single().publicNote shouldBe null

        client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = null, lat = 35.001).copy(publicNote = " ")), admin)
            .body<Shop>().publicNote shouldBe null
        client.shops().map { it.publicNote } shouldBe listOf(null, null)
    }

    @Test
    fun `a public note over 2000 characters is a field error and nothing is written`() = testApp { t ->
        val admin = t.adminToken()
        val tooLong = ErrorBody(ErrorType.INVALID_REQUEST, "public note too long", listOf(FieldError("publicNote", FieldErrorType.TOO_LONG)))
        // Characters, not UTF-16 units: each 🍜 is a surrogate pair.
        val longest = "🍜".repeat(2000)
        val req = addShopRequest()

        client.postJson("/api/v1/auth/shops", encode(req.copy(publicNote = longest + "あ")), admin).let {
            it.status shouldBe HttpStatusCode.BadRequest
            it.body<ErrorBody>() shouldBe tooLong
        }
        client.shops().shouldBeEmpty()

        val id = client.postJson("/api/v1/auth/shops", encode(req.copy(publicNote = longest)), admin).body<Shop>().id
        client.putJson("/api/v1/auth/shops/$id", encode(req.toUpdate().copy(name = "Renamed", publicNote = longest + "あ")), admin).let {
            it.status shouldBe HttpStatusCode.BadRequest
            it.body<ErrorBody>() shouldBe tooLong
        }
        client.shops().single().let {
            it.name shouldBe "Ramen Taro"
            it.publicNote shouldBe longest
        }
    }

    @Test
    fun `links are ordered by type then as sent, are kept when omitted on update, and replaced when sent`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest().copy(
            links = listOf(
                ShopLinkInput(ShopLinkType.TWITTER, url = " https://x.com/taro "),
                ShopLinkInput(ShopLinkType.TWITTER, url = "https://x.com/another"),
                ShopLinkInput(ShopLinkType.OFFICIAL, label = " 本店 ", url = "https://taro.example/"),
                ShopLinkInput(ShopLinkType.OTHER, label = " ", url = "http://blog.example/ラーメン"),
            ),
        )
        val stored = listOf(
            ShopLink(ShopLinkType.OFFICIAL, label = "本店", url = "https://taro.example/"),
            ShopLink(ShopLinkType.TWITTER, url = "https://x.com/taro"),
            ShopLink(ShopLinkType.TWITTER, url = "https://x.com/another"),
            ShopLink(ShopLinkType.OTHER, url = "http://blog.example/ラーメン"),
        )
        val added = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>()
        added.links shouldBe stored
        client.shops().single().links shouldBe stored

        // Older clients don't send the field; that must keep the stored links.
        val withoutLinks = JsonObject(testJson.encodeToJsonElement(req.toUpdate()).jsonObject - "links").toString()
        client.putJson("/api/v1/auth/shops/${added.id}", withoutLinks, admin).status shouldBe HttpStatusCode.OK
        client.shops().single().links shouldBe stored

        val reservation = ShopLinkInput(ShopLinkType.RESERVATION, url = "https://www.tablecheck.com/x")
        val putRes = client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(links = listOf(req.links!!.last(), reservation))), admin)
        putRes.status shouldBe HttpStatusCode.OK
        val expectedLinks = listOf(ShopLink(ShopLinkType.RESERVATION, url = "https://www.tablecheck.com/x"), stored.last())
        putRes.body<Shop>().links shouldBe expectedLinks
        client.shops().single().links shouldBe expectedLinks

        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(links = emptyList())), admin)
            .status shouldBe HttpStatusCode.OK
        client.shops().single().links.shouldBeEmpty()
    }

    @Test
    fun `invalid links are field errors and nothing is written`() = testApp { t ->
        val admin = t.adminToken()
        fun linkError(message: String, type: FieldErrorType) =
            ErrorBody(ErrorType.INVALID_REQUEST, message, listOf(FieldError("links", type)))
        val ok = ShopLinkInput(ShopLinkType.OFFICIAL, url = "https://a.example")
        val cases = listOf(
            listOf(ok.copy(url = "javascript:alert(1)")) to linkError("invalid link url", FieldErrorType.INVALID_FORMAT),
            listOf(ok.copy(url = "data:text/html,hi")) to linkError("invalid link url", FieldErrorType.INVALID_FORMAT),
            listOf(ok.copy(url = "a.example")) to linkError("invalid link url", FieldErrorType.INVALID_FORMAT),
            listOf(ok.copy(url = "https://")) to linkError("invalid link url", FieldErrorType.INVALID_FORMAT),
            listOf(ok.copy(url = "https://a.example/" + "a".repeat(2031))) to linkError("link url too long", FieldErrorType.TOO_LONG),
            listOf(ok.copy(label = "あ".repeat(101))) to linkError("link label too long", FieldErrorType.TOO_LONG),
            List(11) { ok } to linkError("too many links", FieldErrorType.OUT_OF_RANGE),
        )
        for ((links, error) in cases) {
            client.postJson("/api/v1/auth/shops", encode(addShopRequest().copy(links = links)), admin).let {
                it.status shouldBe HttpStatusCode.BadRequest
                it.body<ErrorBody>() shouldBe error
            }
        }
        client.shops().shouldBeEmpty()

        // The limits themselves are allowed.
        val atLimit = ok.copy(url = "https://a.example/" + "a".repeat(2030), label = "あ".repeat(100))
        val req = addShopRequest().copy(links = List(10) { atLimit })
        val id = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>().id
        for ((links, error) in cases) {
            client.putJson("/api/v1/auth/shops/$id", encode(req.toUpdate().copy(name = "changed", links = links)), admin)
                .body<ErrorBody>() shouldBe error
        }
        client.shops().single().let {
            it.name shouldBe "Ramen Taro"
            it.links shouldBe List(10) { ShopLink(atLimit.type, atLimit.label, atLimit.url) }
        }
    }

    @Test
    fun `unknown or malformed tag ids are rejected and nothing is written`() = testApp { t ->
        val admin = t.adminToken()
        for (tagIds in listOf(
            listOf(UUID.randomUUID().toString()), listOf("not-a-uuid"), listOf(SHOYU, "nope"), listOf(SHOYU.drop(1)),
        )) {
            val res = client.postJson("/api/v1/auth/shops", encode(addShopRequest(tagIds = tagIds)), admin)
            res.status shouldBe HttpStatusCode.BadRequest
            res.body<ErrorBody>() shouldBe invalidTagIds
        }
        client.shops().shouldBeEmpty()
    }

    @Test
    fun `adding a duplicate google place id is a field error and nothing is written`() = testApp { t ->
        val admin = t.adminToken()
        client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = "dup")), admin).status shouldBe HttpStatusCode.OK

        val res = client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = "dup", tagIds = listOf(SHOYU))), admin)

        res.status shouldBe HttpStatusCode.BadRequest
        val text = res.bodyAsText()
        testJson.decodeFromString<ErrorBody>(text) shouldBe duplicatePlaceId
        text shouldNotContainIgnoringCase "sqlite"
        client.shops().single().tags.shouldBeEmpty()
    }

    @Test
    fun `updating to another shop's google place id is a field error and rolls back`() = testApp { t ->
        val admin = t.adminToken()
        client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = "taken")), admin)
        val req = addShopRequest(placeId = "mine", lat = 35.001)
        val id = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>().id

        val res = client.putJson("/api/v1/auth/shops/$id", encode(req.toUpdate().copy(googlePlaceId = "taken", wishLevel = "high")), admin)

        res.status shouldBe HttpStatusCode.BadRequest
        res.body<ErrorBody>() shouldBe duplicatePlaceId
        client.shops().single { it.id == id }.let {
            it.googlePlaceId shouldBe "mine"
            it.wishLevel shouldBe null
        }
        // Keeping its own place id is not a conflict.
        client.putJson("/api/v1/auth/shops/$id", encode(req.toUpdate()), admin).status shouldBe HttpStatusCode.OK
    }

    @Test
    fun `any number of shops can be added without a google place id`() = testApp { t ->
        val admin = t.adminToken()
        val added = listOf(null, "", "   ").mapIndexed { i, placeId ->
            client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = placeId, lat = 35.0 + i * 0.001)), admin).let {
                it.status shouldBe HttpStatusCode.OK
                it.body<Shop>()
            }
        }

        added.map { it.googlePlaceId } shouldBe listOf(null, null, null)
        client.shops().map { it.googlePlaceId } shouldBe listOf(null, null, null)
        client.get("/api/v1/shops").bodyAsText() shouldNotContainIgnoringCase "googlePlaceId"
    }

    @Test
    fun `google place id is trimmed, kept when omitted, and cleared when blank`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest(placeId = " place-a ")
        val added = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>()
        added.googlePlaceId shouldBe "place-a"

        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(googlePlaceId = " place-b ")), admin)
            .status shouldBe HttpStatusCode.OK
        client.shops().single().googlePlaceId shouldBe "place-b"

        // Older clients may omit the field; that keeps the stored place id.
        val withoutPlaceId = JsonObject(testJson.encodeToJsonElement(req.toUpdate()).jsonObject - "googlePlaceId").toString()
        client.putJson("/api/v1/auth/shops/${added.id}", withoutPlaceId, admin).status shouldBe HttpStatusCode.OK
        client.shops().single().googlePlaceId shouldBe "place-b"

        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(googlePlaceId = " ")), admin)
            .status shouldBe HttpStatusCode.OK
        client.shops().single().googlePlaceId shouldBe null

        // A cleared place id does not collide with another shop that has none.
        client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = null, lat = 35.001)), admin).status shouldBe HttpStatusCode.OK
        // A padded copy of a taken id is still a duplicate.
        client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = "taken", lat = 35.002)), admin)
        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(googlePlaceId = " taken ")), admin)
            .body<ErrorBody>() shouldBe duplicatePlaceId
    }

    @Test
    fun `non-admin cannot add a shop`() = testApp { t ->
        val res = client.postJson("/api/v1/auth/shops", encode(addShopRequest()), t.userToken())

        res.status shouldBe HttpStatusCode.Forbidden
        res.body<ErrorBody>().type shouldBe ErrorType.PERMISSION_DENIED
        client.shops().shouldBeEmpty()
    }

    @Test
    fun `update replaces tags and ignores the deprecated eaten and rate`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest(tagIds = listOf(SHOYU))
        val id = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>().id

        // Older clients still send eaten/rate, even a rate the old validation rejected.
        for (rate in listOf(80.0, -5.0)) {
            val body = encode(req.toUpdate(tagIds = listOf(MISO, SHIO, MISO)).copy(eaten = true, rate = rate))
            client.putJson("/api/v1/auth/shops/$id", body, admin).status shouldBe HttpStatusCode.OK
        }

        client.shops().single().let {
            it.eaten shouldBe false
            it.rate shouldBe null
            it.favorite shouldBe false
            it.mealRecordCount shouldBe 0
            it.tags.map { tag -> tag.id } shouldContainExactly listOf(SHIO, MISO)
        }

        client.putJson("/api/v1/auth/shops/$id", encode(req.toUpdate(tagIds = listOf(SHOYU))), admin)
        client.shops().single().tags.map { tag -> tag.id } shouldContainExactly listOf(SHOYU)

        client.putJson("/api/v1/auth/shops/$id", encode(req.toUpdate(tagIds = emptyList())), admin)
        client.shops().single().tags.shouldBeEmpty()
    }

    @Test
    fun `uppercase shop and tag ids update the same rows and deduplicate tags`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest(tagIds = listOf(SHOYU))
        val added = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>()
        val update = req.toUpdate(listOf(MISO.uppercase(), SHIO.uppercase(), MISO)).copy(name = "Renamed")

        client.putJson("/api/v1/auth/shops/${added.id.uppercase()}", encode(update), admin).status shouldBe HttpStatusCode.OK

        val shop = client.shops().single()
        shop.id shouldBe added.id
        shop.name shouldBe "Renamed"
        shop.tags.map { it.id } shouldContainExactly listOf(SHIO, MISO)
        t.countRows("shops_tags", added.id) shouldBe 2L
    }

    @Test
    fun `one update clears omitted dates and empty tags while keeping all other optional fields`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest(tagIds = listOf(MISO), openedAt = "2024-01-01", closedAt = "2025-01-01").copy(
            nameKana = "たろう", wishLevel = "high", publicNote = "限定",
            temporaryClosure = TemporaryClosureInput("2024-02-01"), businessHours = weeklyInput,
            links = listOf(ShopLinkInput(ShopLinkType.OFFICIAL, url = "https://example.com")),
        )
        val added = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>()
        val update = addShopRequest(placeId = null).toUpdate()

        val cleared = client.putJson("/api/v1/auth/shops/${added.id}", encode(update), admin)
        cleared.status shouldBe HttpStatusCode.OK
        val expected = added.copy(openedAt = null, closedAt = null, tags = emptyList())
        cleared.body<Shop>() shouldBe expected
        client.shops().single() shouldBe expected
    }

    @Test
    fun `a missing shop takes precedence over a malformed or unknown tag`() = testApp { t ->
        val admin = t.adminToken()
        val url = "/api/v1/auth/shops/${UUID.randomUUID()}"
        for (tag in listOf("bogus", UUID.randomUUID().toString())) {
            val update = addShopRequest(tagIds = listOf(tag)).toUpdate()
            val res = client.putJson(url, encode(update), admin)
            res.status shouldBe HttpStatusCode.NotFound
            res.body<ErrorBody>() shouldBe ErrorBody(ErrorType.NOT_FOUND, "not found")
        }
    }

    @Test
    fun `add and update report the first invalid field in the same order`() = testApp { t ->
        val admin = t.adminToken()
        val url = "/api/v1/auth/shops"
        val added = client.postJson(url, encode(addShopRequest()), admin).body<Shop>()
        val invalid = addShopRequest(placeId = "other", tagIds = listOf("bogus")).copy(
            nameKana = "a".repeat(101), links = listOf(ShopLinkInput(ShopLinkType.OTHER, url = "invalid")),
            wishLevel = "unknown", temporaryClosure = TemporaryClosureInput("invalid"),
            businessHours = BusinessHoursInput(BusinessHoursKind.WEEKLY), publicNote = "a".repeat(2001),
        )
        val noKana = invalid.copy(nameKana = null)
        val noLinks = noKana.copy(links = null)
        val noWish = noLinks.copy(wishLevel = null)
        val noClosure = noWish.copy(temporaryClosure = null)
        val noHours = noClosure.copy(businessHours = null)
        for ((req, field) in listOf(
            invalid to "nameKana", noKana to "links", noLinks to "wishLevel", noWish to "temporaryClosure",
            noClosure to "businessHours", noHours to "publicNote", noHours.copy(publicNote = null) to "tagIds",
        )) {
            val update = req.toUpdate().copy(
                wishLevel = req.wishLevel, temporaryClosure = req.temporaryClosure,
                businessHours = req.businessHours, publicNote = req.publicNote,
            )
            val post = client.postJson(url, encode(req), admin)
            val put = client.putJson("$url/${added.id}", encode(update), admin)
            for (res in listOf(post, put)) {
                res.status shouldBe HttpStatusCode.BadRequest
                res.body<ErrorBody>().fieldErrors?.single()?.field shouldBe field
            }
        }
        client.shops().single() shouldBe added
    }

    @Test
    fun `unrelated updates preserve unreadable business hours verbatim`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest()
        val added = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>()
        val corrupt = """{"kind":"""
        t.db.shopsQueries.setBusinessHours(corrupt, UUID.fromString(added.id))

        val update = req.toUpdate().copy(name = "Renamed")
        client.putJson("/api/v1/auth/shops/${added.id}", encode(update), admin).status shouldBe HttpStatusCode.OK
        t.db.shopsQueries.findAllShops().executeAsOne().business_hours shouldBe corrupt
        client.shops().single() shouldBe added.copy(name = "Renamed")
    }

    @Test
    fun `update with unknown tag ids rolls back the whole update`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest(tagIds = listOf(SHOYU))
        val id = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>().id

        val res = client.putJson("/api/v1/auth/shops/$id", encode(req.toUpdate(tagIds = listOf("bogus")).copy(name = "Renamed", wishLevel = "high")), admin)

        res.body<ErrorBody>() shouldBe invalidTagIds
        client.shops().single().let {
            it.name shouldBe "Ramen Taro"
            it.wishLevel shouldBe null
            it.tags.map { tag -> tag.id } shouldContainExactly listOf(SHOYU)
        }
    }

    @Test
    fun `wish level is set on add, kept when omitted, replaced when sent and cleared when empty`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest().copy(wishLevel = "high")
        val added = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>()
        added.wishLevel shouldBe "high"
        client.shops().single().wishLevel shouldBe "high"
        val update = encode(req.toUpdate())
        update shouldNotContainIgnoringCase "wishLevel"

        client.putJson("/api/v1/auth/shops/${added.id}", update, admin).status shouldBe HttpStatusCode.OK
        client.shops().single().wishLevel shouldBe "high"

        val putRes = client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(wishLevel = "low")), admin)
        putRes.status shouldBe HttpStatusCode.OK
        putRes.body<Shop>().wishLevel shouldBe "low"
        client.shops().single().wishLevel shouldBe "low"

        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(wishLevel = "")), admin).status shouldBe HttpStatusCode.OK
        client.shops().single().wishLevel shouldBe null
    }

    @Test
    fun `unknown wish level is a field error and nothing is written`() = testApp { t ->
        val admin = t.adminToken()
        val invalidWishLevel = ErrorBody(ErrorType.INVALID_REQUEST, "invalid wish level", listOf(FieldError("wishLevel", FieldErrorType.INVALID_FORMAT)))

        client.postJson("/api/v1/auth/shops", encode(addShopRequest().copy(wishLevel = "urgent")), admin).let {
            it.status shouldBe HttpStatusCode.BadRequest
            it.body<ErrorBody>() shouldBe invalidWishLevel
        }
        client.shops().shouldBeEmpty()

        val req = addShopRequest().copy(wishLevel = "medium")
        val id = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>().id
        client.putJson("/api/v1/auth/shops/$id", encode(req.toUpdate().copy(name = "Renamed", wishLevel = "urgent")), admin)
            .body<ErrorBody>() shouldBe invalidWishLevel
        client.shops().single().let {
            it.name shouldBe "Ramen Taro"
            it.wishLevel shouldBe "medium"
        }
    }

    @Test
    fun `temporary closure is set on add, kept when omitted, replaced when sent and cleared without a start`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest().copy(temporaryClosure = TemporaryClosureInput(startsOn = " 2026-11-10 "))
        val added = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>()
        added.temporaryClosure shouldBe TemporaryClosure("2026-11-10")
        client.shops().single().temporaryClosure shouldBe TemporaryClosure("2026-11-10")

        // Older clients don't send the field; that must keep the stored closure.
        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate()), admin).status shouldBe HttpStatusCode.OK
        client.shops().single().temporaryClosure shouldBe TemporaryClosure("2026-11-10")

        val reopening = TemporaryClosureInput(startsOn = "2026-11-10", reopensOn = "2026-11-20")
        val putRes = client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(temporaryClosure = reopening)), admin)
        putRes.status shouldBe HttpStatusCode.OK
        putRes.body<Shop>().temporaryClosure shouldBe TemporaryClosure("2026-11-10", "2026-11-20")
        client.shops().single().temporaryClosure shouldBe TemporaryClosure("2026-11-10", "2026-11-20")

        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(temporaryClosure = TemporaryClosureInput(startsOn = " "))), admin)
            .status shouldBe HttpStatusCode.OK
        client.shops().single().temporaryClosure shouldBe null
    }

    @Test
    fun `invalid temporary closures are field errors and nothing is written`() = testApp { t ->
        val admin = t.adminToken()
        fun closureError(message: String, type: FieldErrorType) =
            ErrorBody(ErrorType.INVALID_REQUEST, message, listOf(FieldError("temporaryClosure", type)))
        val cases = listOf(
            TemporaryClosureInput(startsOn = "2026-13-01") to closureError("invalid temporary closure date", FieldErrorType.INVALID_FORMAT),
            TemporaryClosureInput(startsOn = "-0001-02-03") to closureError("invalid temporary closure date", FieldErrorType.INVALID_FORMAT),
            TemporaryClosureInput("2026-11-20", "+10000-01-01") to closureError("invalid temporary closure date", FieldErrorType.INVALID_FORMAT),
            TemporaryClosureInput(reopensOn = "2026-11-20") to closureError("temporary closure reopening without a start", FieldErrorType.REQUIRED),
            TemporaryClosureInput("2026-11-20", "2026-11-20") to closureError("temporary closure reopens before it starts", FieldErrorType.OUT_OF_RANGE),
        )
        for ((closure, error) in cases) {
            client.postJson("/api/v1/auth/shops", encode(addShopRequest().copy(temporaryClosure = closure)), admin)
                .body<ErrorBody>() shouldBe error
        }
        client.shops().shouldBeEmpty()

        val req = addShopRequest().copy(temporaryClosure = TemporaryClosureInput(startsOn = "2026-11-10"))
        val id = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>().id
        for ((closure, error) in cases) {
            client.putJson("/api/v1/auth/shops/$id", encode(req.toUpdate().copy(name = "Renamed", temporaryClosure = closure)), admin)
                .body<ErrorBody>() shouldBe error
        }
        client.shops().single().let {
            it.name shouldBe "Ramen Taro"
            it.temporaryClosure shouldBe TemporaryClosure("2026-11-10")
        }
    }

    private fun weekday(day: BusinessDay, vararg periods: Pair<String, String>, closedWeeks: List<Int>? = null) =
        BusinessDayHours(day, periods.map { (opens, closes) -> BusinessPeriod(opens, closes) }, closedWeeks)

    // Sent out of order, with an unsorted closedWeeks, a blank note and a padded date, to check what is stored.
    private val weeklyInput = BusinessHoursInput(
        kind = BusinessHoursKind.WEEKLY,
        days = listOf(
            weekday(BusinessDay.HOLIDAY, "11:00" to "15:00"),
            weekday(BusinessDay.MON),
            weekday(BusinessDay.TUE, "11:00" to "15:00", "18:00" to "26:00"),
            weekday(BusinessDay.WED, "11:00" to "15:00", closedWeeks = listOf(4, 2)),
            weekday(BusinessDay.THU, "11:00" to "15:00"),
            weekday(BusinessDay.FRI, "11:00" to "15:00"),
            weekday(BusinessDay.SAT, "00:00" to "24:00"),
            weekday(BusinessDay.SUN, "11:00" to "15:00"),
        ),
        note = " ",
        checkedOn = " 2026-11-08 ",
    )

    private val weeklyStored = BusinessHours(
        kind = BusinessHoursKind.WEEKLY,
        days = listOf(
            weekday(BusinessDay.MON),
            weekday(BusinessDay.TUE, "11:00" to "15:00", "18:00" to "26:00"),
            weekday(BusinessDay.WED, "11:00" to "15:00", closedWeeks = listOf(2, 4)),
            weekday(BusinessDay.THU, "11:00" to "15:00"),
            weekday(BusinessDay.FRI, "11:00" to "15:00"),
            weekday(BusinessDay.SAT, "00:00" to "24:00"),
            weekday(BusinessDay.SUN, "11:00" to "15:00"),
            weekday(BusinessDay.HOLIDAY, "11:00" to "15:00"),
        ),
        checkedOn = "2026-11-08",
    )

    @Test
    fun `business hours are set on add, kept when omitted, replaced when sent and cleared without a kind`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest().copy(businessHours = weeklyInput)
        val added = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>()
        added.businessHours shouldBe weeklyStored
        client.shops().single().businessHours shouldBe weeklyStored

        // Older clients don't send the field; that must keep the stored hours.
        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate()), admin).status shouldBe HttpStatusCode.OK
        client.shops().single().businessHours shouldBe weeklyStored

        val irregular = BusinessHoursInput(kind = BusinessHoursKind.IRREGULAR, days = emptyList(), note = " 日曜のみ ")
        val putRes = client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(businessHours = irregular)), admin)
        putRes.status shouldBe HttpStatusCode.OK
        val expectedHours = BusinessHours(BusinessHoursKind.IRREGULAR, emptyList(), note = "日曜のみ")
        putRes.body<Shop>().businessHours shouldBe expectedHours
        client.shops().single().businessHours shouldBe expectedHours

        client.putJson("/api/v1/auth/shops/${added.id}", encode(req.toUpdate().copy(businessHours = BusinessHoursInput())), admin)
            .status shouldBe HttpStatusCode.OK
        client.shops().single().businessHours shouldBe null
    }

    @Test
    fun `stored business hours this build cannot read show as unknown instead of failing the shop list`() = testApp { t ->
        val admin = t.adminToken()
        client.postJson("/api/v1/auth/shops", encode(addShopRequest().copy(businessHours = weeklyInput)), admin).body<Shop>()
        // A day a newer build might add, read after a rollback.
        t.dataSource.connection.use { c ->
            c.createStatement().use { it.executeUpdate("""UPDATE shops SET business_hours = '{"kind":"weekly","days":[{"day":"holidayEve","periods":[]}]}'""") }
        }
        client.shops().single().businessHours shouldBe null
    }

    @Test
    fun `invalid business hours are field errors and nothing is written`() = testApp { t ->
        val admin = t.adminToken()
        fun hoursError(message: String, type: FieldErrorType) =
            ErrorBody(ErrorType.INVALID_REQUEST, message, listOf(FieldError("businessHours", type)))
        val days = weeklyInput.days!!
        fun withTuesday(vararg periods: Pair<String, String>, closedWeeks: List<Int>? = null) =
            weeklyInput.copy(days = days.map { if (it.day == BusinessDay.TUE) weekday(BusinessDay.TUE, *periods, closedWeeks = closedWeeks) else it })
        val outOfRange = FieldErrorType.OUT_OF_RANGE
        val cases = listOf(
            weeklyInput.copy(days = days.filter { it.day != BusinessDay.SUN }) to
                hoursError("business hours without every weekday", FieldErrorType.REQUIRED),
            weeklyInput.copy(days = days + weekday(BusinessDay.MON)) to hoursError("duplicate business day", outOfRange),
            BusinessHoursInput(kind = BusinessHoursKind.IRREGULAR, days = days) to
                hoursError("irregular business hours with a schedule", outOfRange),
            withTuesday("11:00" to "15:00", "14:00" to "20:00") to hoursError("business periods overlap or are out of order", outOfRange),
            withTuesday("18:00" to "11:00") to hoursError("business period closes before it opens or a day later", outOfRange),
            withTuesday("11:00" to "35:01") to hoursError("business period closes before it opens or a day later", outOfRange),
            withTuesday("24:00" to "26:00") to hoursError("business period opens after 23:59", outOfRange),
            withTuesday("9:00" to "15:00") to hoursError("invalid business period time", FieldErrorType.INVALID_FORMAT),
            withTuesday("11:00" to "15:00", closedWeeks = listOf(2, 6)) to hoursError("closed weeks must be distinct weeks 1 to 5", outOfRange),
            withTuesday(closedWeeks = listOf(2)) to hoursError("closed weeks on a day without hours", outOfRange),
            weeklyInput.copy(checkedOn = "2026-02-30") to hoursError("invalid business hours checked date", FieldErrorType.INVALID_FORMAT),
            weeklyInput.copy(checkedOn = "+02026-12-25") to hoursError("invalid business hours checked date", FieldErrorType.INVALID_FORMAT),
            weeklyInput.copy(note = "あ".repeat(501)) to hoursError("business hours note too long", FieldErrorType.TOO_LONG),
        )
        for ((hours, error) in cases) {
            client.postJson("/api/v1/auth/shops", encode(addShopRequest().copy(businessHours = hours)), admin)
                .body<ErrorBody>() shouldBe error
        }
        client.shops().shouldBeEmpty()

        val req = addShopRequest().copy(businessHours = weeklyInput)
        val id = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>().id
        for ((hours, error) in cases) {
            client.putJson("/api/v1/auth/shops/$id", encode(req.toUpdate().copy(name = "Renamed", businessHours = hours)), admin)
                .body<ErrorBody>() shouldBe error
        }
        client.shops().single().let {
            it.name shouldBe "Ramen Taro"
            it.businessHours shouldBe weeklyStored
        }
    }

    @Test
    fun `updating an unknown shop is not found and writes nothing`() = testApp { t ->
        val admin = t.adminToken()
        val existing = client.postJson("/api/v1/auth/shops", encode(addShopRequest()), admin).body<Shop>()
        val unknown = UUID.randomUUID().toString()

        val update = addShopRequest(placeId = "new-place", tagIds = listOf(SHOYU)).toUpdate()
        val res = client.putJson("/api/v1/auth/shops/$unknown", encode(update), admin)

        res.status shouldBe HttpStatusCode.NotFound
        res.body<ErrorBody>() shouldBe ErrorBody(ErrorType.NOT_FOUND, "not found")
        client.shops() shouldContainExactly listOf(existing)
        t.countRows("shops_tags", unknown) shouldBe 0L
    }

    @Test
    fun `short UUID aliases cannot read, update or delete a shop but uppercase UUIDs work`() = testApp { t ->
        val admin = t.adminToken()
        val id = "0ab12ef0-1111-4222-8333-044455556666"
        t.dataSource.connection.use { c ->
            c.prepareStatement("INSERT INTO shops (id,name,lat,lng,address) VALUES (?, 'original',35,139,'Tokyo')").use {
                it.setString(1, id)
                it.executeUpdate()
            }
        }
        val before = client.shops().single()
        val body = encode(addShopRequest().toUpdate())
        for (alias in listOf(id.drop(1), id.replace("-0444", "-444"), id.replaceFirst("0", "+"))) {
            client.get("/api/v1/og/shops/$alias").status shouldBe HttpStatusCode.NotFound
            client.putJson("/api/v1/auth/shops/$alias", body, admin).status shouldBe HttpStatusCode.BadRequest
            client.deleteWithSession("/api/v1/auth/shops/$alias", admin).status shouldBe HttpStatusCode.BadRequest
            client.shops().single() shouldBe before
        }
        client.get("/api/v1/og/shops/${id.uppercase()}").status shouldBe HttpStatusCode.OK
        client.putJson("/api/v1/auth/shops/${id.uppercase()}", body, admin).status shouldBe HttpStatusCode.OK
        client.shops().single().id shouldBe id
        client.deleteWithSession("/api/v1/auth/shops/${id.uppercase()}", admin).status shouldBe HttpStatusCode.NoContent
    }

    @Test
    fun `admin deletes a shop with its tags and links`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest(tagIds = listOf(SHOYU, MISO)).copy(links = listOf(ShopLinkInput(ShopLinkType.OFFICIAL, url = "https://a.example")))
        val id = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>().id
        val kept = client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = "kept", tagIds = listOf(SHOYU), lat = 35.001)), admin).body<Shop>()
        t.countRows("shops_tags", id) shouldBe 2L
        t.countRows("shop_links", id) shouldBe 1L

        client.deleteWithSession("/api/v1/auth/shops/$id", admin).status shouldBe HttpStatusCode.NoContent

        client.shops() shouldContainExactly listOf(kept)
        for (table in listOf("shops_tags", "shop_links")) t.countRows(table, id) shouldBe 0L
        t.countRows("shops_tags", kept.id) shouldBe 1L
    }

    @Test
    fun `a shop with legacy shop_images rows can still be deleted`() = testApp { t ->
        val admin = t.adminToken()
        val id = client.postJson("/api/v1/auth/shops", encode(addShopRequest()), admin).body<Shop>().id
        t.dataSource.connection.use { c ->
            c.prepareStatement("INSERT INTO shop_images (id, shop_id, path) VALUES (?, ?, 'legacy.jpg')").use {
                it.setString(1, UUID.randomUUID().toString())
                it.setString(2, id)
                it.executeUpdate()
            }
        }

        client.deleteWithSession("/api/v1/auth/shops/$id", admin).status shouldBe HttpStatusCode.NoContent

        client.shops().shouldBeEmpty()
        t.countRows("shop_images", id) shouldBe 0L
    }

    @Test
    fun `a shop with meal records cannot be deleted until they are`() = testApp { t ->
        val admin = t.adminToken()
        val req = addShopRequest(tagIds = listOf(SHOYU)).copy(links = listOf(ShopLinkInput(ShopLinkType.OFFICIAL, url = "https://a.example")))
        val id = client.postJson("/api/v1/auth/shops", encode(req), admin).body<Shop>().id
        val mealRecordId = client.postJson("/api/v1/auth/meal-records", """{"shopIds":["$id"]}""", admin).body<MealRecord>().id

        client.deleteWithSession("/api/v1/auth/shops/$id", admin).let {
            it.status shouldBe HttpStatusCode.Conflict
            it.body<ErrorBody>() shouldBe ErrorBody(ErrorType.SHOP_HAS_MEAL_RECORDS, "shop has meal records")
        }
        client.shops().single().mealRecordCount shouldBe 1
        t.countRows("shops_tags", id) shouldBe 1L
        t.countRows("shop_links", id) shouldBe 1L

        client.deleteWithSession("/api/v1/auth/meal-records/$mealRecordId", admin).status shouldBe HttpStatusCode.NoContent
        client.deleteWithSession("/api/v1/auth/shops/$id", admin).status shouldBe HttpStatusCode.NoContent
        client.shops().shouldBeEmpty()
    }

    @Test
    fun `delete checks authentication, then the id, then admin, then existence`() = testApp { t ->
        val admin = t.adminToken()
        val id = client.postJson("/api/v1/auth/shops", encode(addShopRequest()), admin).body<Shop>().id

        client.deleteWithSession("/api/v1/auth/shops/not-a-uuid").let {
            it.status shouldBe HttpStatusCode.Unauthorized
            it.body<ErrorBody>().type shouldBe ErrorType.AUTHENTICATION_REQUIRED
        }
        val user = t.userToken()
        client.deleteWithSession("/api/v1/auth/shops/not-a-uuid", user).let {
            it.status shouldBe HttpStatusCode.BadRequest
            it.body<ErrorBody>() shouldBe ErrorBody(ErrorType.INVALID_REQUEST, "invalid id")
        }
        client.deleteWithSession("/api/v1/auth/shops/$id", user).let {
            it.status shouldBe HttpStatusCode.Forbidden
            it.body<ErrorBody>().type shouldBe ErrorType.PERMISSION_DENIED
        }
        client.deleteWithSession("/api/v1/auth/shops/${UUID.randomUUID()}", admin).let {
            it.status shouldBe HttpStatusCode.NotFound
            it.body<ErrorBody>() shouldBe ErrorBody(ErrorType.NOT_FOUND, "not found")
        }
        client.shops().map { it.id } shouldContainExactly listOf(id)
    }

    @Test
    fun `update checks authentication, then the id, then admin`() = testApp { t ->
        val body = encode(addShopRequest().toUpdate())
        val validId = UUID.randomUUID()

        client.putJson("/api/v1/auth/shops/not-a-uuid", body).let {
            it.status shouldBe HttpStatusCode.Unauthorized
            it.body<ErrorBody>().type shouldBe ErrorType.AUTHENTICATION_REQUIRED
        }
        val user = t.userToken()
        client.putJson("/api/v1/auth/shops/not-a-uuid", body, user).let {
            it.status shouldBe HttpStatusCode.BadRequest
            it.body<ErrorBody>() shouldBe ErrorBody(ErrorType.INVALID_REQUEST, "invalid id")
        }
        client.putJson("/api/v1/auth/shops/$validId", body, user).let {
            it.status shouldBe HttpStatusCode.Forbidden
            it.body<ErrorBody>().type shouldBe ErrorType.PERMISSION_DENIED
        }
    }

    @Test
    fun `legacy postalCode field in add and update payloads is ignored`() = testApp { t ->
        val admin = t.adminToken()
        val addJson = """{"name":"麺屋","lat":35.6,"lng":139.7,"postalCode":"160-0022","address":"東京都新宿区","category":"ramen","tagIds":[]}"""
        val added = client.postJson("/api/v1/auth/shops", addJson, admin)
        added.status shouldBe HttpStatusCode.OK
        val shop = added.body<Shop>()

        val updateJson = """{"name":"麺屋2","lat":35.6,"lng":139.7,"postalCode":"100-0001","address":"東京都千代田区","category":"ramen","tagIds":[]}"""
        client.putJson("/api/v1/auth/shops/${shop.id}", updateJson, admin).status shouldBe HttpStatusCode.OK
        client.shops().single().address shouldBe "東京都千代田区"
    }

    @Test
    fun `adding a shop within 5 meters of another shop is rejected, including closed shops, while 5 meters or more is allowed`() = testApp { t ->
        val admin = t.adminToken()
        val baseLat = 35.6812
        val baseLng = 139.7671
        // 1 degree of latitude is ~111,195 m, so 0.000040 deg is ~4.45 m (< 5 m) and 0.000046 deg is ~5.11 m (>= 5 m).
        val closedReq = addShopRequest(placeId = "closed-shop", closedAt = "2024-01-01").copy(lat = baseLat, lng = baseLng)
        val closed = client.postJson("/api/v1/auth/shops", encode(closedReq), admin).let {
            it.status shouldBe HttpStatusCode.OK
            it.body<Shop>()
        }

        for (offset in listOf(0.0, 0.000040)) {
            val near = addShopRequest(placeId = "near-$offset", tagIds = listOf(SHOYU)).copy(lat = baseLat + offset, lng = baseLng)
            val res = client.postJson("/api/v1/auth/shops", encode(near), admin)
            res.status shouldBe HttpStatusCode.BadRequest
            res.body<ErrorBody>() shouldBe tooClose
        }
        client.shops() shouldContainExactly listOf(closed)

        val far = addShopRequest(placeId = "far-shop").copy(lat = baseLat + 0.000046, lng = baseLng)
        client.postJson("/api/v1/auth/shops", encode(far), admin).status shouldBe HttpStatusCode.OK
        client.shops().size shouldBe 2
    }

    @Test
    fun `updating coordinates checks other shops only when coordinates change and excludes the shop itself`() = testApp { t ->
        val admin = t.adminToken()
        // Seed two legacy overlapping shops directly so we can verify updates that keep existing coordinates.
        val idA = UUID.randomUUID()
        val idB = UUID.randomUUID()
        t.db.shopsQueries.insertShop(idA, "Legacy A", null, 35.6812, 139.7671, "Tokyo", null, null, null, "ramen", null, null)
        t.db.shopsQueries.insertShop(idB, "Legacy B", null, 35.6812, 139.7671, "Tokyo", null, null, null, "ramen", null, null)

        // Keeping unchanged coordinates on an already-overlapping shop succeeds.
        val keepCoords = addShopRequest(placeId = null).copy(name = "Legacy A Renamed", lat = 35.6812, lng = 139.7671).toUpdate()
        client.putJson("/api/v1/auth/shops/$idA", encode(keepCoords), admin).status shouldBe HttpStatusCode.OK
        client.shops().single { it.id == idA.toString() }.name shouldBe "Legacy A Renamed"

        // Moving coordinates to still be within 5 m of Legacy B is rejected and rolls back.
        val stillTooClose = keepCoords.copy(name = "Should Roll Back", lat = 35.68122, tagIds = listOf(SHOYU))
        client.putJson("/api/v1/auth/shops/$idA", encode(stillTooClose), admin).let {
            it.status shouldBe HttpStatusCode.BadRequest
            it.body<ErrorBody>() shouldBe tooClose
        }
        client.shops().single { it.id == idA.toString() }.let {
            it.name shouldBe "Legacy A Renamed"
            it.lat shouldBe 35.6812
            it.tags.shouldBeEmpty()
        }

        // Moving Legacy A far away succeeds.
        val separated = keepCoords.copy(lat = 35.6820, lng = 139.7671)
        client.putJson("/api/v1/auth/shops/$idA", encode(separated), admin).status shouldBe HttpStatusCode.OK

        // Moving Legacy A by ~1 m (within 5 m of its own previous position, far from Legacy B) succeeds.
        val nudgeSelf = separated.copy(lat = 35.68201)
        client.putJson("/api/v1/auth/shops/$idA", encode(nudgeSelf), admin).status shouldBe HttpStatusCode.OK
        client.shops().single { it.id == idA.toString() }.lat shouldBe 35.68201
    }
}
