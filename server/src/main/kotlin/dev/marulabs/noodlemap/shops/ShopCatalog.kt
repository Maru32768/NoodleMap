package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.common.ShopDate
import dev.marulabs.noodlemap.db.NoodleMapDb
import dev.marulabs.noodlemap.generated.models.CategorySlug
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.generated.models.ShopLink
import dev.marulabs.noodlemap.generated.models.ShopLinkType
import dev.marulabs.noodlemap.generated.models.Tag
import dev.marulabs.noodlemap.generated.models.TemporaryClosure
import dev.marulabs.noodlemap.mealrecords.MealRecordImageStore
import dev.marulabs.noodlemap.mealrecords.coverPhotoKeyForShop
import dev.marulabs.noodlemap.mealrecords.coverPhotoKeysByShop
import dev.marulabs.noodlemap.mealrecords.mealRecordCountForShop
import dev.marulabs.noodlemap.mealrecords.mealRecordCountsByShop
import java.util.UUID

/** A shop as the public list returns it, with the storage key of its 代表写真 (null when it has none). */
class ShopRecord(val shop: Shop, val coverPhotoKey: String?)

class ShopCatalog(
    private val db: NoodleMapDb,
    private val mealRecordImages: MealRecordImageStore,
) {
    fun list(): List<ShopRecord> {
        val rows = db.shopsQueries.findAllShops().executeAsList()
        val ids = rows.map { it.id }
        val tagsByShop = tagsByShopIds(ids)
        val linksByShop = linksByShopIds(ids)
        val mealRecordCounts = mealRecordCountsByShop(db)
        val representatives = db.shopRepresentativeMealRecordsQueries.findAllRepresentativeMealRecords()
            .executeAsList().associate { it.shop_id to it.meal_record_id }
        val coversByShop = coverPhotoKeysByShop(db, representatives)
        return rows.map { r ->
            toShopRecord(
                id = r.id,
                name = r.name,
                nameKana = r.name_kana,
                lat = r.lat,
                lng = r.lng,
                address = r.address,
                openedAt = r.opened_at,
                closedAt = r.closed_at,
                googlePlaceId = r.google_place_id,
                category = r.category,
                wishLevel = r.wish_level,
                rate = r.rate,
                temporaryClosureStartsOn = r.temporary_closure_starts_on,
                temporaryClosureReopensOn = r.temporary_closure_reopens_on,
                businessHours = r.business_hours,
                publicNote = r.public_note,
                tags = tagsByShop[r.id] ?: emptyList(),
                links = linksByShop[r.id] ?: emptyList(),
                mealRecordCount = mealRecordCounts[r.id] ?: 0,
                representativeId = representatives[r.id],
                coverKey = coversByShop[r.id],
            )
        }
    }

    fun find(id: UUID): ShopRecord? {
        val r = db.shopsQueries.findShopById(id).executeAsOneOrNull() ?: return null
        val tags = tagsByShopIds(listOf(id))[id] ?: emptyList()
        val links = linksByShopIds(listOf(id))[id] ?: emptyList()
        val mealRecordCount = mealRecordCountForShop(db, id)
        val representativeId = db.shopRepresentativeMealRecordsQueries.findRepresentativeMealRecordByShopId(id)
            .executeAsOneOrNull()
        val coverKey = coverPhotoKeyForShop(db, id, representativeId)
        return toShopRecord(
            id = r.id,
            name = r.name,
            nameKana = r.name_kana,
            lat = r.lat,
            lng = r.lng,
            address = r.address,
            openedAt = r.opened_at,
            closedAt = r.closed_at,
            googlePlaceId = r.google_place_id,
            category = r.category,
            wishLevel = r.wish_level,
            rate = r.rate,
            temporaryClosureStartsOn = r.temporary_closure_starts_on,
            temporaryClosureReopensOn = r.temporary_closure_reopens_on,
            businessHours = r.business_hours,
            publicNote = r.public_note,
            tags = tags,
            links = links,
            mealRecordCount = mealRecordCount,
            representativeId = representativeId,
            coverKey = coverKey,
        )
    }

    // The one place the お気に入り rule lives (GLOSSARY.md): the shop's お気に入り度 is 80 or more.
    private fun isFavorite(rate: Double?): Boolean = rate != null && rate >= 80.0

    private fun toShopRecord(
        id: UUID,
        name: String,
        nameKana: String?,
        lat: Double,
        lng: Double,
        address: String,
        openedAt: String?,
        closedAt: String?,
        googlePlaceId: String?,
        category: String,
        wishLevel: String?,
        rate: Double?,
        temporaryClosureStartsOn: String?,
        temporaryClosureReopensOn: String?,
        businessHours: String?,
        publicNote: String?,
        tags: List<Tag>,
        links: List<ShopLink>,
        mealRecordCount: Int,
        representativeId: UUID?,
        coverKey: String?,
    ): ShopRecord {
        val shop = Shop(
            id = id.toString(),
            name = name,
            nameKana = nameKana,
            lat = lat,
            lng = lng,
            openedAt = ShopDate.decode(openedAt),
            closedAt = ShopDate.decode(closedAt),
            temporaryClosure = temporaryClosureStartsOn?.let {
                TemporaryClosure(startsOn = it, reopensOn = temporaryClosureReopensOn)
            },
            businessHours = BusinessHoursColumn.decode(businessHours),
            address = address,
            googlePlaceId = googlePlaceId,
            nearestStation = Stations.nearest(lat, lng),
            eaten = mealRecordCount > 0,
            rate = rate,
            favorite = isFavorite(rate),
            mealRecordCount = mealRecordCount,
            wishLevel = wishLevel,
            publicNote = publicNote,
            category = CategorySlug.fromValue(category) ?: CategorySlug.RAMEN,
            tags = tags,
            links = links,
            coverPhotoUrl = coverKey?.let(mealRecordImages::publicUrl),
            representativeMealRecordId = representativeId?.toString(),
        )
        return ShopRecord(shop, coverKey)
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
        return db.shopLinksQueries.findShopLinksByShopIds(ids).executeAsList().groupBy(
            keySelector = { it.shop_id },
            valueTransform = {
                ShopLink(type = ShopLinkType.fromValue(it.type) ?: ShopLinkType.OTHER, label = it.label, url = it.url)
            },
        )
    }
}
