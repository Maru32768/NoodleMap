package dev.marulabs.noodlemap.og

import dev.marulabs.noodlemap.common.BitmapWorkGate
import dev.marulabs.noodlemap.common.JST
import dev.marulabs.noodlemap.common.retrySoon
import dev.marulabs.noodlemap.db.NoodleMapDb
import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.shops.ShopCatalog
import dev.marulabs.noodlemap.mealrecords.MealRecordImageStore
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.http.withCharset
import io.ktor.server.application.ApplicationCall
import io.ktor.server.response.header
import io.ktor.server.response.respond
import io.ktor.server.response.respondBytes
import io.ktor.server.response.respondRedirect
import io.ktor.server.response.respondText
import io.ktor.server.routing.Route
import io.ktor.server.routing.get
import io.ktor.server.routing.head
import java.time.LocalDate
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.cancellation.CancellationException
import kotlin.time.Duration
import kotlin.time.Duration.Companion.minutes
import kotlin.time.Duration.Companion.seconds
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeout
import org.slf4j.LoggerFactory

private const val IMMUTABLE = "public, max-age=31536000, immutable"
private const val ZINE_CACHE_CONTROL = "public, max-age=3600"
private const val MAX_ZINE_CACHE = 32

private val log = LoggerFactory.getLogger("Og")

fun Route.ogRoutes(og: OgHandler) {
    get("$OG_SHOPS_PATH{id}") { og.meta(call) }
    get("$OG_SHOPS_PATH{id}/{hash}.png") { og.image(call, head = false) }
    head("$OG_SHOPS_PATH{id}/{hash}.png") { og.image(call, head = true) }
    get("$OG_MEAL_RECORDS_PATH{id}") { og.mealMeta(call) }
    get("$OG_MEAL_RECORDS_PATH{id}/{hash}.png") { og.mealImage(call, head = false) }
    head("$OG_MEAL_RECORDS_PATH{id}/{hash}.png") { og.mealImage(call, head = true) }
    get(OG_ZINE_PATH) { og.zineMeta(call) }
    get("$OG_ZINE_PATH/{hash}.png") { og.zineImage(call, head = false) }
    head("$OG_ZINE_PATH/{hash}.png") { og.zineImage(call, head = true) }
}

/** The headers of a GET response without its body, for HEAD (crawlers probe with it). */
private class HeadOnly(override val contentType: ContentType) : OutgoingContent.NoContent()

/**
 * A rendered image. [fallback]: the card has a 代表写真 that would not decode, so the text card was drawn
 * instead; it is served uncached and never stored under the photo card's hash.
 */
private class Rendered(val png: ByteArray, val fallback: Boolean)

/** A rendered image and whether it is now in the store. */
private class Produced(val rendered: Rendered, val stored: Boolean)

/**
 * A card whose 代表写真 failed recently, until [until] (epoch millis): [fallback] is the text card drawn for a
 * cover that would not decode; null means the cover could not be read, which answers 503.
 */
private class CoverFailure(val fallback: ByteArray?, val until: Long)

private val COVER_READ_TIMEOUT = 5.seconds
private const val MAX_COVER_FAILURES = 64

