package dev.marulabs.noodlemap.mealrecords

import dev.marulabs.noodlemap.PUBLIC_BASE_URL
import dev.marulabs.noodlemap.addShopRequest
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.encode
import dev.marulabs.noodlemap.generated.models.MealRecord
import dev.marulabs.noodlemap.generated.models.MealRecordImage
import dev.marulabs.noodlemap.generated.models.MealRecordInput
import dev.marulabs.noodlemap.generated.models.MealRecordStatus
import dev.marulabs.noodlemap.generated.models.MealRecordsResponse
import dev.marulabs.noodlemap.generated.models.SetRepresentativeMealRecordRequest
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.generated.models.ShopsResponse
import dev.marulabs.noodlemap.postJson
import dev.marulabs.noodlemap.putJson
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import io.kotest.matchers.collections.shouldBeEmpty
import io.kotest.matchers.collections.shouldHaveSize
import io.kotest.matchers.shouldBe
import io.kotest.matchers.shouldNotBe
import io.ktor.client.request.forms.formData
import io.ktor.client.request.forms.submitFormWithBinaryData
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.http.ContentType
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import java.awt.image.BufferedImage
import org.junit.jupiter.api.Test

class MealRecordDraftApiTest {

    @Test
    fun `drafts allow omitting shop and venue, stay invisible to public reads and shop aggregates, and publish cleanly`() =
        testApp { t ->
            val admin = t.adminToken()
            val user = t.userToken()
            val shop = client.postJson(
                "/api/v1/auth/shops",
                encode(addShopRequest(placeId = "draft-test-shop").copy(name = "下書きテスト麺屋")),
                admin,
            ).body<Shop>()

            // Auth gates on draft listing
            client.get("/api/v1/auth/meal-records/drafts").status shouldBe HttpStatusCode.Unauthorized
            client.get("/api/v1/auth/meal-records/drafts") { session(user) }.status shouldBe HttpStatusCode.Forbidden

            // Create a draft without shopIds or venueName (15-second quick capture)
            val bareDraft = client.postJson(
                "/api/v1/auth/meal-records",
                encode(
                    MealRecordInput(
                        shopIds = emptyList(),
                        eatenOn = "2026-12-24",
                        status = MealRecordStatus.DRAFT.value,
                        privateNote = "店頭メモ",
                    ),
                ),
                admin,
            ).let { res ->
                res.status shouldBe HttpStatusCode.OK
                res.body<MealRecord>()
            }
            bareDraft.status shouldBe MealRecordStatus.DRAFT.value
            bareDraft.shops.shouldBeEmpty()

            // Create a draft linked to a shop with a photo and rate
            val linkedDraft = client.postJson(
                "/api/v1/auth/meal-records",
                encode(
                    MealRecordInput(
                        shopIds = listOf(shop.id),
                        eatenOn = "2026-12-24",
                        rate = 90.0,
                        rateShopIds = listOf(shop.id),
                        status = MealRecordStatus.DRAFT.value,
                        publicNote = "まだ下書き",
                        privateNote = "非公開下書き",
                    ),
                ),
                admin,
            ).body<MealRecord>()

            val uploadedImg = client.submitFormWithBinaryData(
                url = "/api/v1/auth/meal-records/${linkedDraft.id}/images",
                formData = formData {
                    append(
                        "file",
                        jpeg(BufferedImage(300, 200, BufferedImage.TYPE_INT_RGB)),
                        Headers.build {
                            append(HttpHeaders.ContentType, ContentType.Image.JPEG.toString())
                            append(HttpHeaders.ContentDisposition, """filename="draft.jpg"""")
                        },
                    )
                },
            ) {
                session(admin)
                header(HttpHeaders.Origin, PUBLIC_BASE_URL)
            }.let { res ->
                res.status shouldBe HttpStatusCode.OK
                res.body<MealRecordImage>()
            }

            // Local draft image URL is blocked for anonymous guests and readable by admin.
            val imgPath = uploadedImg.url.removePrefix(PUBLIC_BASE_URL)
            client.get(imgPath).status shouldBe HttpStatusCode.NotFound
            client.get(imgPath) { session(admin) }.status shouldBe HttpStatusCode.OK

            // A draft-only venue is hidden from public venue reads.
            val venueDraft = client.postJson(
                "/api/v1/auth/meal-records",
                encode(
                    MealRecordInput(
                        shopIds = emptyList(),
                        venueName = "非公開下書き催事",
                        status = MealRecordStatus.DRAFT.value,
                    ),
                ),
                admin,
            ).body<MealRecord>()
            client.get("/api/v1/venues/${venueDraft.venue!!.id}/meal-records").status shouldBe HttpStatusCode.NotFound
            client.get("/api/v1/venues/${venueDraft.venue.id}/meal-records") { session(admin) }.status shouldBe HttpStatusCode.OK

            // Admin sees all 3 drafts in /drafts; public endpoints see none
            val drafts = client.get("/api/v1/auth/meal-records/drafts") { session(admin) }
                .body<MealRecordsResponse>().mealRecords
            drafts shouldHaveSize 3

            client.get("/api/v1/meal-records").body<MealRecordsResponse>().mealRecords.shouldBeEmpty()
            client.get("/api/v1/shops/${shop.id}/meal-records").body<MealRecordsResponse>().mealRecords.shouldBeEmpty()
            client.get("/api/v1/meal-records/${linkedDraft.id}").status shouldBe HttpStatusCode.NotFound
            client.get("/api/v1/meal-records/${linkedDraft.id}") { session(admin) }.status shouldBe HttpStatusCode.OK
            client.get("/api/v1/og/meal-records/${linkedDraft.id}").status shouldBe HttpStatusCode.NotFound

            // Shop aggregates ignore drafts and representative selection rejects drafts
            val shopWhileDraft = client.get("/api/v1/shops").body<ShopsResponse>().shops.single { it.id == shop.id }
            shopWhileDraft.eaten shouldBe false
            shopWhileDraft.mealRecordCount shouldBe 0
            shopWhileDraft.rate shouldBe null
            shopWhileDraft.coverPhotoUrl shouldBe null

            client.putJson(
                "/api/v1/auth/shops/${shop.id}/representative-meal-record",
                encode(SetRepresentativeMealRecordRequest(mealRecordId = linkedDraft.id)),
                admin,
            ).status shouldBe HttpStatusCode.NotFound

            // Publishing the draft exposes it publicly and updates shop aggregates
            val published = client.putJson(
                "/api/v1/auth/meal-records/${linkedDraft.id}",
                encode(
                    MealRecordInput(
                        shopIds = listOf(shop.id),
                        eatenOn = "2026-12-24",
                        rate = 90.0,
                        rateShopIds = listOf(shop.id),
                        status = MealRecordStatus.PUBLISHED.value,
                        publicNote = "公開済みメモ",
                    ),
                ),
                admin,
            ).let { res ->
                res.status shouldBe HttpStatusCode.OK
                res.body<MealRecord>()
            }
            published.status shouldBe MealRecordStatus.PUBLISHED.value

            client.get("/api/v1/auth/meal-records/drafts") { session(admin) }
                .body<MealRecordsResponse>().mealRecords shouldHaveSize 2
            client.get("/api/v1/meal-records").body<MealRecordsResponse>().mealRecords shouldHaveSize 1
            client.get("/api/v1/meal-records/${linkedDraft.id}").status shouldBe HttpStatusCode.OK
            client.get("/api/v1/og/meal-records/${linkedDraft.id}").status shouldBe HttpStatusCode.OK

            val shopAfterPublish = client.get("/api/v1/shops").body<ShopsResponse>().shops.single { it.id == shop.id }
            shopAfterPublish.eaten shouldBe true
            shopAfterPublish.mealRecordCount shouldBe 1
            shopAfterPublish.rate shouldBe 90.0
            shopAfterPublish.coverPhotoUrl shouldNotBe null

            // Set as representative, then revert to draft -> representative is cleared
            client.putJson(
                "/api/v1/auth/shops/${shop.id}/representative-meal-record",
                encode(SetRepresentativeMealRecordRequest(mealRecordId = linkedDraft.id)),
                admin,
            ).status shouldBe HttpStatusCode.NoContent
            client.putJson(
                "/api/v1/auth/meal-records/${linkedDraft.id}",
                encode(
                    MealRecordInput(
                        shopIds = listOf(shop.id),
                        eatenOn = "2026-12-24",
                        status = MealRecordStatus.DRAFT.value,
                    ),
                ),
                admin,
            ).status shouldBe HttpStatusCode.OK

            val shopAfterRevert = client.get("/api/v1/shops").body<ShopsResponse>().shops.single { it.id == shop.id }
            shopAfterRevert.eaten shouldBe false
            shopAfterRevert.representativeMealRecordId shouldBe null
            shopAfterRevert.coverPhotoUrl shouldBe null
        }
}
