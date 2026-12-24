package dev.marulabs.noodlemap.mealrecords

import dev.marulabs.noodlemap.auth.SessionService
import dev.marulabs.noodlemap.common.BitmapWorkGate
import dev.marulabs.noodlemap.common.JST
import dev.marulabs.noodlemap.common.retrySoon
import dev.marulabs.noodlemap.db.Meal_record_draft_images
import dev.marulabs.noodlemap.db.Meal_record_drafts
import dev.marulabs.noodlemap.db.NoodleMapDb
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.errors.FieldError
import dev.marulabs.noodlemap.errors.FieldErrorType
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthMealRecordDraftImagesController
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthMealRecordDraftsController
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthMealRecordDraftsImagesOrderController
import dev.marulabs.noodlemap.generated.controllers.ApiV1AuthMealRecordDraftsPublishController
import dev.marulabs.noodlemap.generated.controllers.TypedApplicationCall
import dev.marulabs.noodlemap.generated.models.MealRecord
import dev.marulabs.noodlemap.generated.models.MealRecordDraft
import dev.marulabs.noodlemap.generated.models.MealRecordDraftInput
import dev.marulabs.noodlemap.generated.models.MealRecordDraftsResponse
import dev.marulabs.noodlemap.generated.models.MealRecordImage
import dev.marulabs.noodlemap.generated.models.MealRecordImagesResponse
import dev.marulabs.noodlemap.generated.models.MealRecordInput
import dev.marulabs.noodlemap.generated.models.MealRecordShop
import dev.marulabs.noodlemap.generated.models.MenuItem
import dev.marulabs.noodlemap.generated.models.MenuItemInput
import dev.marulabs.noodlemap.generated.models.ReorderMealRecordImagesRequest
import dev.marulabs.noodlemap.generated.models.UpdateMealRecordImageRequest
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.server.application.ApplicationCall
import io.ktor.server.request.contentLength
import io.ktor.server.request.contentType
import io.ktor.server.request.header
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytes
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import java.net.URI
import java.time.LocalDate
import java.util.UUID
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.slf4j.LoggerFactory
import org.sqlite.SQLiteErrorCode
import org.sqlite.SQLiteException

private val DRAFT_ORDER = latestFirst<Meal_record_drafts>({ it.eaten_on }, { it.created_at }, { it.id })
private val draftJson = Json { ignoreUnknownKeys = true }
private val log = LoggerFactory.getLogger("MealRecordDrafts")
private val LOCAL_ORIGIN = Regex("""https?://(localhost|127\.0\.0\.1)(:\d{1,5})?""", RegexOption.IGNORE_CASE)
private const val CAPTION_MAX_LENGTH = 100
private const val MULTIPART_OVERHEAD_BYTES = 16L * 1024

/** Plain routes for private draft image upload and admin-authenticated serving. */
fun Route.mealRecordDraftImageRoutes(handler: MealRecordDraftHandler) {
    post("/api/v1/auth/meal-record-drafts/{draftId}/images") { handler.uploadImage(call) }
    get("$AUTH_DRAFT_IMAGES_PATH/{key...}") { handler.serveImage(call) }
}

private suspend fun deleteStoredDraftImages(store: MealRecordDraftImageStore, keys: List<String>) {
    for (key in keys) {
        try {
            store.delete(key)
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            log.warn("draft image object {} could not be deleted; it is left orphaned", key, e)
        }
    }
}

private fun Meal_record_draft_images.toApi(store: MealRecordDraftImageStore) = MealRecordImage(
    id = id.toString(),
    url = store.authUrl(storage_key),
    thumbUrl = thumb_storage_key?.let(store::authUrl),
    width = width.toInt(),
    height = height.toInt(),
    caption = caption,
)

private fun decodeUuidList(raw: String): List<UUID> =
    runCatching { draftJson.decodeFromString<List<String>>(raw) }.getOrDefault(emptyList())
        .mapNotNull { runCatching { UUID.fromString(it) }.getOrNull() }

