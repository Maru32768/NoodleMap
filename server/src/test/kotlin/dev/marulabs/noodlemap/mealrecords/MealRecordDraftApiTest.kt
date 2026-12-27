package dev.marulabs.noodlemap.mealrecords

import dev.marulabs.noodlemap.Config
import dev.marulabs.noodlemap.FakeS3
import dev.marulabs.noodlemap.PUBLIC_BASE_URL
import dev.marulabs.noodlemap.addShopRequest
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.encode
import dev.marulabs.noodlemap.errors.ErrorBody
import dev.marulabs.noodlemap.errors.ErrorType
import dev.marulabs.noodlemap.errors.FieldError
import dev.marulabs.noodlemap.errors.FieldErrorType
import dev.marulabs.noodlemap.generated.models.MealRecord
import dev.marulabs.noodlemap.generated.models.MealRecordDraft
import dev.marulabs.noodlemap.generated.models.MealRecordDraftInput
import dev.marulabs.noodlemap.generated.models.MealRecordDraftsResponse
import dev.marulabs.noodlemap.generated.models.MealRecordImage
import dev.marulabs.noodlemap.generated.models.MealRecordsResponse
import dev.marulabs.noodlemap.generated.models.MenuItemInput
import dev.marulabs.noodlemap.generated.models.ReorderMealRecordImagesRequest
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.generated.models.ShopsResponse
import dev.marulabs.noodlemap.generated.models.UpdateMealRecordImageRequest
import dev.marulabs.noodlemap.generated.models.VenuesResponse
import dev.marulabs.noodlemap.postJson
import dev.marulabs.noodlemap.putJson
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import io.kotest.matchers.collections.shouldBeEmpty
import io.kotest.matchers.collections.shouldContainExactly
import io.kotest.matchers.collections.shouldHaveSize
import io.kotest.matchers.shouldBe
import io.kotest.matchers.string.shouldContain
import io.kotest.matchers.string.shouldNotContain
import io.ktor.client.request.delete
import io.ktor.client.request.forms.formData
import io.ktor.client.request.forms.submitFormWithBinaryData
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import java.awt.Color
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.util.UUID
import javax.imageio.ImageIO
import org.junit.jupiter.api.Test

class MealRecordDraftApiTest {

    @Test
    fun `unreadable draft fields cannot be published or returned as empty arrays`() = testApp { t ->
        val admin = t.adminToken()
        val user = t.userToken()
        val base = "/api/v1/auth/meal-record-drafts"
        for ((shops, rates, menu) in listOf(
            Triple("[]", "[]", """[{"name":"private-input"}]"""),
            Triple("[]", "[]", """[{"name":"private-input","isLimited":false,"price":-1}]"""),
            Triple("[]", "[]", """[{"name":"  ","isLimited":true}]"""),
            Triple("""["bad-id"]""", "[]", "[]"),
            Triple("[]", "{}", "[]"),
            Triple("[]", """["${UUID.randomUUID()}"]""", "[]"),
        )) {
            val id = UUID.randomUUID()
            t.db.mealRecordDraftsQueries.insertDraft(
                id = id, shop_ids = shops, venue_name = "催事", eaten_on = null,
                menu_items = menu, rate = 80.0, rate_shop_ids = rates, public_note = null, private_note = "private-input",
            )
            val before = t.db.mealRecordDraftsQueries.findDraft(id).executeAsOne()
            client.post("$base/$id/publish") { session(user) }.status shouldBe HttpStatusCode.Forbidden
            for (response in listOf(
                client.post("$base/$id/publish") { session(admin) },
                client.get("$base/$id") { session(admin) },
                client.get(base) { session(admin) },
            )) {
                response.status shouldBe HttpStatusCode.InternalServerError
                val body = response.bodyAsText()
                body shouldContain "internal_error"
                body shouldNotContain "private-input"
            }
            t.db.mealRecordDraftsQueries.findDraft(id).executeAsOne() shouldBe before
            client.get("/api/v1/meal-records").body<MealRecordsResponse>().mealRecords.shouldBeEmpty()
            client.get("/api/v1/venues").body<VenuesResponse>().venues.shouldBeEmpty()
            t.db.mealRecordDraftsQueries.deleteDraft(id)
        }
    }

