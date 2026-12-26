package dev.marulabs.noodlemap.shops

import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.response.respond
import dev.marulabs.noodlemap.auth.SessionService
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
import dev.marulabs.noodlemap.generated.models.SaveTagsRequest
import dev.marulabs.noodlemap.generated.models.SetRepresentativeMealRecordRequest
import dev.marulabs.noodlemap.generated.models.SetShopRateRequest
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.generated.models.ShopsResponse
import dev.marulabs.noodlemap.generated.models.Tag
import dev.marulabs.noodlemap.generated.models.TagsResponse
import dev.marulabs.noodlemap.generated.models.UpdateShopRequest
import java.util.UUID

class ShopHandler(
    private val db: NoodleMapDb,
    private val sessions: SessionService,
    private val catalog: ShopCatalog,
) : ApiV1ShopsController, ApiV1TagsController, ApiV1AuthShopsController, ApiV1AuthTagsController,
    ApiV1AuthShopsRepresentativeMealRecordController, ApiV1AuthShopsRateController {

    private val writer = ShopWriter(db)

    override suspend fun listShops(call: TypedApplicationCall<ShopsResponse>) {
        call.respondTyped(ShopsResponse(shops = catalog.list().map { it.shop }))
    }

    override suspend fun listTags(call: TypedApplicationCall<TagsResponse>) {
        call.respondTyped(TagsResponse(tags = loadAllTags()))
    }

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
        val keep = HashSet<UUID>()
        val tags = saveTagsRequest.tags.map { t ->
            val id = t.id?.let { raw ->
                val parsed = runCatching { UUID.fromString(raw) }.getOrNull() ?: throw DomainException.InvalidRequest()
                if (!raw.equals(parsed.toString(), ignoreCase = true) || !keep.add(parsed)) throw DomainException.InvalidRequest()
                parsed
            }
            if (t.label.isBlank() || t.slug.isBlank() || t.color.isBlank()) throw DomainException.InvalidTagCommand()
            if (!seenSlugs.add(t.slug)) throw DomainException.DuplicateTagSlug()
            t to id
        }

        db.transaction {
            // Acquire SQLite's write lock before inserts/updates to avoid SQLITE_BUSY_SNAPSHOT in a deferred WAL transaction.
            if (keep.isEmpty()) db.tagsQueries.deleteAllTags() else db.tagsQueries.deleteTagsNotIn(keep)

            // SQLite enforces UNIQUE(slug) row by row, even when the final set is a permutation.
            val current = db.tagsQueries.findAllTags().executeAsList().associate { it.id to it.slug }
            if (current.keys != keep) throw DomainException.InvalidRequest()
            val reserved = (current.values + seenSlugs).toMutableSet()
            for ((tag, id) in tags) {
                if (id == null) continue
                val old = current.getValue(id)
                if (old != tag.slug && old in seenSlugs) {
                    val temporary = generateSequence { UUID.randomUUID().toString() }.first { reserved.add(it) }
                    db.tagsQueries.updateTagSlug(temporary, id)
                }
            }

            for ((t, id) in tags) {
                val category = t.category?.value
                if (id == null) {
                    db.tagsQueries.insertTag(UUID.randomUUID(), category, t.label, t.slug, t.color, t.sortOrder.toLong())
                } else {
                    db.tagsQueries.updateTag(category, t.label, t.slug, t.color, t.sortOrder.toLong(), id)
                }
            }
        }

        call.respondTyped(TagsResponse(tags = loadAllTags()))
    }

    override suspend fun addShop(addShopRequest: AddShopRequest, call: TypedApplicationCall<Shop>) {
        sessions.requireShopEditor(call)

        val shop = writer.insert(CreateShopCommand(addShopRequest)) { shopId ->
            catalog.find(shopId)?.shop ?: error("inserted shop $shopId missing")
        }
        call.respondTyped(shop)
    }

    override suspend fun updateShop(id: String, updateShopRequest: UpdateShopRequest, call: TypedApplicationCall<Shop>) {
        // Order mirrors Gin: auth (401) -> bad id (400) -> admin (403).
        val user = sessions.requireShopEditorUser(call)
        val shopId = try {
            UUID.fromString(id)
        } catch (_: IllegalArgumentException) {
            throw DomainException.InvalidRequest("invalid id")
        }
        if (!user.isAdmin) throw DomainException.PermissionDenied()

        val shop = writer.update(shopId, UpdateShopCommand(updateShopRequest)) {
            catalog.find(shopId)?.shop ?: error("updated shop $shopId missing")
        }
        call.respondTyped(shop)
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

    private fun loadAllTags(): List<Tag> = db.tagsQueries.findAllTags().executeAsList().map {
        Tag(
            id = it.id.toString(), category = it.category?.let(CategorySlug::fromValue),
            label = it.label, slug = it.slug, color = it.color, sortOrder = it.sort_order.toInt(),
        )
    }
}
