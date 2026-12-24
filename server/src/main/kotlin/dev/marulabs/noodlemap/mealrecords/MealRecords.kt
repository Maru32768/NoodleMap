package dev.marulabs.noodlemap.mealrecords

import dev.marulabs.noodlemap.db.NoodleMapDb
import java.util.UUID

/**
 * The one place the "latest meal record" order lives (GLOSSARY.md 食べた記録): newest meal record date first, a meal record
 * without a date counting as the oldest, then the most recently created (created_at has milliseconds),
 * then the id, so the order never depends on how rows were read.
 */
internal fun <T> latestFirst(eatenOn: (T) -> String?, createdAt: (T) -> String, id: (T) -> UUID): Comparator<T> =
    compareByDescending<T, String?>(nullsFirst(naturalOrder())) { eatenOn(it) }
        .thenByDescending { createdAt(it) }
        .thenByDescending { id(it).toString() }

/** Meal record counts of every shop with one, from one query; shops without one are absent. */
fun mealRecordCountsByShop(db: NoodleMapDb): Map<UUID, Int> =
    db.mealRecordsQueries.countMealRecordsByShop().executeAsList().associate { it.shop_id to it.meal_record_count.toInt() }

fun mealRecordCountForShop(db: NoodleMapDb, shopId: UUID): Int =
    db.mealRecordsQueries.countMealRecordsForShop(shopId).executeAsOne().toInt()

/** Storage keys of a shop's 代表写真 (full JPEG and optional 400 px thumbnail). */
data class CoverPhotoKeys(val storageKey: String, val thumbStorageKey: String?)

private class CoverRow(
    val mealRecordId: UUID,
    val eatenOn: String?,
    val createdAt: String,
    val storageKey: String,
    val thumbStorageKey: String?,
)

private val COVER_ORDER = latestFirst<CoverRow>({ it.eatenOn }, { it.createdAt }, { it.mealRecordId })

private fun selectCoverKeys(covers: List<CoverRow>, representative: UUID?): CoverPhotoKeys? =
    if (covers.isEmpty()) {
        null
    } else {
        val chosen = covers.find { it.mealRecordId == representative } ?: covers.minWith(COVER_ORDER)
        CoverPhotoKeys(chosen.storageKey, chosen.thumbStorageKey)
    }

/**
 * The selected record's first image, falling back to the latest record with images.
 */
fun coverPhotoKeysByShop(db: NoodleMapDb, representatives: Map<UUID, UUID>): Map<UUID, CoverPhotoKeys> =
    db.mealRecordImagesQueries.findAllMealRecordCovers().executeAsList()
        .groupBy(
            keySelector = { it.shop_id },
            valueTransform = { CoverRow(it.meal_record_id, it.eaten_on, it.created_at, it.storage_key, it.thumb_storage_key) },
        )
        .mapValues { (shopId, covers) -> selectCoverKeys(covers, representatives[shopId])!! }

fun coverPhotoKeyForShop(db: NoodleMapDb, shopId: UUID, representative: UUID?): CoverPhotoKeys? {
    val covers = db.mealRecordImagesQueries.findMealRecordCoversByShopId(shopId).executeAsList()
        .map { CoverRow(it.meal_record_id, it.eaten_on, it.created_at, it.storage_key, it.thumb_storage_key) }
    return selectCoverKeys(covers, representative)
}