    private fun sampleJpegBytes(): ByteArray {
        val img = BufferedImage(40, 30, BufferedImage.TYPE_INT_RGB)
        val g = img.createGraphics()
        g.color = Color(0xb5, 0x4a, 0x3c)
        g.fillRect(0, 0, 40, 30)
        g.dispose()
        return ByteArrayOutputStream().also { ImageIO.write(img, "jpg", it) }.toByteArray()
    }

    @Test
    fun `draft image validation preserves the version and the last confirmed caption on rejection`() = testApp { t ->
        val admin = t.adminToken()
        val base = "/api/v1/auth/meal-record-drafts"
        val draft = client.postJson(base, encode(MealRecordDraftInput(shopIds = emptyList())), admin).body<MealRecordDraft>()
        val path = "$base/${draft.id}"
        fun version() = t.db.mealRecordDraftsQueries.findDraft(UUID.fromString(draft.id)).executeAsOne().version
        suspend fun upload(bytes: ByteArray) = client.submitFormWithBinaryData(
            url = "$path/images",
            formData = formData {
                append("file", bytes, Headers.build {
                    append(HttpHeaders.ContentType, "image/jpeg")
                    append(HttpHeaders.ContentDisposition, "filename=\"bowl.jpg\"")
                })
            },
        ) {
            session(admin)
            header(HttpHeaders.Origin, PUBLIC_BASE_URL)
        }

        val initial = version()
        val bytes = sampleJpegBytes()
        val wrongType = client.post("$path/images") {
            session(admin)
            header(HttpHeaders.Origin, PUBLIC_BASE_URL)
            header(HttpHeaders.ContentType, "image/jpeg")
            setBody(bytes)
        }
        wrongType.status shouldBe HttpStatusCode.BadRequest
        wrongType.body<ErrorBody>() shouldBe ErrorBody(
            ErrorType.INVALID_REQUEST, "multipart file required", listOf(FieldError("file", FieldErrorType.REQUIRED)),
        )
        val tooBig = upload(bytes.copyOf(MEAL_RECORD_IMAGE_MAX_BYTES.toInt() + 1024 * 1024))
        tooBig.status shouldBe HttpStatusCode.BadRequest
        tooBig.body<ErrorBody>() shouldBe ErrorBody(
            ErrorType.INVALID_REQUEST, "image larger than 15 MB", listOf(FieldError("file", FieldErrorType.TOO_LONG)),
        )
        version() shouldBe initial
        client.get(path) { session(admin) }.body<MealRecordDraft>().images.shouldBeEmpty()

        val image = upload(bytes).body<MealRecordImage>()
        suspend fun edit(caption: String) = client.putJson(
            "/api/v1/auth/meal-record-draft-images/${image.id}", encode(UpdateMealRecordImageRequest(caption)), admin,
        )
        val full = "🍜".repeat(100)
        edit("　$full ").body<MealRecordImage>().caption shouldBe full
        val saved = version()
        saved shouldBe initial + 2
        val tooLong = edit("${full}麺")
        tooLong.status shouldBe HttpStatusCode.BadRequest
        tooLong.body<ErrorBody>() shouldBe ErrorBody(
            ErrorType.INVALID_REQUEST, "caption too long", listOf(FieldError("caption", FieldErrorType.TOO_LONG)),
        )
        version() shouldBe saved
        client.get(path) { session(admin) }.body<MealRecordDraft>().images.single() shouldBe image.copy(caption = full)
        edit("　 ").body<MealRecordImage>().caption shouldBe null
        version() shouldBe saved + 1
    }

