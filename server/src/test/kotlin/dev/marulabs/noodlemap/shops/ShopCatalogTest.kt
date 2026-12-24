package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.addShopRequest
import dev.marulabs.noodlemap.generated.models.ShopLinkInput
import dev.marulabs.noodlemap.generated.models.ShopLinkType
import dev.marulabs.noodlemap.withTestDb
import io.kotest.matchers.shouldBe
import java.util.UUID
import org.junit.jupiter.api.Test

class ShopCatalogTest {

    @Test
    fun `find returns the same shop record as list including cover photo, representative, count, tags, links, and station`() = withTestDb { t ->
        val writer = ShopWriter(t.db)
        val shopId = writer.insert(
            CreateShopCommand(
                addShopRequest(tagIds = listOf(SHOYU, MISO)).copy(
                    lat = 35.6590,
                    lng = 139.6990,
                    links = listOf(ShopLinkInput(ShopLinkType.OFFICIAL, label = "公式", url = "https://shop.example/")),
                ),
            ),
        ) { it }
        val olderRecordId = UUID.randomUUID()
        val chosenRecordId = UUID.randomUUID()
        t.db.mealRecordsQueries.insertMealRecord(olderRecordId, null, "2026-10-01", 80.0, null, null, "published")
        t.db.mealRecordsQueries.insertMealRecord(chosenRecordId, null, "2026-09-01", 75.0, null, null, "published")
        t.db.mealRecordShopsQueries.insertMealRecordShop(olderRecordId, shopId, 0)
        t.db.mealRecordShopsQueries.insertMealRecordShop(chosenRecordId, shopId, 0)
        t.db.mealRecordImagesQueries.appendMealRecordImage(UUID.randomUUID(), olderRecordId, "covers/older.jpg", "covers/older-thumb.jpg", 800, 600)
        t.db.mealRecordImagesQueries.appendMealRecordImage(UUID.randomUUID(), chosenRecordId, "covers/chosen.jpg", "covers/chosen-thumb.jpg", 800, 600)
        t.db.shopRepresentativeMealRecordsQueries.setRepresentativeMealRecord(shopId, chosenRecordId)
        t.db.shopsQueries.setShopRate(85.0, shopId)

        val catalog = ShopCatalog(t.db, t.localMealRecordImages)
        val listed = catalog.list().single { it.shop.id == shopId.toString() }
        val found = catalog.find(shopId)!!

        found.shop shouldBe listed.shop
        found.coverPhotoKey shouldBe "covers/chosen.jpg"
        found.shop.representativeMealRecordId shouldBe chosenRecordId.toString()
        found.shop.mealRecordCount shouldBe 2
        found.shop.eaten shouldBe true
        found.shop.favorite shouldBe true
        found.shop.nearestStation?.name shouldBe "渋谷"
        found.shop.tags.map { it.id } shouldBe listOf(SHOYU, MISO)
        found.shop.links.map { it.url } shouldBe listOf("https://shop.example/")

        catalog.find(UUID.randomUUID()) shouldBe null
    }
}
