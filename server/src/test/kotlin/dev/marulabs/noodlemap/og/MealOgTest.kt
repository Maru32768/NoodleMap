package dev.marulabs.noodlemap.og

import dev.marulabs.noodlemap.PUBLIC_BASE_URL
import dev.marulabs.noodlemap.addShopRequest
import dev.marulabs.noodlemap.body
import dev.marulabs.noodlemap.encode
import dev.marulabs.noodlemap.generated.models.MealRecord
import dev.marulabs.noodlemap.generated.models.MealRecordInput
import dev.marulabs.noodlemap.generated.models.MenuItemInput
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.mealrecords.jpeg
import dev.marulabs.noodlemap.postJson
import dev.marulabs.noodlemap.session
import dev.marulabs.noodlemap.testApp
import io.kotest.matchers.shouldBe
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
import javax.imageio.ImageIO
import org.junit.jupiter.api.Test

class MealOgTest {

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
}
