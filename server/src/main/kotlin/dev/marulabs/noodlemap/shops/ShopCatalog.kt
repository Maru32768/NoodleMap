package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.common.ShopDate
import dev.marulabs.noodlemap.db.NoodleMapDb
import dev.marulabs.noodlemap.generated.models.CategorySlug
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.generated.models.ShopLink
import dev.marulabs.noodlemap.generated.models.ShopLinkType
import dev.marulabs.noodlemap.generated.models.Tag
import dev.marulabs.noodlemap.generated.models.TemporaryClosure
import dev.marulabs.noodlemap.mealrecords.CoverPhotoKeys
import dev.marulabs.noodlemap.mealrecords.MealRecordImageStore
import dev.marulabs.noodlemap.mealrecords.coverPhotoKeyForShop
import dev.marulabs.noodlemap.mealrecords.coverPhotoKeysByShop
import dev.marulabs.noodlemap.mealrecords.mealRecordCountForShop
import dev.marulabs.noodlemap.mealrecords.mealRecordCountsByShop
import java.util.UUID

/** A shop as the public list returns it, with the storage keys of its 代表写真 (null when it has none). */
class ShopRecord(val shop: Shop, val coverPhotoKey: String?, val coverThumbKey: String? = null)

class ShopCatalog(
    private val db: NoodleMapDb,
    private val mealRecordImages: MealRecordImageStore,
) {
    fun list(): List<ShopRecord> {
        val rows = db.shopsQueries.findAllShops(::ShopRow).executeAsList()
        val ids = rows.map { it.id }
        val tagsByShop = tagsByShopIds(ids)
        val linksByShop = linksByShopIds(ids)
        val mealRecordCounts = mealRecordCountsByShop(db)
        val representatives = db.shopRepresentativeMealRecordsQueries.findAllRepresentativeMealRecords()
            .executeAsList().associate { it.shop_id to it.meal_record_id }
        val coversByShop = coverPhotoKeysByShop(db, representatives)
        return rows.map { row ->
            toShopRecord(
                row = row,
                tags = tagsByShop[row.id] ?: emptyList(),
                links = linksByShop[row.id] ?: emptyList(),
                mealRecordCount = mealRecordCounts[row.id] ?: 0,
                representativeId = representatives[row.id],
                coverKey = coversByShop[row.id],
            )
        }
    }

    fun find(id: UUID): ShopRecord? {
        val row = db.shopsQueries.findShopById(id, ::ShopRow).executeAsOneOrNull() ?: return null
        val tags = tagsByShopIds(listOf(id))[id] ?: emptyList()
        val links = linksByShopIds(listOf(id))[id] ?: emptyList()
        val mealRecordCount = mealRecordCountForShop(db, id)
        val representativeId = db.shopRepresentativeMealRecordsQueries.findRepresentativeMealRecordByShopId(id)
            .executeAsOneOrNull()
        val coverKey = coverPhotoKeyForShop(db, id, representativeId)
        return toShopRecord(
            row = row,
            tags = tags,
            links = links,
            mealRecordCount = mealRecordCount,
            representativeId = representativeId,
            coverKey = coverKey,
        )
    }

    // The one place the お気に入り rule lives (GLOSSARY.md): the shop's お気に入り度 is 80 or more.
    private fun isFavorite(rate: Double?): Boolean = rate != null && rate >= 80.0

    private class ShopRow(
        val id: UUID,
        val name: String,
        val nameKana: String?,
        val lat: Double,
        val lng: Double,
        val address: String,
        val openedAt: String?,
        val closedAt: String?,
        val googlePlaceId: String?,
        val category: String,
        val wishLevel: String?,
        val rate: Double?,
        val temporaryClosureStartsOn: String?,
        val temporaryClosureReopensOn: String?,
        val businessHours: String?,
        val publicNote: String?,
    )

    private fun toShopRecord(
        row: ShopRow,
        tags: List<Tag>,
        links: List<ShopLink>,
        mealRecordCount: Int,
        representativeId: UUID?,
        coverKey: CoverPhotoKeys?,
    ): ShopRecord {
        val shop = Shop(
            id = row.id.toString(),
            name = row.name,
            nameKana = row.nameKana,
            lat = row.lat,
            lng = row.lng,
            openedAt = ShopDate.decode(row.openedAt),
            closedAt = ShopDate.decode(row.closedAt),
            temporaryClosure = row.temporaryClosureStartsOn?.let {
                TemporaryClosure(startsOn = it, reopensOn = row.temporaryClosureReopensOn)
            },
            businessHours = BusinessHoursColumn.decode(row.businessHours),
            address = row.address,
            googlePlaceId = row.googlePlaceId,
            nearestStation = Stations.nearest(row.lat, row.lng),
            eaten = mealRecordCount > 0,
            rate = row.rate,
            favorite = isFavorite(row.rate),
            mealRecordCount = mealRecordCount,
            wishLevel = row.wishLevel,
            publicNote = row.publicNote,
            category = CategorySlug.fromValue(row.category) ?: CategorySlug.RAMEN,
            tags = tags,
            links = links,
            coverPhotoUrl = coverKey?.storageKey?.let(mealRecordImages::publicUrl),
            coverThumbUrl = coverKey?.thumbStorageKey?.let(mealRecordImages::publicUrl),
            representativeMealRecordId = representativeId?.toString(),
        )
        return ShopRecord(shop, coverKey?.storageKey, coverKey?.thumbStorageKey)
    }

    private fun tagsByShopIds(ids: List<UUID>): Map<UUID, List<Tag>> {
        if (ids.isEmpty()) return emptyMap()
        return db.shopsTagsQueries.findTagsByShopIds(ids).executeAsList().groupBy(
            keySelector = { it.shop_id },
            valueTransform = {
                Tag(
                    id = it.id.toString(),
                    category = it.category?.let(CategorySlug::fromValue),
                    label = it.label,
                    slug = it.slug,
                    color = it.color,
                    sortOrder = it.sort_order.toInt(),
                )
            },
        )
    }

    private fun linksByShopIds(ids: List<UUID>): Map<UUID, List<ShopLink>> {
        if (ids.isEmpty()) return emptyMap()
        // The declaration order of ShopLinkType (typespec/main.tsp) is the display order.
        return db.shopLinksQueries.findShopLinksByShopIds(ids).executeAsList().groupBy(
            keySelector = { it.shop_id },
            valueTransform = {
                ShopLink(type = ShopLinkType.fromValue(it.type) ?: ShopLinkType.OTHER, label = it.label, url = it.url)
            },
        ).mapValues { (_, links) -> links.sortedBy { it.type } }
    }
}