private fun decodeMenuItems(raw: String): List<MenuItem> =
    runCatching { draftJson.decodeFromString<List<MenuItem>>(raw) }.getOrDefault(emptyList())

class MealRecordDraftHandler(
    private val db: NoodleMapDb,
    private val sessions: SessionService,
    private val draftImages: MealRecordDraftImageStore,
    private val publicImages: MealRecordImageStore,
    private val mealRecords: MealRecordHandler,
    private val bitmapWork: BitmapWorkGate,
    publicBaseUrl: String,
) : ApiV1AuthMealRecordDraftsController,
    ApiV1AuthMealRecordDraftsPublishController,
    ApiV1AuthMealRecordDraftsImagesOrderController,
    ApiV1AuthMealRecordDraftImagesController {

    private val siteOrigin = URI(publicBaseUrl).let { "${it.scheme}://${it.rawAuthority}" }
    private val localDevelopment = publicBaseUrl.startsWith("http://", ignoreCase = true)

    private fun originAllowed(origin: String?): Boolean = when {
        origin == null -> false
        origin.equals(siteOrigin, ignoreCase = true) -> true
        else -> localDevelopment && LOCAL_ORIGIN.matches(origin)
    }

    override suspend fun listMealRecordDrafts(call: TypedApplicationCall<MealRecordDraftsResponse>) {
        sessions.requireAdmin(call)
        val rows = db.mealRecordDraftsQueries.findAllDrafts().executeAsList().sortedWith(DRAFT_ORDER)
        call.respondTyped(MealRecordDraftsResponse(drafts = toApi(rows)))
    }

    override suspend fun getMealRecordDraft(draftId: String, call: TypedApplicationCall<MealRecordDraft>) {
        sessions.requireAdmin(call)
        val id = uuidOrNull(draftId) ?: throw DomainException.NotFound()
        val row = db.mealRecordDraftsQueries.findDraft(id).executeAsOneOrNull() ?: throw DomainException.NotFound()
        call.respondTyped(toApi(listOf(row)).single())
    }

    override suspend fun createMealRecordDraft(
        mealRecordDraftInput: MealRecordDraftInput,
        call: TypedApplicationCall<MealRecordDraft>,
    ) {
        sessions.requireAdmin(call)
        val v = normalizeDraftInput(mealRecordDraftInput, LocalDate.now(JST))
        verifyShopsExist(v.shopIds)
        val id = UUID.randomUUID()
        db.mealRecordDraftsQueries.insertDraft(
            id = id,
            shop_ids = draftJson.encodeToString(v.shopIds.map(UUID::toString)),
            venue_name = v.venueName,
            eaten_on = v.eatenOn,
            menu_items = draftJson.encodeToString(v.menuItems),
            rate = v.rate,
            rate_shop_ids = draftJson.encodeToString(v.rateShopIds.map(UUID::toString)),
            public_note = v.publicNote,
            private_note = v.privateNote,
        )
        call.respondTyped(toApi(listOf(db.mealRecordDraftsQueries.findDraft(id).executeAsOne())).single())
    }

    override suspend fun updateMealRecordDraft(
        draftId: String,
        mealRecordDraftInput: MealRecordDraftInput,
        call: TypedApplicationCall<MealRecordDraft>,
    ) {
        sessions.requireAdmin(call)
        val id = uuidOrNull(draftId) ?: throw DomainException.NotFound()
        val v = normalizeDraftInput(mealRecordDraftInput, LocalDate.now(JST))
        verifyShopsExist(v.shopIds)
        val updated = db.mealRecordDraftsQueries.updateDraft(
            shopIds = draftJson.encodeToString(v.shopIds.map(UUID::toString)),
            venueName = v.venueName,
            eatenOn = v.eatenOn,
            menuItems = draftJson.encodeToString(v.menuItems),
            rate = v.rate,
            rateShopIds = draftJson.encodeToString(v.rateShopIds.map(UUID::toString)),
            publicNote = v.publicNote,
            privateNote = v.privateNote,
            id = id,
        ).value
        if (updated == 0L) throw DomainException.NotFound()
        call.respondTyped(toApi(listOf(db.mealRecordDraftsQueries.findDraft(id).executeAsOne())).single())
    }

    override suspend fun deleteMealRecordDraft(draftId: String, call: ApplicationCall) {
        sessions.requireAdmin(call)
        val id = uuidOrNull(draftId) ?: throw DomainException.NotFound()
        val keys = db.transactionWithResult {
            val rows = db.mealRecordDraftImagesQueries.deleteDraftImagesByDraftId(id).executeAsList()
            if (db.mealRecordDraftsQueries.deleteDraft(id).value == 0L) throw DomainException.NotFound()
            rows.flatMap { listOfNotNull(it.storage_key, it.thumb_storage_key) }
        }
        deleteStoredDraftImages(draftImages, keys)
        call.respond(HttpStatusCode.NoContent)
    }

    override suspend fun publishMealRecordDraft(draftId: String, call: TypedApplicationCall<MealRecord>) {
        sessions.requireAdmin(call)
        val id = uuidOrNull(draftId) ?: throw DomainException.NotFound()
        val draft = db.mealRecordDraftsQueries.findDraft(id).executeAsOneOrNull() ?: throw DomainException.NotFound()
        val storedImages = db.mealRecordDraftImagesQueries.findDraftImagesByDraftIds(listOf(id)).executeAsList()

        val shopIds = decodeUuidList(draft.shop_ids)
        val rateShopIds = decodeUuidList(draft.rate_shop_ids)
        val menuItems = decodeMenuItems(draft.menu_items)
        val validated = normalizeMealRecord(
            MealRecordInput(
                shopIds = shopIds.map(UUID::toString),
                eatenOn = draft.eaten_on,
                menuItems = menuItems.map { MenuItemInput(name = it.name, isLimited = it.isLimited, price = it.price) },
                rate = draft.rate,
                rateShopIds = rateShopIds.map(UUID::toString),
                venueName = draft.venue_name,
                publicNote = draft.public_note,
                privateNote = draft.private_note,
            ),
            LocalDate.now(JST),
        )
        verifyShopsExist(validated.shopIds)
        if (storedImages.isNotEmpty() && (!publicImages.acceptsUploads || !draftImages.acceptsUploads)) {
            throw DomainException.MealRecordImagesStorageUnconfigured()
        }

        val expectedVersion = draft.version
        val mealRecordId = UUID.randomUUID()
        data class PromotedImage(
            val id: UUID,
            val key: String,
            val thumbKey: String?,
            val width: Long,
            val height: Long,
            val caption: String?,
        )

        val promoted = mutableListOf<PromotedImage>()
        val writtenPublicKeys = mutableListOf<String>()
        val draftKeysToDelete = try {
            // Copy private draft images to the public store before mutating SQLite; register each key before
            // putting so a timeout or cancellation mid-put still cleans up any written object.
            for (img in storedImages) {
                val origBytes = draftImages.readOrNull(img.storage_key)
                    ?: throw IllegalStateException("draft image object ${img.storage_key} is missing")
                val thumbBytes = img.thumb_storage_key?.let { key -> draftImages.readOrNull(key) }
                val newImageId = UUID.randomUUID()
                val newKey = mealRecordImageKey(mealRecordId, newImageId)
                val newThumbKey = thumbBytes?.let { mealRecordImageThumbKey(mealRecordId, newImageId) }
                writtenPublicKeys += newKey
                publicImages.put(newKey, origBytes)
                if (newThumbKey != null) {
                    writtenPublicKeys += newThumbKey
                    publicImages.put(newThumbKey, thumbBytes)
                }
                promoted += PromotedImage(
                    id = newImageId,
                    key = newKey,
                    thumbKey = newThumbKey,
                    width = img.width,
                    height = img.height,
                    caption = img.caption,
                )
            }

            db.transactionWithResult<List<String>> {
                // Guards against concurrent double-publish AND edits/image changes while R2 copies ran.
                val removedImageRows = db.mealRecordDraftImagesQueries.findDraftImagesByDraftIds(listOf(id)).executeAsList()
                if (db.mealRecordDraftsQueries.deleteDraftIfVersion(id = id, version = expectedVersion).value == 0L) {
                    if (db.mealRecordDraftsQueries.draftExists(id).executeAsOne()) {
                        throw DomainException.InvalidRequest("draft was modified while publishing; please retry")
                    }
                    throw DomainException.NotFound()
                }
                val venueId = validated.venueName?.let { name ->
                    db.venuesQueries.insertVenue(UUID.randomUUID(), name)
                    db.venuesQueries.findVenueByName(name).executeAsOne().id
                }
                db.mealRecordsQueries.insertMealRecord(
                    mealRecordId, venueId, validated.eatenOn, validated.rate, validated.publicNote, validated.privateNote,
                )
                validated.shopIds.forEachIndexed { i, shopId ->
                    db.mealRecordShopsQueries.insertMealRecordShop(mealRecordId, shopId, i.toLong())
                }
                validated.menuItems.forEachIndexed { i, item ->
                    db.mealRecordMenuItemsQueries.insertMealRecordMenuItem(
                        UUID.randomUUID(), mealRecordId, item.name, item.isLimited, item.price?.toLong(), i.toLong(),
                    )
                }
                promoted.forEach { img ->
                    db.mealRecordImagesQueries.appendMealRecordImage(
                        img.id, mealRecordId, img.key, img.thumbKey, img.width, img.height,
                    )
                    if (img.caption != null) {
                        db.mealRecordImagesQueries.updateMealRecordImageCaption(img.caption, img.id)
                    }
                }
                validated.rateShopIds.forEach { shopId ->
                    db.shopsQueries.setShopRate(validated.rate, shopId)
                }
                removedImageRows.flatMap { listOfNotNull(it.storage_key, it.thumb_storage_key) }
            }
        } catch (e: Exception) {
            withContext(NonCancellable) {
                deleteStoredMealRecordImages(publicImages, writtenPublicKeys)
            }
            if (e is SQLiteException && e.resultCode == SQLiteErrorCode.SQLITE_CONSTRAINT_FOREIGNKEY) {
                throw DomainException.NotFound()
            }
            throw e
        }

        // Outside the public-copy rollback catch: once SQLite commits, never delete committed public images.
        deleteStoredDraftImages(draftImages, draftKeysToDelete)
        call.respondTyped(mealRecords.loadPublishedMealRecord(mealRecordId, includePrivateNote = true))
    }

    suspend fun uploadImage(call: ApplicationCall) {
        sessions.requireAdmin(call)
        if (!originAllowed(call.request.header(HttpHeaders.Origin))) throw DomainException.PermissionDenied()
        if (!draftImages.acceptsUploads) throw DomainException.MealRecordImagesStorageUnconfigured()
        val draftId = uuidOrNull(call.parameters["draftId"]) ?: throw DomainException.NotFound()
        if (!db.mealRecordDraftsQueries.draftExists(draftId).executeAsOne()) throw DomainException.NotFound()
        if (db.mealRecordDraftImagesQueries.countDraftImages(draftId).executeAsOne() >= MEAL_RECORD_IMAGES_PER_MEAL_RECORD_MAX) {
            throw DomainException.MealRecordImageLimitReached()
        }
        val contentType = runCatching { call.request.contentType() }.getOrNull()
        if (contentType?.match(ContentType.MultiPart.FormData) != true) {
            throw DomainException.InvalidRequestWithFields("multipart file required", listOf(FieldError("file", FieldErrorType.REQUIRED)))
        }
        if ((call.request.contentLength() ?: 0) > MEAL_RECORD_IMAGE_MAX_BYTES + MULTIPART_OVERHEAD_BYTES) {
            throw DomainException.InvalidRequestWithFields("image larger than 15 MB", listOf(FieldError("file", FieldErrorType.TOO_LONG)))
        }

        val image = bitmapWork.withSlotOrNull {
            val bytes = receiveMealRecordImageFile(call)
            bitmapWork.exclusive {
                try {
                    processMealRecordImage(bytes)
                } catch (e: UnacceptableImage) {
                    throw DomainException.InvalidRequestWithFields("unsupported image", listOf(FieldError("file", e.type)))
                }
            }
        } ?: run {
            call.retrySoon()
            throw DomainException.MealRecordImageProcessingBusy()
        }

        val imageId = UUID.randomUUID()
        val key = draftImageKey(draftId, imageId)
        val thumbKey = draftImageThumbKey(draftId, imageId)
        try {
            draftImages.put(key, image.jpeg)
            draftImages.put(thumbKey, image.thumbJpeg)
            db.transaction {
                db.mealRecordDraftImagesQueries.appendDraftImage(
                    imageId, draftId, key, thumbKey, image.width.toLong(), image.height.toLong(),
                )
                if (db.mealRecordDraftImagesQueries.countDraftImages(draftId).executeAsOne() > MEAL_RECORD_IMAGES_PER_MEAL_RECORD_MAX) {
                    throw DomainException.MealRecordImageLimitReached()
                }
                db.mealRecordDraftsQueries.bumpDraftVersion(draftId)
            }
        } catch (e: Exception) {
            withContext(NonCancellable) {
                deleteStoredDraftImages(draftImages, listOf(key, thumbKey))
            }
            if (e is SQLiteException && e.resultCode == SQLiteErrorCode.SQLITE_CONSTRAINT_FOREIGNKEY) throw DomainException.NotFound()
            throw e
        }

        call.respond(
            MealRecordImage(
                id = imageId.toString(),
                url = draftImages.authUrl(key),
                thumbUrl = draftImages.authUrl(thumbKey),
                width = image.width,
                height = image.height,
            ),
        )
    }

    suspend fun serveImage(call: ApplicationCall) {
        sessions.requireAdmin(call)
        val key = call.parameters.getAll("key")?.joinToString("/") ?: throw DomainException.NotFound()
        val bytes = draftImages.readOrNull(key) ?: throw DomainException.NotFound()
        call.response.header(HttpHeaders.CacheControl, "private, no-store")
        call.respondBytes(bytes, ContentType.Image.JPEG)
    }

    override suspend fun reorderMealRecordDraftImages(
        draftId: String,
        reorderMealRecordImagesRequest: ReorderMealRecordImagesRequest,
        call: TypedApplicationCall<MealRecordImagesResponse>,
    ) {
        sessions.requireAdmin(call)
        val id = uuidOrNull(draftId) ?: throw DomainException.NotFound()
        if (reorderMealRecordImagesRequest.imageIds.size > MEAL_RECORD_IMAGES_PER_MEAL_RECORD_MAX) {
            throw DomainException.InvalidRequestWithFields("too many image ids", listOf(FieldError("imageIds", FieldErrorType.OUT_OF_RANGE)))
        }
        val imageIds = reorderMealRecordImagesRequest.imageIds.map {
            uuidOrNull(it) ?: throw DomainException.InvalidRequestWithFields("unknown image id", listOf(FieldError("imageIds", FieldErrorType.UNKNOWN)))
        }
        if (imageIds.toSet().size != imageIds.size) {
            throw DomainException.InvalidRequestWithFields("duplicate image id", listOf(FieldError("imageIds", FieldErrorType.DUPLICATE)))
        }
        db.transaction {
            val updated = imageIds.withIndex().sumOf { (i, imageId) ->
                db.mealRecordDraftImagesQueries.updateDraftImageSortOrder(i.toLong(), imageId, id).value
            }
            if (!db.mealRecordDraftsQueries.draftExists(id).executeAsOne()) throw DomainException.NotFound()
            if (updated != imageIds.size.toLong() || db.mealRecordDraftImagesQueries.countDraftImages(id).executeAsOne() != updated) {
                throw DomainException.InvalidRequestWithFields("image ids mismatch", listOf(FieldError("imageIds", FieldErrorType.UNKNOWN)))
            }
            db.mealRecordDraftsQueries.bumpDraftVersion(id)
        }
        val imgs = db.mealRecordDraftImagesQueries.findDraftImagesByDraftIds(listOf(id)).executeAsList().map { it.toApi(draftImages) }
        call.respondTyped(MealRecordImagesResponse(images = imgs))
    }

    override suspend fun updateMealRecordDraftImage(
        imageId: String,
        updateMealRecordImageRequest: UpdateMealRecordImageRequest,
        call: TypedApplicationCall<MealRecordImage>,
    ) {
        sessions.requireAdmin(call)
        val id = uuidOrNull(imageId) ?: throw DomainException.NotFound()
        val caption = updateMealRecordImageRequest.caption?.trim()?.takeIf { it.isNotEmpty() }
        if (caption != null && caption.codePointCount(0, caption.length) > CAPTION_MAX_LENGTH) {
            throw DomainException.InvalidRequestWithFields("caption too long", listOf(FieldError("caption", FieldErrorType.TOO_LONG)))
        }
        val row = db.transactionWithResult {
            if (db.mealRecordDraftImagesQueries.updateDraftImageCaption(caption, id).value == 0L) throw DomainException.NotFound()
            val updated = db.mealRecordDraftImagesQueries.findDraftImage(id).executeAsOneOrNull() ?: throw DomainException.NotFound()
            db.mealRecordDraftsQueries.bumpDraftVersion(updated.draft_id)
            updated
        }
        call.respondTyped(row.toApi(draftImages))
    }

    override suspend fun deleteMealRecordDraftImage(imageId: String, call: ApplicationCall) {
        sessions.requireAdmin(call)
        val id = uuidOrNull(imageId) ?: throw DomainException.NotFound()
        val keys = db.transactionWithResult {
            val existing = db.mealRecordDraftImagesQueries.findDraftImage(id).executeAsOneOrNull() ?: throw DomainException.NotFound()
            val row = db.mealRecordDraftImagesQueries.deleteDraftImage(id).executeAsOneOrNull() ?: throw DomainException.NotFound()
            db.mealRecordDraftsQueries.bumpDraftVersion(existing.draft_id)
            listOfNotNull(row.storage_key, row.thumb_storage_key)
        }
        deleteStoredDraftImages(draftImages, keys)
        call.respond(HttpStatusCode.NoContent)
    }

    private fun verifyShopsExist(shopIds: List<UUID>) {
        for (shopId in shopIds) {
            if (!db.shopsQueries.shopExists(shopId).executeAsOne()) throw DomainException.NotFound()
        }
    }

    private fun toApi(rows: List<Meal_record_drafts>): List<MealRecordDraft> {
        if (rows.isEmpty()) return emptyList()
        val draftIds = rows.map { it.id }
        val imagesByDraft = db.mealRecordDraftImagesQueries.findDraftImagesByDraftIds(draftIds).executeAsList()
            .groupBy(keySelector = { it.draft_id }, valueTransform = { it.toApi(draftImages) })
        val shopNameById = db.shopsQueries.findAllShops().executeAsList().associate { it.id to it.name }
        return rows.map { row ->
            val shopIds = decodeUuidList(row.shop_ids)
            val resolvedShops = shopIds.mapNotNull { sid -> shopNameById[sid]?.let { MealRecordShop(sid.toString(), it) } }
            val resolvedShopIdSet = resolvedShops.mapTo(HashSet()) { it.id }
            val rateShopIds = decodeUuidList(row.rate_shop_ids).map(UUID::toString).filter { it in resolvedShopIdSet }
            val items = decodeMenuItems(row.menu_items)
            MealRecordDraft(
                id = row.id.toString(),
                shops = resolvedShops,
                venueName = row.venue_name,
                eatenOn = row.eaten_on,
                menuItems = items,
                totalPrice = totalPrice(items),
                rate = row.rate,
                rateShopIds = rateShopIds,
                publicNote = row.public_note,
                privateNote = row.private_note,
                images = imagesByDraft[row.id].orEmpty(),
            )
        }
    }

    private fun uuidOrNull(raw: String?): UUID? = raw?.let { runCatching { UUID.fromString(it) }.getOrNull() }
}
