package dev.marulabs.noodlemap.og

import dev.marulabs.noodlemap.FakeS3
import dev.marulabs.noodlemap.PUBLIC_BASE_URL
import dev.marulabs.noodlemap.addShopRequest
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.encode
import dev.marulabs.noodlemap.generated.models.BusinessDay
import dev.marulabs.noodlemap.generated.models.BusinessDayHours
import dev.marulabs.noodlemap.generated.models.BusinessHoursInput
import dev.marulabs.noodlemap.generated.models.BusinessHoursKind
import dev.marulabs.noodlemap.generated.models.BusinessPeriod
import dev.marulabs.noodlemap.generated.models.CategorySlug
import dev.marulabs.noodlemap.generated.models.MealRecord
import dev.marulabs.noodlemap.generated.models.MealRecordInput
import dev.marulabs.noodlemap.generated.models.MenuItemInput
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.mealrecords.jpeg
import dev.marulabs.noodlemap.postJson
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import io.kotest.matchers.shouldBe
import io.kotest.matchers.shouldNotBe
import io.kotest.matchers.string.shouldContain
import io.kotest.matchers.string.shouldNotContain
import io.ktor.client.request.forms.formData
import io.ktor.client.request.forms.submitFormWithBinaryData
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readRawBytes
import io.ktor.http.ContentType
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.net.URLEncoder
import javax.imageio.ImageIO
import org.junit.jupiter.api.Test

class MealZineOgTest {

