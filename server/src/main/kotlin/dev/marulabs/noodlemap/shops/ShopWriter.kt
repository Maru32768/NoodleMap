package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.db.NoodleMapDb
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.generated.models.ShopLinkInput
import java.util.UUID
import org.sqlite.SQLiteErrorCode
import org.sqlite.SQLiteException

internal class ShopWriter(private val db: NoodleMapDb) {
    fun <T> insert(command: CreateShopCommand, readAfterWrite: (UUID) -> T): T {
        val shopId = UUID.randomUUID()
        return db.transactionWithResult {
            rejectingDuplicatePlaceId {
                db.shopsQueries.insertShop(
                    shopId, command.name, command.nameKana, command.lat, command.lng, command.address,
                    command.openedAt, command.closedAt, command.googlePlaceId, command.category.value,
                    command.wishLevel?.value, command.publicNote,
                )
            }
            command.temporaryClosure?.let { db.shopsQueries.setTemporaryClosure(it.startsOn, it.reopensOn, shopId) }
            command.businessHours?.let { db.shopsQueries.setBusinessHours(BusinessHoursColumn.encode(it), shopId) }
            replaceShopTags(shopId, command.tagIds)
            replaceShopLinks(shopId, command.links)
            readAfterWrite(shopId)
        }
    }

    fun <T> update(shopId: UUID, command: UpdateShopCommand, readAfterWrite: () -> T): T =
        db.transactionWithResult {
            // A SELECT before the first write in a deferred WAL transaction risks SQLITE_BUSY_SNAPSHOT.
            val updated = rejectingDuplicatePlaceId {
                db.shopsQueries.updateShop(
                    command.name, command.nameKana.sqlText(), command.lat, command.lng, command.address,
                    command.openedAt, command.closedAt, command.googlePlaceId.sqlText(), command.category.value,
                    command.wishLevel.sqlText { it.value }, command.publicNote.sqlText(), shopId,
                ).value
            }
            if (updated == 0L) throw DomainException.NotFound()
            replaceShopTags(shopId, command.tagIds)
            command.links.ifChanged { replaceShopLinks(shopId, it.orEmpty()) }
            command.temporaryClosure.ifChanged {
                db.shopsQueries.setTemporaryClosure(it?.startsOn, it?.reopensOn, shopId)
            }
            command.businessHours.ifChanged {
                db.shopsQueries.setBusinessHours(BusinessHoursColumn.encode(it), shopId)
            }
            readAfterWrite()
        }

    private fun replaceShopLinks(shopId: UUID, links: List<ShopLinkInput>) {
        db.shopLinksQueries.deleteShopLinksByShopId(shopId)
        links.forEachIndexed { i, link ->
            db.shopLinksQueries.insertShopLink(UUID.randomUUID(), shopId, link.type.value, link.label, link.url, i.toLong())
        }
    }

    /** `google_place_id` is the only UNIQUE column on `shops`, so a UNIQUE violation there is a duplicate place id. */
    private inline fun <T> rejectingDuplicatePlaceId(write: () -> T): T {
        try {
            return write()
        } catch (e: SQLiteException) {
            if (e.resultCode == SQLiteErrorCode.SQLITE_CONSTRAINT_UNIQUE) throw DomainException.DuplicateGooglePlaceId()
            throw e
        }
    }

    private fun replaceShopTags(shopId: UUID, tagIds: List<String>) {
        val existing = db.tagsQueries.findAllTags().executeAsList().map { it.id }.toSet()
        val normalized = LinkedHashSet<UUID>()
        for (raw in tagIds) {
            val tagId = try {
                UUID.fromString(raw)
            } catch (_: IllegalArgumentException) {
                throw DomainException.InvalidShopTagIds()
            }
            if (tagId !in existing) throw DomainException.InvalidShopTagIds()
            normalized.add(tagId)
        }
        db.shopsTagsQueries.deleteShopTagsByShopId(shopId)
        normalized.forEach { db.shopsTagsQueries.insertShopTag(UUID.randomUUID(), shopId, it) }
    }
}

private fun FieldUpdate<String>.sqlText(): String? = sqlText { it }

private inline fun <T> FieldUpdate<T>.sqlText(encode: (T) -> String): String? = when (this) {
    FieldUpdate.Keep -> null
    FieldUpdate.Clear -> ""
    is FieldUpdate.Set -> encode(value)
}

private inline fun <T> FieldUpdate<T>.ifChanged(write: (T?) -> Unit) {
    when (this) {
        FieldUpdate.Keep -> Unit
        FieldUpdate.Clear -> write(null)
        is FieldUpdate.Set -> write(value)
    }
}
