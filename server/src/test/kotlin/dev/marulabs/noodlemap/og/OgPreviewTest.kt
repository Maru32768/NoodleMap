package dev.marulabs.noodlemap.og

import dev.marulabs.noodlemap.PUBLIC_BASE_URL
import dev.marulabs.noodlemap.generated.models.CategorySlug
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.generated.models.Tag
import dev.marulabs.noodlemap.shops.ShopRecord
import io.kotest.matchers.shouldBe
import io.kotest.matchers.shouldNotBe
import java.time.LocalDate
import java.util.UUID
import org.junit.jupiter.api.Test

class OgPreviewTest {
    private val today = LocalDate.of(2026, 12, 17)
    private val shop = Shop(
        id = "0f8e5d0c-1111-4222-8333-444455556666", name = """麺屋 <葵> "塩&醤油" '${today}限定'""",
        lat = 35.0, lng = 139.0, address = "東京都新宿区西新宿1-1", openedAt = today.toString(),
        eaten = false, favorite = false, mealRecordCount = 0, category = CategorySlug.RAMEN,
        tags = listOf(Tag(id = "t1", label = "塩&醤油", slug = "shio-shoyu", color = "#8c2e21", sortOrder = 0)),
        links = emptyList(),
    )
    private val record = ShopRecord(shop, coverPhotoKey = null)

    @Test
    fun `the escaped fragment matches the Worker fixture on opening day`() {
        val fixture = checkNotNull(javaClass.getResource("/og/shop-meta.html")).readText().replace("\r\n", "\n")
        val preview = OgPreview(record, PUBLIC_BASE_URL, today)

        preview.metaHtml() shouldBe fixture
        preview.pageUrl shouldBe "$PUBLIC_BASE_URL/search?shop=${shop.id}"
        preview.imageUrl shouldBe "$PUBLIC_BASE_URL${preview.imagePath}"
        preview.imagePath shouldBe "/api/v1/og/shops/${shop.id}/${preview.hash}.png"
        preview.storageKey shouldBe "og/shops/${shop.id}/${preview.hash}.png"
    }

    @Test
    fun `the meal fragment escapes every public field exactly once for the Worker`() {
        val card = MealOgCard(
            id = UUID.fromString(shop.id),
            title = "麺屋 <葵> \"塩&醤油\"",
            menuSummary = "特製'塩'",
            eatenDateLabel = "2026年12月17日",
            rate = 90.0,
            venueName = "会場 & 別館",
            publicNoteExcerpt = "油 < 魚介 & \"出汁\" 🍜",
            coverPhotoKey = null,
        )
        val fixture = checkNotNull(javaClass.getResource("/og/meal-meta.html")).readText().replace("\r\n", "\n")
        MealOgPreview(card, PUBLIC_BASE_URL).metaHtml() shouldBe fixture
    }

    @Test
    fun `the same dated card determines the URL and storage key including the cover`() {
        val opening = OgPreview(record, PUBLIC_BASE_URL, today)
        val upcoming = OgPreview(record, PUBLIC_BASE_URL, today.minusDays(1))
        val photo = ShopRecord(shop, "meal-records/cover.jpg")
        val covered = OgPreview(photo, PUBLIC_BASE_URL, today)

        upcoming.hash shouldNotBe opening.hash
        covered.hash shouldBe OgCard.of(shop, photo.coverPhotoKey, today).hash()
        covered.hash shouldNotBe opening.hash
        for (preview in listOf(upcoming, opening, covered)) {
            val file = "${shop.id}/${preview.card.hash()}.png"
            preview.imageUrl shouldBe "$PUBLIC_BASE_URL/api/v1/og/shops/$file"
            preview.storageKey shouldBe "og/shops/$file"
        }
    }
}
