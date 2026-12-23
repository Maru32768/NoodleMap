package dev.marulabs.noodlemap.shops

import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.response.respond
import dev.marulabs.noodlemap.auth.SessionService
import dev.marulabs.noodlemap.common.ShopDate
import dev.marulabs.noodlemap.db.NoodleMapDb
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthShopsController
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthShopsRateController
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthShopsRepresentativeMealRecordController
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthTagsController
import dev.marulabs.noodlemap.generated.controllers.ApiV1ShopsController
import dev.marulabs.noodlemap.generated.controllers.ApiV1TagsController
import dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall
import dev.marulabs.noodlemap.generated.models.AddShopRequest
import dev.marulabs.noodlemap.generated.models.CategorySlug
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.generated.models.ShopLink
import dev.marulabs.noodlemap.generated.models.ShopLinkType
import dev.marulabs.noodlemap.generated.models.SaveTagsRequest
import dev.marulabs.noodlemap.generated.models.SetRepresentativeMealRecordRequest
import dev.marulabs.noodlemap.generated.models.SetShopRateRequest
import dev.marulabs.noodlemap.generated.models.ShopsResponse
import dev.marulabs.noodlemap.generated.models.Tag
import dev.marulabs.noodlemap.generated.models.TagsResponse
import dev.marulabs.noodlemap.generated.models.TemporaryClosure
import dev.marulabs.noodlemap.generated.models.UpdateShopRequest
import dev.marulabs.noodlemap.mealrecords.MealRecordImageStore
import dev.marulabs.noodlemap.mealrecords.coverPhotoKeysByShop
import dev.marulabs.noodlemap.mealrecords.mealRecordCountsByShop
import java.util.UUID

/** A shop as the public list returns it, with the storage key of its 代表写真 (null when it has none). */
class ShopRecord(val shop: Shop, val coverPhotoKey: String?)

