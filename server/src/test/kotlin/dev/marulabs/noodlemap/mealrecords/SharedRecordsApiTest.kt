package dev.marulabs.noodlemap.mealrecords

import dev.marulabs.noodlemap.addShopRequest
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.deleteWithSession
import dev.marulabs.noodlemap.encode
import dev.marulabs.noodlemap.errors.ErrorBody
import dev.marulabs.noodlemap.errors.FieldError
import dev.marulabs.noodlemap.errors.FieldErrorType
import dev.marulabs.noodlemap.generated.models.*
import dev.marulabs.noodlemap.postJson
import dev.marulabs.noodlemap.putJson
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.shops.shops
import dev.marulabs.noodlemap.testApp
import io.kotest.matchers.shouldBe
import io.kotest.matchers.string.shouldNotContain
import io.ktor.client.request.get
import io.ktor.client.statement.bodyAsText
import io.ktor.http.HttpStatusCode
import java.util.UUID
import org.junit.jupiter.api.Test

class SharedRecordsApiTest {
    @Test
    fun `one record belongs to multiple shops and a reusable venue and detaches and deletes atomically`() = testApp { t ->
        val admin = t.adminToken()
        val a = client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = null).copy(name = "A")), admin).body<Shop>()
        val b = client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = null, lat = 35.001).copy(name = "B")), admin).body<Shop>()
        val input = MealRecordInput(shopIds = listOf(a.id, b.id), eatenOn = "2024-01-02", venueName = " ラーメンWalkerキッチン ", rate = 90.0,
            menuItems = listOf(MenuItemInput("コラボそば", true, 1500)), publicNote = "公開", privateNote = "秘密")
        val shared = client.postJson("/api/v1/auth/meal-records", encode(input), admin).body<MealRecord>()
        shared.shops shouldBe listOf(MealRecordShop(a.id, "A"), MealRecordShop(b.id, "B"))
        shared.venue?.name shouldBe "ラーメンWalkerキッチン"
        val venue = shared.venue!!
        val second = client.postJson("/api/v1/auth/meal-records", encode(input.copy(shopIds = listOf(b.id), eatenOn = "2024-01-01", venueName = venue.name)), admin).body<MealRecord>()
        second.venue shouldBe venue
        client.get("/api/v1/venues").body<VenuesResponse>().venues shouldBe listOf(venue)
        for (shop in listOf(a, b)) {
            client.get("/api/v1/shops/${shop.id}/meal-records") { session(admin) }.body<MealRecordsResponse>().mealRecords.first() shouldBe shared
        }
        client.shops().associate { it.id to it.mealRecordCount } shouldBe mapOf(a.id to 1, b.id to 2)
        client.shops().all { it.eaten && it.rate == null } shouldBe true
        for (token in listOf(null, t.userToken())) {
            val response = client.get("/api/v1/venues/${venue.id}/meal-records") { token?.let { session(it) } }
            response.bodyAsText() shouldNotContain "privateNote"
            response.bodyAsText() shouldNotContain "秘密"
            response.body<VenueMealRecordsResponse>().mealRecords.map { it.id } shouldBe listOf(shared.id, second.id)
        }
        client.get("/api/v1/venues/${venue.id}/meal-records") { session(admin) }.body<VenueMealRecordsResponse>().mealRecords.first().privateNote shouldBe "秘密"
        for (ids in listOf(listOf(a.id, a.id), listOf("bad-id"))) {
            client.postJson("/api/v1/auth/meal-records", encode(input.copy(shopIds = ids)), admin).status shouldBe HttpStatusCode.BadRequest
        }
        val invalid = input.copy(shopIds = listOf(a.id, UUID.randomUUID().toString()), venueName = "作成されない会場")
        client.postJson("/api/v1/auth/meal-records", encode(invalid), admin).status shouldBe HttpStatusCode.NotFound
        client.putJson("/api/v1/auth/meal-records/${shared.id}", encode(invalid), admin).status shouldBe HttpStatusCode.NotFound
        client.get("/api/v1/venues").body<VenuesResponse>().venues shouldBe listOf(venue)
        client.get("/api/v1/shops/${a.id}/meal-records") { session(admin) }.body<MealRecordsResponse>().mealRecords.single() shouldBe shared
        client.deleteWithSession("/api/v1/auth/shops/${b.id}", admin).status shouldBe HttpStatusCode.Conflict
        client.putJson("/api/v1/auth/meal-records/${shared.id}", encode(input.copy(shopIds = listOf(b.id), venueName = " ", rate = 50.0)), admin).body<MealRecord>().let {
            it.id shouldBe shared.id
            it.shops shouldBe listOf(MealRecordShop(b.id, "B"))
            it.venue shouldBe null
        }
        client.shops().first { it.id == a.id }.let { it.eaten shouldBe false; it.mealRecordCount shouldBe 0 }
        client.deleteWithSession("/api/v1/auth/shops/${a.id}", admin).status shouldBe HttpStatusCode.NoContent
        client.deleteWithSession("/api/v1/auth/meal-records/${shared.id}", admin).status shouldBe HttpStatusCode.NoContent
        client.shops().single().mealRecordCount shouldBe 1
        client.deleteWithSession("/api/v1/auth/meal-records/${second.id}", admin).status shouldBe HttpStatusCode.NoContent
        client.get("/api/v1/venues/${venue.id}/meal-records").body<VenueMealRecordsResponse>().mealRecords shouldBe emptyList()
        client.get("/api/v1/venues").body<VenuesResponse>().venues shouldBe emptyList()
        t.dataSource.connection.use { c -> c.createStatement().use { st -> st.executeQuery("PRAGMA foreign_key_check").use { it.next() shouldBe false } } }
    }

    @Test
    fun `every meal record is listed newest first with the undated last and privateNote only for the admin`() = testApp { t ->
        val admin = t.adminToken()
        val a = client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = null).copy(name = "A")), admin).body<Shop>()
        val b = client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = null, lat = 35.001).copy(name = "B")), admin).body<Shop>()
        suspend fun add(shopIds: List<String>, eatenOn: String?) = client.postJson(
            "/api/v1/auth/meal-records", encode(MealRecordInput(shopIds = shopIds, eatenOn = eatenOn, privateNote = "秘密")), admin,
        ).body<MealRecord>().id
        val undated = add(listOf(a.id), null)
        val older = add(listOf(b.id), "2024-01-01")
        val collab = add(listOf(a.id, b.id), "2024-02-01")
        client.get("/api/v1/meal-records") { session(admin) }.body<MealRecordsResponse>().mealRecords.let { records ->
            records.map { it.id } shouldBe listOf(collab, older, undated)
            records.all { it.privateNote == "秘密" } shouldBe true
        }
        for (token in listOf(null, t.userToken())) {
            val response = client.get("/api/v1/meal-records") { token?.let { session(it) } }
            response.bodyAsText() shouldNotContain "秘密"
            response.body<MealRecordsResponse>().mealRecords.map { it.id } shouldBe listOf(collab, older, undated)
        }
    }

    @Test
    fun `draft and published venue names trim edge byte order marks but keep internal ones`() = testApp { t ->
        val admin = t.adminToken()
        suspend fun publish(name: String) = client.postJson(
            "/api/v1/auth/meal-records", encode(MealRecordInput(shopIds = emptyList(), venueName = name)), admin,
        )
        suspend fun draft(name: String) = client.postJson(
            "/api/v1/auth/meal-record-drafts", encode(MealRecordDraftInput(shopIds = emptyList(), venueName = name)), admin,
        ).body<MealRecordDraft>()

        val name = "麺\uFEFF祭"
        val padded = "　\uFEFF $name\uFEFF　"
        val venue = publish(name).body<MealRecord>().venue!!
        venue.name shouldBe name
        publish(padded).body<MealRecord>().venue shouldBe venue
        draft(padded).venueName shouldBe name
        val blank = "\uFEFF　\uFEFF"
        draft(blank).venueName shouldBe null
        publish(blank).let {
            it.status shouldBe HttpStatusCode.BadRequest
            it.body<ErrorBody>().fieldErrors shouldBe listOf(FieldError("venueName", FieldErrorType.REQUIRED))
        }
    }

    @Test
    fun `a record without shops needs a venue and is listed under it`() = testApp { t ->
        val admin = t.adminToken()
        val shop = client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = null).copy(name = "A")), admin).body<Shop>()
        val booth = MealRecordInput(shopIds = emptyList(), eatenOn = "2024-05-03", venueName = " 日本ご当地ラーメン総選挙 ",
            menuItems = listOf(MenuItemInput("酒田ラーメン")), publicNote = "酒田ラーメンのブース")
        client.postJson("/api/v1/auth/meal-records", encode(booth.copy(venueName = " ")), admin).let {
            it.status shouldBe HttpStatusCode.BadRequest
            it.body<ErrorBody>().fieldErrors shouldBe listOf(FieldError("venueName", FieldErrorType.REQUIRED))
        }
        val record = client.postJson("/api/v1/auth/meal-records", encode(booth), admin).body<MealRecord>()
        record.shops shouldBe emptyList()
        val venue = record.venue!!
        venue.name shouldBe "日本ご当地ラーメン総選挙"
        client.get("/api/v1/venues/${venue.id}/meal-records").body<VenueMealRecordsResponse>().mealRecords.map { it.id } shouldBe listOf(record.id)
        client.get("/api/v1/meal-records").body<MealRecordsResponse>().mealRecords.map { it.id } shouldBe listOf(record.id)
        client.shops().single().mealRecordCount shouldBe 0

        val collab = client.postJson("/api/v1/auth/meal-records", encode(booth.copy(shopIds = listOf(shop.id))), admin).body<MealRecord>()
        client.putJson("/api/v1/auth/meal-records/${collab.id}", encode(booth.copy(shopIds = emptyList())), admin).body<MealRecord>().shops shouldBe emptyList()
        client.shops().single().let { it.mealRecordCount shouldBe 0; it.eaten shouldBe false }
        client.putJson("/api/v1/auth/meal-records/${collab.id}", encode(booth.copy(venueName = null)), admin).status shouldBe HttpStatusCode.BadRequest
        client.get("/api/v1/venues/${venue.id}/meal-records").body<VenueMealRecordsResponse>().mealRecords.map { it.id }.toSet() shouldBe setOf(record.id, collab.id)
        client.deleteWithSession("/api/v1/auth/meal-records/${record.id}", admin).status shouldBe HttpStatusCode.NoContent
        client.deleteWithSession("/api/v1/auth/shops/${shop.id}", admin).status shouldBe HttpStatusCode.NoContent
    }

    @Test
    fun `venues are listed most recently visited first with undated last`() = testApp { t ->
        val admin = t.adminToken()
        suspend fun addAt(venueName: String, eatenOn: String?) = client.postJson(
            "/api/v1/auth/meal-records",
            encode(MealRecordInput(shopIds = emptyList(), eatenOn = eatenOn, venueName = venueName)),
            admin,
        ).body<MealRecord>().venue!!

        val undated = addAt("あいう催事", null)
        val older = addAt("かきく催事", "2025-01-10")
        val newest = addAt("さしす催事", "2026-05-01")
        addAt(older.name, "2026-06-01")

        client.get("/api/v1/venues").body<VenuesResponse>().venues.map { it.id } shouldBe listOf(older.id, newest.id, undated.id)
    }
}