    @Test
    fun `single meal record API and OGP expose public details without leaking private notes`() = testApp { t ->
        val admin = t.adminToken()
        val shop = client.postJson(
            "/api/v1/auth/shops",
            encode(addShopRequest(placeId = "meal-og-shop").copy(name = "中華そば 試作軒")),
            admin,
        ).body<Shop>()
        val record = client.postJson(
            "/api/v1/auth/meal-records",
            encode(
                MealRecordInput(
                    shopIds = listOf(shop.id),
                    eatenOn = "2026-12-20",
                    menuItems = listOf(MenuItemInput(name = "特製醤油らぁ麺", isLimited = false, price = 1200)),
                    rate = 90.0,
                    rateShopIds = listOf(shop.id),
                    publicNote = "澄んだ鶏出汁が最高",
                    privateNote = "絶対秘密の自分用メモ",
                ),
            ),
            admin,
        ).body<MealRecord>()

        // Upload a cover photo so the meal OGP renders the photo layout.
        val upload = client.submitFormWithBinaryData(
            url = "/api/v1/auth/meal-records/${record.id}/images",
            formData = formData {
                append(
                    "file",
                    jpeg(BufferedImage(400, 300, BufferedImage.TYPE_INT_RGB)),
                    Headers.build {
                        append(HttpHeaders.ContentType, ContentType.Image.JPEG.toString())
                        append(HttpHeaders.ContentDisposition, """filename="bowl.jpg"""")
                    },
                )
            },
        ) {
            session(admin)
            header(HttpHeaders.Origin, PUBLIC_BASE_URL)
        }
        upload.status shouldBe HttpStatusCode.OK

        // Guest API fetch strips privateNote; admin fetch keeps it.
        val guestRes = client.get("/api/v1/meal-records/${record.id}")
        guestRes.status shouldBe HttpStatusCode.OK
        val guestRecord = guestRes.body<MealRecord>()
        guestRecord.id shouldBe record.id
        guestRecord.publicNote shouldBe "澄んだ鶏出汁が最高"
        guestRecord.privateNote shouldBe null

        val adminRes = client.get("/api/v1/meal-records/${record.id}") { session(admin) }
        adminRes.status shouldBe HttpStatusCode.OK
        adminRes.body<MealRecord>().privateNote shouldBe "絶対秘密の自分用メモ"

        // OGP metadata and 1200x630 PNG render cleanly without leaking privateNote.
        val metaRes = client.get("/api/v1/og/meal-records/${record.id}")
        metaRes.status shouldBe HttpStatusCode.OK
        val html = metaRes.bodyAsText()
        html shouldContain "中華そば 試作軒 - 特製醤油らぁ麺"
        html shouldContain "推し90"
        html shouldContain "澄んだ鶏出汁が最高"
        html shouldNotContain "絶対秘密の自分用メモ"
        html shouldContain "$PUBLIC_BASE_URL/meal-records/${record.id}"

        val imagePath = Regex("""og:image" content="([^"]+)"""").find(html)!!.groupValues[1]
            .removePrefix(PUBLIC_BASE_URL)
        val pngRes = client.get(imagePath)
        pngRes.status shouldBe HttpStatusCode.OK
        val decoded = ImageIO.read(ByteArrayInputStream(pngRes.readRawBytes()))
        decoded.width shouldBe OG_WIDTH
        decoded.height shouldBe OG_HEIGHT
    }

    @Test
    fun `live zine OGP filters shops by query params and renders a 4-split bowl collage`() = testApp { t ->
        val admin = t.adminToken()
        repeat(4) { i ->
            val shop = client.postJson(
                "/api/v1/auth/shops",
                encode(
                    addShopRequest(placeId = "zine-$i").copy(
                        name = "新宿うどん$i",
                        category = CategorySlug.UDON,
                        lat = 35.69 + i * 0.001,
                        lng = 139.70 + i * 0.001,
                    ),
                ),
                admin,
            ).body<Shop>()
            val rec = client.postJson(
                "/api/v1/auth/meal-records",
                encode(
                    MealRecordInput(
                        shopIds = listOf(shop.id),
                        eatenOn = "2026-12-2$i",
                        rate = 85.0 + i,
                        rateShopIds = listOf(shop.id),
                    ),
                ),
                admin,
            ).body<MealRecord>()
            client.submitFormWithBinaryData(
                url = "/api/v1/auth/meal-records/${rec.id}/images",
                formData = formData {
                    append(
                        "file",
                        jpeg(BufferedImage(320, 320, BufferedImage.TYPE_INT_RGB)),
                        Headers.build {
                            append(HttpHeaders.ContentType, ContentType.Image.JPEG.toString())
                            append(HttpHeaders.ContentDisposition, """filename="u$i.jpg"""")
                        },
                    )
                },
            ) {
                session(admin)
                header(HttpHeaders.Origin, PUBLIC_BASE_URL)
            }.status shouldBe HttpStatusCode.OK
        }
        // Add a ramen shop that should be filtered out by cat=udon.
        client.postJson(
            "/api/v1/auth/shops",
            encode(addShopRequest(placeId = "zine-ramen").copy(name = "除外ラーメン", category = CategorySlug.RAMEN)),
            admin,
        ).status shouldBe HttpStatusCode.OK

        val encodedTitle = URLEncoder.encode("新宿の推しうどん特集", Charsets.UTF_8)
        val encodedNote = URLEncoder.encode("もちもち手打ち麺4選", Charsets.UTF_8)
        val metaRes = client.get("/api/v1/og/zine?zine=1&title=$encodedTitle&note=$encodedNote&cat=udon&fav=80")
        metaRes.status shouldBe HttpStatusCode.OK
        val html = metaRes.bodyAsText()
        html shouldContain "新宿の推しうどん特集"
        html shouldContain "4軒収録"
        html shouldContain "もちもち手打ち麺4選"
        html shouldNotContain "除外ラーメン"

        val imagePath = Regex("""og:image" content="([^"]+)"""").find(html)!!.groupValues[1]
            .replace("&amp;", "&")
            .removePrefix(PUBLIC_BASE_URL)
        val pngRes = client.get(imagePath)
        pngRes.status shouldBe HttpStatusCode.OK
        val decoded = ImageIO.read(ByteArrayInputStream(pngRes.readRawBytes()))
        decoded.width shouldBe OG_WIDTH
        decoded.height shouldBe OG_HEIGHT
    }

    @Test
    fun `zine hash includes rendered subtitle and never writes unauthenticated zine images to R2`() {
        val cardA = ZineOgCard(
            title = "麺特集",
            note = null,
            shopCount = 2,
            photoKeys = emptyList(),
            topShopNames = listOf("麺屋A", "麺屋B"),
        )
        val cardB = cardA.copy(topShopNames = listOf("麺屋C", "麺屋D"))
        cardA.hash() shouldNotBe cardB.hash()

        val s3 = FakeS3()
        val ogStore = R2OgImageStore(s3.r2Config("og", "https://og.example"))
        try {
            testApp(ogStore = ogStore) { t ->
                val admin = t.adminToken()
                // 24h open shop with katakana name; matched by hiragana query and open=now.
                val allDays = listOf(
                    BusinessDay.MON,
                    BusinessDay.TUE,
                    BusinessDay.WED,
                    BusinessDay.THU,
                    BusinessDay.FRI,
                    BusinessDay.SAT,
                    BusinessDay.SUN,
                ).map { day ->
                    BusinessDayHours(
                        day = day,
                        periods = listOf(BusinessPeriod(opensAt = "00:00", closesAt = "24:00")),
                    )
                }
                client.postJson(
                    "/api/v1/auth/shops",
                    encode(
                        addShopRequest(placeId = "zine-open-shop").copy(
                            name = "テストラーメン",
                            businessHours = BusinessHoursInput(kind = BusinessHoursKind.WEEKLY, days = allDays),
                        ),
                    ),
                    admin,
                ).status shouldBe HttpStatusCode.OK
                // Unknown hours shop must be excluded when open=now is set.
                client.postJson(
                    "/api/v1/auth/shops",
                    encode(
                        addShopRequest(placeId = "zine-unknown-shop").copy(
                            name = "テストラーメン不明",
                            businessHours = null,
                        ),
                    ),
                    admin,
                ).status shouldBe HttpStatusCode.OK

                val q = URLEncoder.encode("てすとらーめん", Charsets.UTF_8)
                val title = URLEncoder.encode("営業中テスト", Charsets.UTF_8)
                val metaRes = client.get("/api/v1/og/zine?zine=1&title=$title&q=$q&open=now")
                metaRes.status shouldBe HttpStatusCode.OK
                val html = metaRes.bodyAsText()
                html shouldContain "1軒収録"
                html shouldContain "テストラーメン"
                html shouldNotContain "テストラーメン不明"

                val imagePath = Regex("""og:image" content="([^"]+)"""").find(html)!!.groupValues[1]
                    .replace("&amp;", "&")
                    .removePrefix(PUBLIC_BASE_URL)
                val pngRes = client.get(imagePath)
                pngRes.status shouldBe HttpStatusCode.OK
                s3.requests.any { it.startsWith("PUT /og/zine/") } shouldBe false
            }
        } finally {
            ogStore.close()
            s3.stop()
        }
    }
}