/** Shop and tag endpoints, ported from Go `shops/handler.go`. */
class ShopHandler(
    private val db: NoodleMapDb,
    private val sessions: SessionService,
    private val mealRecordImages: MealRecordImageStore,
) : ApiV1ShopsController, ApiV1TagsController, ApiV1AuthShopsController, ApiV1AuthTagsController,
    ApiV1AuthShopsRepresentativeMealRecordController, ApiV1AuthShopsRateController {

    private val writer = ShopWriter(db)

    // --- Public reads ---

    override suspend fun listShops(call: TypedApplicationCall<ShopsResponse>) {
        call.respondTyped(ShopsResponse(shops = loadShops().map { it.shop }))
    }

    override suspend fun listTags(call: TypedApplicationCall<TagsResponse>) {
        call.respondTyped(TagsResponse(tags = loadAllTags()))
    }

    // --- Admin writes ---

    override suspend fun setRepresentativeMealRecord(
        id: String,
        setRepresentativeMealRecordRequest: SetRepresentativeMealRecordRequest,
        call: ApplicationCall,
    ) {
        sessions.requireAdmin(call)
        val shopId = runCatching { UUID.fromString(id) }.getOrNull() ?: throw DomainException.InvalidRequest()
        val recordId = setRepresentativeMealRecordRequest.mealRecordId?.let {
            runCatching { UUID.fromString(it) }.getOrNull() ?: throw DomainException.InvalidRequest()
        }
        db.transaction {
            // Acquire SQLite's write lock before validation. A rejected selection rolls this deletion back.
            db.shopRepresentativeMealRecordsQueries.deleteRepresentativeMealRecord(shopId)
            if (!db.shopsQueries.shopExists(shopId).executeAsOne()) throw DomainException.NotFound()
            if (recordId != null) {
                if (!db.mealRecordShopsQueries.mealRecordShopExists(recordId, shopId).executeAsOne()) {
                    throw DomainException.NotFound()
                }
                db.shopRepresentativeMealRecordsQueries.setRepresentativeMealRecord(shopId, recordId)
            }
        }
        call.respond(HttpStatusCode.NoContent)
    }

    override suspend fun setShopRate(id: String, setShopRateRequest: SetShopRateRequest, call: ApplicationCall) {
        sessions.requireAdmin(call)
        val shopId = runCatching { UUID.fromString(id) }.getOrNull() ?: throw DomainException.InvalidRequest()
        val rate = setShopRateRequest.rate
        if (rate != null && rate !in 0.0..100.0) throw DomainException.InvalidRequest()
        if (db.shopsQueries.setShopRate(rate, shopId).value == 0L) throw DomainException.NotFound()
        call.respond(HttpStatusCode.NoContent)
    }

    override suspend fun saveTags(saveTagsRequest: SaveTagsRequest, call: TypedApplicationCall<TagsResponse>) {
        sessions.requireAdmin(call)

        val seenSlugs = HashSet<String>()
        for (t in saveTagsRequest.tags) {
            // Go bound id as uuid.UUID, so a malformed id failed BindJSON with a plain 400.
            if (t.id != null && runCatching { UUID.fromString(t.id) }.isFailure) throw DomainException.InvalidRequest()
            if (t.label.isBlank() || t.slug.isBlank() || t.color.isBlank()) throw DomainException.InvalidTagCommand()
            if (!seenSlugs.add(t.slug)) throw DomainException.DuplicateTagSlug()
        }

        db.transaction {
            val existing = db.tagsQueries.findAllTags().executeAsList()
            val keep = saveTagsRequest.tags.mapNotNull { it.id?.let(UUID::fromString) }.toSet()
            existing.filter { it.id !in keep }.forEach { db.tagsQueries.deleteTag(it.id) }

            for (t in saveTagsRequest.tags) {
                val category = t.category?.value
                if (t.id == null) {
                    db.tagsQueries.insertTag(UUID.randomUUID(), category, t.label, t.slug, t.color, t.sortOrder.toLong())
                } else {
                    db.tagsQueries.updateTag(category, t.label, t.slug, t.color, t.sortOrder.toLong(), UUID.fromString(t.id))
                }
            }
        }

        call.respondTyped(TagsResponse(tags = loadAllTags()))
    }

    override suspend fun addShop(addShopRequest: AddShopRequest, call: TypedApplicationCall<Shop>) {
        sessions.requireShopEditor(call)

        val command = CreateShopCommand(addShopRequest)
        val shopId = writer.insert(command)

        call.respondTyped(
            Shop(
                id = shopId.toString(), name = command.name, nameKana = command.nameKana, lat = command.lat, lng = command.lng,
                openedAt = command.openedAt, closedAt = command.closedAt,
                temporaryClosure = command.temporaryClosure, businessHours = command.businessHours,
                address = command.address, googlePlaceId = command.googlePlaceId,
                nearestStation = Stations.nearest(command.lat, command.lng),
                eaten = false, favorite = false, mealRecordCount = 0, wishLevel = command.wishLevel?.value,
                publicNote = command.publicNote, category = command.category,
                tags = tagsByShopIds(listOf(shopId))[shopId] ?: emptyList(),
                links = linksByShopIds(listOf(shopId))[shopId] ?: emptyList(),
            ),
        )
    }

    override suspend fun updateShop(id: String, updateShopRequest: UpdateShopRequest, call: ApplicationCall) {
        // Order mirrors Gin: auth (401) -> bad id (400) -> admin (403).
        val user = sessions.requireShopEditorUser(call)
        val shopId = try {
            UUID.fromString(id)
        } catch (_: IllegalArgumentException) {
            throw DomainException.InvalidRequest("invalid id")
        }
        if (!user.isAdmin) throw DomainException.PermissionDenied()

        writer.update(shopId, UpdateShopCommand(updateShopRequest))
        call.respond(HttpStatusCode.OK)
    }

    override suspend fun deleteShop(id: String, call: ApplicationCall) {
        // Same order as updateShop: auth (401) -> bad id (400) -> admin (403).
        val user = sessions.requireUser(call)
        val shopId = try {
            UUID.fromString(id)
        } catch (_: IllegalArgumentException) {
            throw DomainException.InvalidRequest("invalid id")
        }
        if (!user.isAdmin) throw DomainException.PermissionDenied()

        db.transaction {
            // The first statement writes, so the check below reads under the write lock (a SELECT before
            // the first write in a deferred WAL transaction can fail with SQLITE_BUSY_SNAPSHOT). An unknown
            // id deletes nothing; it is detected by rows affected.
            db.shopsTagsQueries.deleteShopTagsByShopId(shopId)
            // A shop with meal records is never deleted (GLOSSARY.md 店舗); throwing rolls the tag delete back.
            if (db.mealRecordsQueries.shopHasMealRecords(shopId).executeAsOne()) throw DomainException.ShopHasMealRecords()
            // Legacy shop_images rows have no ON DELETE CASCADE, so they go before the shop.
            db.shopImagesQueries.deleteShopImagesByShopId(shopId)
            db.shopLinksQueries.deleteShopLinksByShopId(shopId)
            if (db.shopsQueries.deleteShop(shopId).value == 0L) throw DomainException.NotFound()
        }

        call.respond(HttpStatusCode.NoContent)
    }

    /** One shop as the public list returns it, or null. */
    // shortcut: scans the whole (personal-log sized) list; add a by-id query if shops grow to many thousands.
    fun findShop(id: UUID): ShopRecord? = loadShops().firstOrNull { it.shop.id == id.toString() }

    // --- Helpers ---

    // The one place the お気に入り rule lives (GLOSSARY.md): the shop's お気に入り度 is 80 or more.
    private fun isFavorite(rate: Double?): Boolean = rate != null && rate >= 80.0

    private fun loadShops(): List<ShopRecord> {
        val rows = db.shopsQueries.findAllShops().executeAsList()
        val tagsByShop = tagsByShopIds(rows.map { it.id })
        val linksByShop = linksByShopIds(rows.map { it.id })
        val mealRecordCounts = mealRecordCountsByShop(db)
        val representatives = db.shopRepresentativeMealRecordsQueries.findAllRepresentativeMealRecords()
            .executeAsList().associate { it.shop_id to it.meal_record_id }
        val coversByShop = coverPhotoKeysByShop(db, representatives)
        return rows.map { r ->
            val mealRecordCount = mealRecordCounts[r.id] ?: 0
            val coverKey = coversByShop[r.id]
            val shop = Shop(
                id = r.id.toString(), name = r.name, nameKana = r.name_kana, lat = r.lat, lng = r.lng,
                openedAt = ShopDate.decode(r.opened_at), closedAt = ShopDate.decode(r.closed_at),
                temporaryClosure = r.temporary_closure_starts_on?.let {
                    TemporaryClosure(startsOn = it, reopensOn = r.temporary_closure_reopens_on)
                },
                businessHours = BusinessHoursColumn.decode(r.business_hours),
                address = r.address, googlePlaceId = r.google_place_id,
                nearestStation = Stations.nearest(r.lat, r.lng),
                eaten = mealRecordCount > 0, rate = r.rate, favorite = isFavorite(r.rate),
                mealRecordCount = mealRecordCount, wishLevel = r.wish_level, publicNote = r.public_note,
                category = CategorySlug.fromValue(r.category) ?: CategorySlug.RAMEN,
                tags = tagsByShop[r.id] ?: emptyList(),
                links = linksByShop[r.id] ?: emptyList(),
                coverPhotoUrl = coverKey?.let(mealRecordImages::publicUrl),
                representativeMealRecordId = representatives[r.id]?.toString(),
            )
            ShopRecord(shop, coverKey)
        }
    }

    private fun loadAllTags(): List<Tag> = db.tagsQueries.findAllTags().executeAsList().map {
        Tag(
            id = it.id.toString(), category = it.category?.let(CategorySlug::fromValue),
            label = it.label, slug = it.slug, color = it.color, sortOrder = it.sort_order.toInt(),
        )
    }

    private fun tagsByShopIds(ids: List<UUID>): Map<UUID, List<Tag>> {
        if (ids.isEmpty()) return emptyMap()
        return db.shopsTagsQueries.findTagsByShopIds(ids).executeAsList().groupBy(
            keySelector = { it.shop_id },
            valueTransform = {
                Tag(
                    id = it.id.toString(), category = it.category?.let(CategorySlug::fromValue),
                    label = it.label, slug = it.slug, color = it.color, sortOrder = it.sort_order.toInt(),
                )
            },
        )
    }

    private fun linksByShopIds(ids: List<UUID>): Map<UUID, List<ShopLink>> {
        if (ids.isEmpty()) return emptyMap()
        return db.shopLinksQueries.findShopLinksByShopIds(ids).executeAsList().groupBy(
            keySelector = { it.shop_id },
            valueTransform = { ShopLink(type = ShopLinkType.fromValue(it.type) ?: ShopLinkType.OTHER, label = it.label, url = it.url) },
        )
    }
}