    @Test
    fun `drafts live in separate tables and private R2 bucket, stay hidden from public endpoints, and promote images on publish`() {
        val fakeS3 = FakeS3()
        val publicCfg = fakeS3.r2Config("public-images", "https://images.example")
        val publicR2 = R2MealRecordImageStore(publicCfg)
        val draftR2 = R2MealRecordDraftImageStore(
            Config.PrivateR2Config("private-draft-images", publicCfg.connection),
            PUBLIC_BASE_URL,
        )

        try {
            testApp(mealRecordImageStore = publicR2, mealRecordDraftImageStore = draftR2) { t ->
                val admin = t.adminToken()
                val user = t.userToken()
                val shop = client.postJson("/api/v1/auth/shops", encode(addShopRequest(placeId = "draft-shop-1")), admin)
                    .body<Shop>()

                // Admin-only auth checks.
                client.get("/api/v1/auth/meal-record-drafts").status shouldBe HttpStatusCode.Unauthorized
                client.get("/api/v1/auth/meal-record-drafts") { session(user) }.status shouldBe HttpStatusCode.Forbidden

                // Bare draft with neither shop nor venue succeeds, and cannot be published until it has one.
                val bareRes = client.postJson(
                    "/api/v1/auth/meal-record-drafts",
                    encode(
                        MealRecordDraftInput(
                            shopIds = emptyList(),
                            eatenOn = "2026-03-10",
                            privateNote = "あとで店名を入れる",
                        ),
                    ),
                    admin,
                )
                bareRes.status shouldBe HttpStatusCode.OK
                val bareDraft = bareRes.body<MealRecordDraft>()
                bareDraft.shops.shouldBeEmpty()
                client.post("/api/v1/auth/meal-record-drafts/${bareDraft.id}/publish") { session(admin) }
                    .status shouldBe HttpStatusCode.BadRequest

                // Create a fuller draft with shop, rate, rateShopIds, menu items, and a venue name.
                val draftRes = client.postJson(
                    "/api/v1/auth/meal-record-drafts",
                    encode(
                        MealRecordDraftInput(
                            shopIds = listOf(shop.id),
                            eatenOn = "2026-03-11",
                            menuItems = listOf(
                                MenuItemInput(name = "特製醤油", isLimited = false, price = 1200),
                                MenuItemInput(name = "味玉", isLimited = false, price = 150),
                            ),
                            rate = 95.0,
                            rateShopIds = listOf(shop.id),
                            venueName = "下書き限定の催事",
                            publicNote = "公開メモ下書き",
                            privateNote = "非公開メモ下書き",
                        ),
                    ),
                    admin,
                )
                draftRes.status shouldBe HttpStatusCode.OK
                val draft = draftRes.body<MealRecordDraft>()
                draft.totalPrice shouldBe 1350
                draft.rateShopIds shouldContainExactly listOf(shop.id)

                // Upload two private draft images into the separate private R2 bucket.
                suspend fun uploadDraftPhoto(): MealRecordImage {
                    val res = client.submitFormWithBinaryData(
                        url = "/api/v1/auth/meal-record-drafts/${draft.id}/images",
                        formData = formData {
                            append(
                                "file",
                                sampleJpegBytes(),
                                Headers.build {
                                    append(HttpHeaders.ContentType, "image/jpeg")
                                    append(HttpHeaders.ContentDisposition, "filename=\"bowl.jpg\"")
                                },
                            )
                        },
                    ) {
                        session(admin)
                        header(HttpHeaders.Origin, PUBLIC_BASE_URL)
                    }
                    res.status shouldBe HttpStatusCode.OK
                    return res.body()
                }

                val img1 = uploadDraftPhoto()
                val img2 = uploadDraftPhoto()
                img1.url shouldContain AUTH_DRAFT_IMAGES_PATH
                img1.thumbUrl!! shouldContain AUTH_DRAFT_IMAGES_PATH

                // Draft images live ONLY in the private bucket, never in the public bucket.
                fakeS3.objects.keys.any { it.startsWith("/private-draft-images/drafts/${draft.id}/") } shouldBe true
                fakeS3.objects.keys.any { it.startsWith("/public-images/") } shouldBe false

                // Draft image GET requires admin auth (401 guest, 403 non-admin, 200 admin with private Cache-Control).
                val imgPath = img1.url.removePrefix(PUBLIC_BASE_URL)
                client.get(imgPath).status shouldBe HttpStatusCode.Unauthorized
                client.get(imgPath) { session(user) }.status shouldBe HttpStatusCode.Forbidden
                val adminImgRes = client.get(imgPath) { session(admin) }
                adminImgRes.status shouldBe HttpStatusCode.OK
                adminImgRes.headers[HttpHeaders.CacheControl] shouldBe "private, no-store"

                // Caption update & reorder work on draft images.
                client.putJson(
                    "/api/v1/auth/meal-record-draft-images/${img1.id}",
                    encode(UpdateMealRecordImageRequest(caption = "スープ最高")),
                    admin,
                ).status shouldBe HttpStatusCode.OK
                client.putJson(
                    "/api/v1/auth/meal-record-drafts/${draft.id}/images/order",
                    encode(ReorderMealRecordImagesRequest(imageIds = listOf(img2.id, img1.id))),
                    admin,
                ).status shouldBe HttpStatusCode.OK

                // Legacy 00026 clients sending status="draft" to the published endpoint must be rejected (never silently published).
                client.postJson(
                    "/api/v1/auth/meal-records",
                    """{"shopIds":["${shop.id}"],"status":"draft","privateNote":"legacy draft"}""",
                    admin,
                ).status shouldBe HttpStatusCode.BadRequest

                // Public APIs (meal records, shops, venues, OGP, representative) see ZERO traces of drafts.
                client.get("/api/v1/meal-records").body<MealRecordsResponse>().mealRecords.shouldBeEmpty()
                client.get("/api/v1/shops/${shop.id}/meal-records").body<MealRecordsResponse>().mealRecords.shouldBeEmpty()
                client.get("/api/v1/venues").body<VenuesResponse>().venues.shouldBeEmpty()
                client.get("/api/v1/meal-records/${draft.id}").status shouldBe HttpStatusCode.NotFound
                client.get("/api/v1/og/meal-records/${draft.id}").status shouldBe HttpStatusCode.NotFound
                client.putJson(
                    "/api/v1/auth/shops/${shop.id}/representative-meal-record",
                    """{"mealRecordId":"${draft.id}"}""",
                    admin,
                ).status shouldBe HttpStatusCode.NotFound
                val shopBeforePublish = client.get("/api/v1/shops").body<ShopsResponse>()
                    .shops.single { it.id == shop.id }
                shopBeforePublish.eaten shouldBe false
                shopBeforePublish.mealRecordCount shouldBe 0
                shopBeforePublish.rate shouldBe null
                shopBeforePublish.coverPhotoUrl shouldBe null

                // Admin draft list shows both drafts.
                val drafts = client.get("/api/v1/auth/meal-record-drafts") { session(admin) }
                    .body<MealRecordDraftsResponse>().drafts
                drafts.map { it.id } shouldContainExactly listOf(draft.id, bareDraft.id)

                // Publish promotes draft to meal_records, copies images to public R2 in order, updates shop rate, and removes draft + private objects.
                val pubRes = client.post("/api/v1/auth/meal-record-drafts/${draft.id}/publish") { session(admin) }
                pubRes.status shouldBe HttpStatusCode.OK
                val published = pubRes.body<MealRecord>()
                published.totalPrice shouldBe 1350
                published.venue?.name shouldBe "下書き限定の催事"
                published.images shouldHaveSize 2
                published.images[0].caption shouldBe null
                published.images[1].caption shouldBe "スープ最高"
                published.images[0].url shouldContain "https://images.example/meal-records/${published.id}/"

                // Draft row and its private R2 objects are gone; public R2 now holds the promoted photos.
                client.get("/api/v1/auth/meal-record-drafts/${draft.id}") { session(admin) }
                    .status shouldBe HttpStatusCode.NotFound
                fakeS3.objects.keys.any { it.startsWith("/private-draft-images/drafts/${draft.id}/") } shouldBe false
                fakeS3.objects.keys.count { it.startsWith("/public-images/meal-records/${published.id}/") } shouldBe 4

                // Shop aggregates & OGP now reflect the published record and rateShopIds.
                client.get("/api/v1/og/meal-records/${published.id}").status shouldBe HttpStatusCode.OK
                val shopAfterPublish = client.get("/api/v1/shops").body<ShopsResponse>()
                    .shops.single { it.id == shop.id }
                shopAfterPublish.eaten shouldBe true
                shopAfterPublish.mealRecordCount shouldBe 1
                shopAfterPublish.rate shouldBe 95.0
                shopAfterPublish.coverPhotoUrl shouldContain "https://images.example/meal-records/${published.id}/"

                // Delete bare draft cleans it up.
                client.delete("/api/v1/auth/meal-record-drafts/${bareDraft.id}") { session(admin) }
                    .status shouldBe HttpStatusCode.NoContent
                client.get("/api/v1/auth/meal-record-drafts") { session(admin) }
                    .body<MealRecordDraftsResponse>().drafts.shouldBeEmpty()
            }
        } finally {
            draftR2.close()
            publicR2.close()
            fakeS3.stop()
        }
    }
}