/** A shop's OGP tags, which the edge Worker (`edge/og-worker.js`) puts into `/search?shop=`, and the image they point at. Public, no auth. */
class OgHandler(
    private val db: NoodleMapDb,
    private val shops: ShopCatalog,
    private val publicBaseUrl: String,
    /** Null renders the image on every request (local dev, tests). */
    private val store: R2OgImageStore?,
    /** Where the 代表写真 drawn behind the card is read from, by storage key (never over HTTP). */
    private val mealRecordImages: MealRecordImageStore,
    /** Shared with mealRecord image processing; a full gate answers 503, bounding unauthenticated render work. */
    private val bitmapWork: BitmapWorkGate,
    /** How long a cover that failed to read or decode is not tried again. */
    private val coverFailureTtl: Duration = 5.minutes,
) {
    private val inFlight = ConcurrentHashMap<String, CompletableDeferred<Produced?>>()

    // By image key; small and cleared when full, like R2OgImageStore's known keys.
    private val coverFailures = ConcurrentHashMap<String, CoverFailure>()

    // Zine OGP URLs carry arbitrary title/note params, so cache rendered PNGs in bounded memory
    // instead of persisting unbounded objects to R2.
    private val zineCacheLock = Any()
    private val zineCache = object : LinkedHashMap<String, ByteArray>(MAX_ZINE_CACHE, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ByteArray>): Boolean =
            size > MAX_ZINE_CACHE
    }

    /** The `<head>` tags for the shop's page on the search page, as an HTML fragment. */
    suspend fun meta(call: ApplicationCall) {
        call.respondText(preview(call).metaHtml(), ContentType.Text.Html.withCharset(Charsets.UTF_8))
    }

    /** HEAD never renders: it redirects to a stored image or answers with the headers a render would get. */
    suspend fun image(call: ApplicationCall, head: Boolean) {
        val preview = preview(call)
        serveOgImage(call, head, preview.hash, preview.imagePath, preview.storageKey) {
            produceOnce(preview.storageKey, preview.card)
        }
    }

    suspend fun mealMeta(call: ApplicationCall) {
        call.respondText(mealPreview(call).metaHtml(), ContentType.Text.Html.withCharset(Charsets.UTF_8))
    }

    suspend fun mealImage(call: ApplicationCall, head: Boolean) {
        val preview = mealPreview(call)
        serveOgImage(call, head, preview.hash, preview.imagePath, preview.storageKey) {
            produceSingleCover(preview.storageKey, preview.card.coverPhotoKey) { cover ->
                renderMealOgImage(preview.card, cover)
            }
        }
    }

    suspend fun zineMeta(call: ApplicationCall) {
        call.respondText(zinePreview(call).metaHtml(), ContentType.Text.Html.withCharset(Charsets.UTF_8))
    }

    suspend fun zineImage(call: ApplicationCall, head: Boolean) {
        val preview = zinePreview(call)
        if (call.parameters["hash"] != preview.hash) return call.respondRedirect(preview.imagePath)

        val cached = synchronized(zineCacheLock) { zineCache[preview.cacheKey] }
        if (cached != null) {
            call.response.header(HttpHeaders.CacheControl, ZINE_CACHE_CONTROL)
            if (head) return call.respond(HeadOnly(ContentType.Image.PNG))
            return call.respondBytes(cached, ContentType.Image.PNG)
        }
        if (head) {
            call.response.header(HttpHeaders.CacheControl, ZINE_CACHE_CONTROL)
            return call.respond(HeadOnly(ContentType.Image.PNG))
        }

        val produced = deduplicateInFlight(preview.cacheKey) {
            produceZineOnce(preview.cacheKey, preview.card)
        } ?: run {
            call.retrySoon()
            return call.respond(HttpStatusCode.ServiceUnavailable)
        }
        if (!produced.rendered.fallback) {
            synchronized(zineCacheLock) { zineCache[preview.cacheKey] = produced.rendered.png }
            call.response.header(HttpHeaders.CacheControl, ZINE_CACHE_CONTROL)
        }
        call.respondBytes(produced.rendered.png, ContentType.Image.PNG)
    }

    private suspend fun serveOgImage(
        call: ApplicationCall,
        head: Boolean,
        expectedHash: String,
        canonicalImagePath: String,
        key: String,
        produceWork: suspend () -> Produced?,
    ) {
        if (call.parameters["hash"] != expectedHash) return call.respondRedirect(canonicalImagePath)

        if (store != null && storageOrNull("lookup") { store.exists(key) } == true) {
            return call.respondRedirect(store.publicUrl(key))
        }
        if (head) {
            call.response.header(HttpHeaders.CacheControl, IMMUTABLE)
            return call.respond(HeadOnly(ContentType.Image.PNG))
        }

        val produced = deduplicateInFlight(key, produceWork) ?: run {
            call.retrySoon()
            return call.respond(HttpStatusCode.ServiceUnavailable)
        }
        if (store != null && produced.stored) return call.respondRedirect(store.publicUrl(key))

        // A fallback keeps the default no-store, so the photo card can replace it once the cover is fixed.
        if (!produced.rendered.fallback) call.response.header(HttpHeaders.CacheControl, IMMUTABLE)
        call.respondBytes(produced.rendered.png, ContentType.Image.PNG)
    }

    /**
     * Renders (and stores) the image for [key] once; concurrent requests for the same key wait for that
     * work instead of queueing renders of their own. Null (503) when too many renders are pending or the
     * cover cannot be read.
     */
    private suspend fun deduplicateInFlight(key: String, produceWork: suspend () -> Produced?): Produced? {
        val mine = CompletableDeferred<Produced?>()
        inFlight.putIfAbsent(key, mine)?.let { return it.await() }
        try {
            val produced = produceWork()
            mine.complete(produced)
            return produced
        } catch (e: Throwable) {
            mine.completeExceptionally(e)
            throw e
        } finally {
            inFlight.remove(key, mine)
        }
    }

    private suspend fun produceOnce(key: String, card: OgCard): Produced? =
        produceSingleCover(key, card.coverPhotoKey) { cover -> renderOgImage(card, cover) }

    private suspend fun produceSingleCover(
        key: String,
        coverKey: String?,
        renderWithCover: (java.awt.image.BufferedImage?) -> ByteArray,
    ): Produced? {
        recentCoverFailure(key)?.let { failure ->
            return failure.fallback?.let { Produced(Rendered(it, fallback = true), stored = false) }
        }
        val rendered = bitmapWork.withSlotOrNull {
            val jpeg = coverKey?.let {
                readCover(it) ?: return@withSlotOrNull null.also { rememberCoverFailure(key, null) }
            }
            renderSingleCover(coverKey, jpeg, renderWithCover)
        } ?: return null
        if (rendered.fallback) {
            rememberCoverFailure(key, rendered.png)
            return Produced(rendered, stored = false)
        }
        val stored = store != null && storageOrNull("upload") { store.put(key, rendered.png) } != null
        return Produced(rendered, stored = stored)
    }

    private suspend fun produceZineOnce(key: String, card: ZineOgCard): Produced? {
        recentCoverFailure(key)?.let { failure ->
            return failure.fallback?.let { Produced(Rendered(it, fallback = true), stored = false) }
        }
        val rendered = bitmapWork.withSlotOrNull {
            val jpegs = card.photoKeys.map { photoKey ->
                photoKey to (readCover(photoKey) ?: return@withSlotOrNull null.also { rememberCoverFailure(key, null) })
            }
            bitmapWork.exclusive {
                var anyDecodeFailed = false
                val decoded = jpegs.mapNotNull { (photoKey, bytes) ->
                    try {
                        decodeCover(bytes)
                    } catch (e: Exception) {
                        anyDecodeFailed = true
                        log.warn("og: zine cover decode failed for {}", photoKey, e)
                        null
                    }
                }
                Rendered(renderZineOgImage(card, decoded), fallback = anyDecodeFailed)
            }
        } ?: return null
        if (rendered.fallback) rememberCoverFailure(key, rendered.png)
        return Produced(rendered, stored = false)
    }

    /** The stored cover's bytes, or null when storage fails or is slower than [COVER_READ_TIMEOUT]. */
    private suspend fun readCover(coverKey: String): ByteArray? = try {
        withTimeout(COVER_READ_TIMEOUT) { mealRecordImages.read(coverKey) }
    } catch (e: TimeoutCancellationException) {
        log.warn("og: cover read timed out for {}; answering 503", coverKey)
        null
    } catch (e: Exception) {
        if (e is CancellationException) throw e
        log.warn("og: cover read failed for {}; answering 503", coverKey, e)
        null
    }

    /**
     * The cover is decoded inside the exclusive section,
     * so no bitmap outlives a render; one that will not decode gets the text card.
     */
    private suspend fun renderSingleCover(
        coverPhotoKey: String?,
        jpeg: ByteArray?,
        renderWithCover: (java.awt.image.BufferedImage?) -> ByteArray,
    ): Rendered = bitmapWork.exclusive {
        val cover = jpeg?.let { bytes ->
            try {
                decodeCover(bytes)
            } catch (e: Exception) {
                log.warn("og: cover decode failed for {}; drawing the text card", coverPhotoKey, e)
                null
            }
        }
        Rendered(renderWithCover(cover), fallback = jpeg != null && cover == null)
    }

    private fun recentCoverFailure(key: String): CoverFailure? {
        val failure = coverFailures[key] ?: return null
        if (failure.until > System.currentTimeMillis()) return failure
        coverFailures.remove(key, failure)
        return null
    }

    private fun rememberCoverFailure(key: String, fallback: ByteArray?) {
        if (coverFailures.size >= MAX_COVER_FAILURES) coverFailures.clear()
        coverFailures[key] = CoverFailure(fallback, System.currentTimeMillis() + coverFailureTtl.inWholeMilliseconds)
    }

    /** Runs one storage call; a failure is logged and gives null, and the image is then served directly. */
    private suspend fun <T> storageOrNull(action: String, block: suspend () -> T): T? = try {
        block()
    } catch (e: Exception) {
        if (e is CancellationException) throw e
        log.warn("og: image store {} failed; serving the image directly", action, e)
        null
    }

    private fun preview(call: ApplicationCall): OgPreview {
        val id = call.parameters["id"]?.let { runCatching { UUID.fromString(it) }.getOrNull() }
            ?: throw DomainException.NotFound()
        val record = shops.find(id) ?: throw DomainException.NotFound()
        return OgPreview(record, publicBaseUrl, LocalDate.now(JST))
    }

    private fun mealPreview(call: ApplicationCall): MealOgPreview {
        val id = call.parameters["id"]?.let { runCatching { UUID.fromString(it) }.getOrNull() }
            ?: throw DomainException.NotFound()
        val card = loadMealOgCard(db, id) ?: throw DomainException.NotFound()
        return MealOgPreview(card, publicBaseUrl)
    }

    private fun zinePreview(call: ApplicationCall): ZineOgPreview {
        val spec = ZineOgSpec.from(call.request.queryParameters)
        val matched = filterZineShops(shops.list(), spec)
        return ZineOgPreview(spec, ZineOgCard.of(spec, matched), publicBaseUrl)
    }
}
