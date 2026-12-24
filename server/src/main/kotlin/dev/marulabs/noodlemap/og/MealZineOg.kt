package dev.marulabs.noodlemap.og

import dev.marulabs.noodlemap.common.JST
import dev.marulabs.noodlemap.db.NoodleMapDb
import dev.marulabs.noodlemap.generated.models.BusinessDay
import dev.marulabs.noodlemap.generated.models.BusinessHours
import dev.marulabs.noodlemap.generated.models.BusinessHoursKind
import dev.marulabs.noodlemap.generated.models.CategorySlug
import dev.marulabs.noodlemap.generated.models.Shop
import dev.marulabs.noodlemap.shops.ShopRecord
import io.ktor.http.Parameters
import io.ktor.util.escapeHTML
import java.awt.Color
import java.awt.Graphics2D
import java.awt.LinearGradientPaint
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.net.URLEncoder
import java.security.MessageDigest
import java.text.Normalizer
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.ZonedDateTime
import java.util.UUID
import javax.imageio.ImageIO
import kotlin.math.ceil

internal const val OG_MEAL_RECORDS_PATH = "/api/v1/og/meal-records/"
internal const val OG_ZINE_PATH = "/api/v1/og/zine"

private const val MEAL_TEMPLATE_VERSION = 1
private const val ZINE_TEMPLATE_VERSION = 2
private const val ZINE_MAX_TITLE_CHARS = 60
private const val ZINE_MAX_NOTE_CHARS = 140
private const val ZINE_MAX_QUERY_CHARS = 100
private const val ZINE_MAX_TAGS = 10
private const val ZINE_MAX_COLLAGE_PHOTOS = 4
private const val COLLAGE_GAP = 4

private val GLASS_PILL = Color(0xfa, 0xf6, 0xec, 52)
private val GOLD_PILL = Color(0x8c, 0x2e, 0x21)
private val GOLD_TEXT = Color(0xff, 0xef, 0xc2)

private fun clampCodePoints(raw: String?, max: Int): String? {
    val trimmed = raw?.trim()?.replace(Regex("\\s+"), " ")?.takeIf { it.isNotEmpty() } ?: return null
    if (trimmed.codePointCount(0, trimmed.length) <= max) return trimmed
    return trimmed.substring(0, trimmed.offsetByCodePoints(0, max))
}

private fun formatRateNumber(rate: Double): String =
    if (rate % 1.0 == 0.0) rate.toInt().toString() else "%.1f".format(rate)

internal fun preferenceBadgeLabel(rate: Double?): String? {
    if (rate == null) return null
    val num = formatRateNumber(rate)
    return when {
        rate >= 100.0 -> "最推し$num"
        rate >= 90.0 -> "推し$num"
        rate >= 80.0 -> "再訪$num"
        else -> num
    }
}

private fun formatJapaneseDate(iso: String?): String {
    val date = iso?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return "日付不明"
    return "${date.year}年${date.monthValue}月${date.dayOfMonth}日"
}

/** Mirrors web/src/features/search/normalize.ts (NFKC + lowercase + katakana-to-hiragana). */
internal fun normalizeSearchText(raw: String): String {
    val nfkc = Normalizer.normalize(raw, Normalizer.Form.NFKC).lowercase()
    return buildString(nfkc.length) {
        for (ch in nfkc) {
            append(if (ch in '\u30A1'..'\u30F6') (ch.code - 0x60).toChar() else ch)
        }
    }
}

private fun sha256Hex16(vararg parts: Any): String {
    val input = buildString {
        for (part in parts) {
            val s = part.toString()
            append(s.length).append(':').append(s)
        }
    }
    return MessageDigest.getInstance("SHA-256").digest(input.toByteArray())
        .joinToString("") { "%02x".format(it) }
        .take(16)
}

internal fun renderMetaHtml(
    title: String,
    description: String,
    pageUrl: String,
    imageUrl: String,
    ogType: String,
): String {
    val escapedTitle = title.escapeHTML()
    val escapedDescription = description.escapeHTML()
    val escapedUrl = pageUrl.escapeHTML()
    return """<title>$escapedTitle | NoodleMap</title>
<meta name="description" content="$escapedDescription">
<meta property="og:type" content="$ogType">
<meta property="og:site_name" content="NoodleMap">
<meta property="og:title" content="$escapedTitle">
<meta property="og:description" content="$escapedDescription">
<meta property="og:url" content="$escapedUrl">
<meta property="og:image" content="${imageUrl.escapeHTML()}">
<meta property="og:image:width" content="$OG_WIDTH">
<meta property="og:image:height" content="$OG_HEIGHT">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="$escapedUrl">
"""
}

internal data class MealOgCard(
    val id: UUID,
    val title: String,
    val menuSummary: String?,
    val eatenDateLabel: String,
    val rate: Double?,
    val venueName: String?,
    val publicNoteExcerpt: String?,
    val coverPhotoKey: String?,
) {
    val preferenceLabel: String? get() = preferenceBadgeLabel(rate)

    fun hash(): String = sha256Hex16(
        MEAL_TEMPLATE_VERSION,
        title,
        menuSummary.orEmpty(),
        eatenDateLabel,
        preferenceLabel.orEmpty(),
        venueName.orEmpty(),
        publicNoteExcerpt.orEmpty(),
        coverPhotoKey.orEmpty(),
    )

    fun description(): String = listOfNotNull(
        menuSummary,
        preferenceLabel,
        eatenDateLabel,
        venueName,
        publicNoteExcerpt,
    ).filter { it.isNotEmpty() }.joinToString("･")
}

internal fun loadMealOgCard(db: NoodleMapDb, id: UUID): MealOgCard? {
    val row = db.mealRecordsQueries.findMealRecord(id).executeAsOneOrNull() ?: return null
    val shops = db.mealRecordShopsQueries.findShopsByMealRecordIds(listOf(id)).executeAsList()
    val venue = row.venue_id?.let { db.venuesQueries.findVenue(it).executeAsOneOrNull() }
    val menuItems = db.mealRecordMenuItemsQueries.findMealRecordMenuItemsByMealRecordIds(listOf(id)).executeAsList()
    val firstPhotoKey = db.mealRecordImagesQueries.findMealRecordImagesByMealRecordIds(listOf(id))
        .executeAsList().firstOrNull()?.storage_key
    val title = shops.joinToString(" × ") { it.name }.ifEmpty { venue?.name ?: "食べた記録" }
    val menuSummary = when {
        menuItems.isEmpty() -> null
        menuItems.size == 1 -> menuItems[0].name
        else -> "${menuItems[0].name} ほか${menuItems.size - 1}品"
    }
    // Never include private_note in public OGP metadata or images.
    val excerpt = clampCodePoints(row.public_note, 72)
    return MealOgCard(
        id = id,
        title = title,
        menuSummary = menuSummary,
        eatenDateLabel = formatJapaneseDate(row.eaten_on),
        rate = row.rate,
        venueName = venue?.name?.takeIf { shops.isNotEmpty() },
        publicNoteExcerpt = excerpt,
        coverPhotoKey = firstPhotoKey,
    )
}

internal class MealOgPreview(val card: MealOgCard, publicBaseUrl: String) {
    val hash = card.hash()
    private val imageFile = "${card.id}/$hash.png"
    val imagePath = "$OG_MEAL_RECORDS_PATH$imageFile"
    val storageKey = "og/meal-records/$imageFile"
    val pageUrl = "$publicBaseUrl/meal-records/${card.id}"
    val imageUrl = "$publicBaseUrl$imagePath"

    fun metaHtml(): String = renderMetaHtml(
        title = listOfNotNull(card.title, card.menuSummary).joinToString(" - "),
        description = card.description(),
        pageUrl = pageUrl,
        imageUrl = imageUrl,
        ogType = "article",
    )
}

internal data class ZineBounds(val south: Double, val west: Double, val north: Double, val east: Double)

internal data class ZineOgSpec(
    val title: String,
    val note: String?,
    val category: CategorySlug?,
    val eatenStatus: String?,
    val wishLevels: List<String>,
    val favMin: Double?,
    val walkMax: Int?,
    val query: String?,
    val tagIds: List<String>,
    val bounds: ZineBounds?,
    val lat: Double?,
    val lng: Double?,
    val zoom: Double?,
    val openNow: Boolean,
    val viewportOff: Boolean,
) {
    fun canonicalQuery(): String {
        val pairs = mutableListOf("zine" to "1")
        pairs += "title" to title
        note?.let { pairs += "note" to it }
        category?.let { pairs += "cat" to it.value }
        eatenStatus?.let { pairs += "st" to it }
        if (wishLevels.isNotEmpty()) pairs += "wl" to wishLevels.joinToString(",")
        favMin?.let { pairs += "fav" to formatRateNumber(it) }
        walkMax?.let { pairs += "walk" to it.toString() }
        query?.let { pairs += "q" to it }
        if (tagIds.isNotEmpty()) pairs += "tags" to tagIds.joinToString(",")
        bounds?.let { pairs += "bounds" to "${it.south},${it.west},${it.north},${it.east}" }
        if (viewportOff) pairs += "vp" to "0"
        if (lat != null && lng != null) {
            pairs += "lat" to lat.toString()
            pairs += "lng" to lng.toString()
        }
        zoom?.let { pairs += "z" to it.toString() }
        if (openNow) pairs += "open" to "now"
        return pairs.joinToString("&") { (k, v) ->
            "$k=${URLEncoder.encode(v, Charsets.UTF_8)}"
        }
    }

    companion object {
        private val VALID_WISH_LEVELS = setOf("low", "medium", "high")

        fun from(params: Parameters): ZineOgSpec {
            val title = clampCodePoints(params["title"], ZINE_MAX_TITLE_CHARS) ?: "Maru's Noodle Map特集"
            val note = clampCodePoints(params["note"], ZINE_MAX_NOTE_CHARS)
            val category = params["cat"]?.let(CategorySlug::fromValue)
            val eatenStatus = params["st"]?.takeIf { it == "eaten" || it == "wish" }
            val wishLevels = params["wl"]?.split(",")?.map { it.trim() }
                ?.filter { it in VALID_WISH_LEVELS }?.distinct().orEmpty()
            val favMin = params["fav"]?.toDoubleOrNull()?.takeIf { it.isFinite() && it in 1.0..100.0 }
            val walkMax = params["walk"]?.toIntOrNull()?.takeIf { it in 1..60 }
            val query = clampCodePoints(params["q"], ZINE_MAX_QUERY_CHARS)
            val tagIds = params["tags"]?.split(",")?.mapNotNull { raw ->
                runCatching { UUID.fromString(raw.trim()).toString() }.getOrNull()
            }?.distinct()?.take(ZINE_MAX_TAGS).orEmpty()
            val bounds = params["bounds"]?.split(",")?.takeIf { it.size == 4 }?.mapNotNull {
                it.trim().toDoubleOrNull()?.takeIf(Double::isFinite)
            }?.takeIf { it.size == 4 && it[0] <= it[2] && it[1] <= it[3] }?.let {
                ZineBounds(it[0], it[1], it[2], it[3])
            }
            val lat = params["lat"]?.toDoubleOrNull()?.takeIf { it.isFinite() && it in -90.0..90.0 }
            val lng = params["lng"]?.toDoubleOrNull()?.takeIf { it.isFinite() && it in -180.0..180.0 }
            val zoom = params["z"]?.toDoubleOrNull()?.takeIf { it.isFinite() && it in 1.0..20.0 }
            return ZineOgSpec(
                title = title,
                note = note,
                category = category,
                eatenStatus = eatenStatus,
                wishLevels = wishLevels,
                favMin = favMin,
                walkMax = walkMax,
                query = query,
                tagIds = tagIds,
                bounds = bounds,
                lat = lat,
                lng = lng,
                zoom = zoom,
                openNow = params["open"] == "now",
                viewportOff = params["vp"] == "0",
            )
        }
    }
}

private fun businessDayOf(dow: DayOfWeek): BusinessDay = when (dow) {
    DayOfWeek.MONDAY -> BusinessDay.MON
    DayOfWeek.TUESDAY -> BusinessDay.TUE
    DayOfWeek.WEDNESDAY -> BusinessDay.WED
    DayOfWeek.THURSDAY -> BusinessDay.THU
    DayOfWeek.FRIDAY -> BusinessDay.FRI
    DayOfWeek.SATURDAY -> BusinessDay.SAT
    DayOfWeek.SUNDAY -> BusinessDay.SUN
}

private fun parseBusinessMinutes(hhmm: String): Int? {
    val parts = hhmm.split(":")
    if (parts.size != 2) return null
    val h = parts[0].toIntOrNull() ?: return null
    val m = parts[1].toIntOrNull() ?: return null
    return h * 60 + m
}

private fun isTemporarilyClosedOn(shop: Shop, date: LocalDate): Boolean {
    val start = shop.temporaryClosure?.startsOn?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: return false
    if (date.isBefore(start)) return false
    val reopens = shop.temporaryClosure.reopensOn?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    return reopens == null || date.isBefore(reopens)
}

internal fun isShopOpenAt(shop: Shop, now: ZonedDateTime): Boolean {
    val hours: BusinessHours = shop.businessHours ?: return false
    if (hours.kind != BusinessHoursKind.WEEKLY) return false
    val today = now.toLocalDate()
    val minuteOfDay = now.hour * 60 + now.minute
    for (dayOffset in listOf(-1L, 0L)) {
        val date = today.plusDays(dayOffset)
        val closedDate = shop.closedAt?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        if (closedDate != null && !closedDate.isAfter(date)) continue
        val openedDate = shop.openedAt?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        if (openedDate != null && openedDate.isAfter(date)) continue
        if (isTemporarilyClosedOn(shop, date)) continue
        val row = hours.days.find { it.day == businessDayOf(date.dayOfWeek) } ?: continue
        val weekOfMonth = (date.dayOfMonth - 1) / 7 + 1
        if (row.closedWeeks?.contains(weekOfMonth) == true) continue
        val checkMinute = if (dayOffset == -1L) minuteOfDay + 24 * 60 else minuteOfDay
        if (row.periods.any { p ->
                val opens = parseBusinessMinutes(p.opensAt) ?: return@any false
                val closes = parseBusinessMinutes(p.closesAt) ?: return@any false
                checkMinute in opens until closes
            }
        ) {
            return true
        }
    }
    return false
}

internal fun filterZineShops(
    records: List<ShopRecord>,
    spec: ZineOgSpec,
    now: ZonedDateTime = ZonedDateTime.now(JST),
): List<ShopRecord> {
    val today = now.toLocalDate()
    val queryTokens = spec.query?.let(::normalizeSearchText)
        ?.split(Regex("\\s+"))
        ?.filter { it.isNotEmpty() }
        .orEmpty()
    val tagSet = spec.tagIds.toSet()
    val wishLevelSet = spec.wishLevels.toSet()
    return records.filter { rec ->
        val shop = rec.shop
        val closedDate = shop.closedAt?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
        if (closedDate != null && !closedDate.isAfter(today)) return@filter false
        if (spec.openNow && !isShopOpenAt(shop, now)) return@filter false
        if (spec.category != null && shop.category != spec.category) return@filter false
        if (spec.eatenStatus == "eaten" && !shop.eaten) return@filter false
        if (spec.eatenStatus == "wish" && shop.eaten) return@filter false
        if (wishLevelSet.isNotEmpty() && !shop.eaten && (shop.wishLevel ?: "medium") !in wishLevelSet) {
            return@filter false
        }
        if (spec.favMin != null && (shop.rate ?: 0.0) < spec.favMin) return@filter false
        if (spec.walkMax != null) {
            val dist = shop.nearestStation?.distanceMeters ?: return@filter false
            val minutes = ceil(dist / 80.0).toInt()
            if (minutes > spec.walkMax) return@filter false
        }
        if (tagSet.isNotEmpty() && shop.tags.none { it.id in tagSet }) return@filter false
        if (spec.bounds != null && !spec.viewportOff && queryTokens.isEmpty()) {
            val b = spec.bounds
            if (shop.lat < b.south || shop.lat > b.north || shop.lng < b.west || shop.lng > b.east) {
                return@filter false
            }
        }
        if (queryTokens.isNotEmpty()) {
            val haystack = buildList {
                add(normalizeSearchText(shop.name))
                shop.nameKana?.let { add(normalizeSearchText(it)) }
                add(normalizeSearchText(shop.address))
                shop.nearestStation?.name?.let { add(normalizeSearchText("${it}駅")) }
                shop.tags.forEach { add(normalizeSearchText(it.label)) }
            }
            if (!queryTokens.all { tok -> haystack.any { it.contains(tok) } }) return@filter false
        }
        true
    }.sortedWith(
        compareByDescending<ShopRecord> { it.shop.rate ?: 0.0 }
            .thenByDescending { it.shop.mealRecordCount }
            .thenBy { it.shop.id },
    )
}

internal data class ZineOgCard(
    val title: String,
    val note: String?,
    val shopCount: Int,
    val photoKeys: List<String>,
    val topShopNames: List<String>,
) {
    /** Subtitle drawn on the OGP card; included in [hash] so cached cards always match rendered text. */
    val subtitle: String? get() = note ?: topShopNames.takeIf { it.isNotEmpty() }?.joinToString("･")

    fun hash(): String = sha256Hex16(
        ZINE_TEMPLATE_VERSION,
        title,
        subtitle.orEmpty(),
        shopCount,
        photoKeys.joinToString("|"),
    )

    fun description(): String = buildList {
        note?.let(::add)
        add("${shopCount}軒収録")
        if (topShopNames.isNotEmpty()) add(topShopNames.joinToString("･"))
    }.joinToString(" / ")

    companion object {
        fun of(spec: ZineOgSpec, matched: List<ShopRecord>): ZineOgCard {
            val photoKeys = matched.mapNotNull { it.coverThumbKey ?: it.coverPhotoKey }
                .distinct()
                .take(ZINE_MAX_COLLAGE_PHOTOS)
            return ZineOgCard(
                title = spec.title,
                note = spec.note,
                shopCount = matched.size,
                photoKeys = photoKeys,
                topShopNames = matched.take(3).map { it.shop.name },
            )
        }
    }
}

internal class ZineOgPreview(val spec: ZineOgSpec, val card: ZineOgCard, publicBaseUrl: String) {
    val hash = card.hash()
    private val canonicalQuery = spec.canonicalQuery()
    val imagePath = "$OG_ZINE_PATH/$hash.png?$canonicalQuery"
    val cacheKey = "zine:$hash"
    val pageUrl = "$publicBaseUrl/search?$canonicalQuery"
    val imageUrl = "$publicBaseUrl$imagePath"

    fun metaHtml(): String = renderMetaHtml(
        title = card.title,
        description = card.description(),
        pageUrl = pageUrl,
        imageUrl = imageUrl,
        ogType = "website",
    )
}

private fun drawCoverInRect(g: Graphics2D, image: BufferedImage, x: Int, y: Int, w: Int, h: Int) {
    val oldClip = g.clip
    g.setClip(x, y, w, h)
    val scale = maxOf(w.toDouble() / image.width, h.toDouble() / image.height)
    val dw = ceil(image.width * scale).toInt()
    val dh = ceil(image.height * scale).toInt()
    g.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh, null)
    g.clip = oldClip
}

private fun configureGraphics(g: Graphics2D) {
    g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
    g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON)
    g.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON)
    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC)
}

private fun fitTitleFont(g: Graphics2D, text: String, startSize: Float, minSize: Float, maxWidth: Int) {
    var size = startSize
    while (size > minSize && g.getFontMetrics(ogBaseFont.deriveFont(size)).stringWidth(text) > maxWidth) {
        size -= 6f
    }
    g.font = ogBaseFont.deriveFont(size)
}

internal fun renderMealOgImage(card: MealOgCard, cover: BufferedImage?): ByteArray {
    val img = BufferedImage(OG_WIDTH, OG_HEIGHT, BufferedImage.TYPE_INT_RGB)
    val g = img.createGraphics()
    try {
        configureGraphics(g)
        val margin = 64
        val contentWidth = OG_WIDTH - margin * 2
        val pills = buildList {
            add(Pill("一杯の記録", OG_SHU, OG_PAPER))
            card.preferenceLabel?.let { label ->
                val isTop = (card.rate ?: 0.0) >= 100.0
                add(
                    Pill(
                        label,
                        if (isTop) GOLD_PILL else if (cover != null) GLASS_PILL else OG_BG,
                        if (isTop) GOLD_TEXT else if (cover != null) OG_ON_PHOTO else OG_INK,
                    ),
                )
            }
            add(Pill(card.eatenDateLabel, if (cover != null) GLASS_PILL else OG_BG, if (cover != null) OG_ON_PHOTO else OG_INK_MUTED))
        }

        if (cover != null) {
            drawCoverInRect(g, cover, 0, 0, OG_WIDTH, OG_HEIGHT)
            g.paint = LinearGradientPaint(
                0f, 120f, 0f, OG_HEIGHT.toFloat(),
                floatArrayOf(0f, 0.45f, 1f),
                arrayOf(Color(0, 0, 0, 0), Color(0, 0, 0, 185), Color(0, 0, 0, 232)),
            )
            g.fillRect(0, 120, OG_WIDTH, OG_HEIGHT - 120)

            drawPills(g, pills, margin, 260, margin + contentWidth, outline = OG_ON_PHOTO_FAINT)

            fitTitleFont(g, card.title, 74f, 48f, contentWidth)
            drawShadowed(g, ellipsize(card.title, g.fontMetrics, contentWidth), margin, 405, OG_ON_PHOTO)

            card.menuSummary?.let { menu ->
                g.font = ogBaseFont.deriveFont(36f)
                drawShadowed(g, ellipsize(menu, g.fontMetrics, contentWidth), margin, 472, OG_ON_PHOTO_MUTED)
            }

            drawPhotoFooter(g, margin, card.publicNoteExcerpt ?: card.venueName)
        } else {
            drawWashiFrame(g, margin)
            drawPills(g, pills, margin, 170, margin + contentWidth)

            fitTitleFont(g, card.title, 78f, 48f, contentWidth)
            g.color = OG_INK
            g.drawString(ellipsize(card.title, g.fontMetrics, contentWidth), margin, 326)

            card.menuSummary?.let { menu ->
                g.font = ogBaseFont.deriveFont(38f)
                g.color = OG_INK_MUTED
                g.drawString(ellipsize(menu, g.fontMetrics, contentWidth), margin, 402)
            }

            (card.publicNoteExcerpt ?: card.venueName)?.let { note ->
                g.font = ogBaseFont.deriveFont(30f)
                g.color = OG_INK_MUTED
                g.drawString(ellipsize(note, g.fontMetrics, contentWidth), margin, 486)
            }
        }
    } finally {
        g.dispose()
    }
    return ByteArrayOutputStream().also { ImageIO.write(img, "png", it) }.toByteArray()
}

internal fun renderZineOgImage(card: ZineOgCard, photos: List<BufferedImage>): ByteArray {
    val img = BufferedImage(OG_WIDTH, OG_HEIGHT, BufferedImage.TYPE_INT_RGB)
    val g = img.createGraphics()
    try {
        configureGraphics(g)
        val margin = 64
        val contentWidth = OG_WIDTH - margin * 2
        val hasPhotos = photos.isNotEmpty()
        val pills = listOf(
            Pill("特集ZINE", OG_SHU, OG_PAPER),
            Pill("${card.shopCount}軒収録", if (hasPhotos) GLASS_PILL else OG_BG, if (hasPhotos) OG_ON_PHOTO else OG_INK),
        )

        if (hasPhotos) {
            g.color = OG_PAPER
            g.fillRect(0, 0, OG_WIDTH, OG_HEIGHT)
            when (photos.size) {
                1 -> drawCoverInRect(g, photos[0], 0, 0, OG_WIDTH, OG_HEIGHT)
                2 -> {
                    val colW = (OG_WIDTH - COLLAGE_GAP) / 2
                    drawCoverInRect(g, photos[0], 0, 0, colW, OG_HEIGHT)
                    drawCoverInRect(g, photos[1], colW + COLLAGE_GAP, 0, OG_WIDTH - colW - COLLAGE_GAP, OG_HEIGHT)
                }
                3 -> {
                    val colW = (OG_WIDTH - COLLAGE_GAP * 2) / 3
                    drawCoverInRect(g, photos[0], 0, 0, colW, OG_HEIGHT)
                    drawCoverInRect(g, photos[1], colW + COLLAGE_GAP, 0, colW, OG_HEIGHT)
                    drawCoverInRect(g, photos[2], (colW + COLLAGE_GAP) * 2, 0, OG_WIDTH - (colW + COLLAGE_GAP) * 2, OG_HEIGHT)
                }
                else -> {
                    val cellW = (OG_WIDTH - COLLAGE_GAP) / 2
                    val cellH = (OG_HEIGHT - COLLAGE_GAP) / 2
                    drawCoverInRect(g, photos[0], 0, 0, cellW, cellH)
                    drawCoverInRect(g, photos[1], cellW + COLLAGE_GAP, 0, OG_WIDTH - cellW - COLLAGE_GAP, cellH)
                    drawCoverInRect(g, photos[2], 0, cellH + COLLAGE_GAP, cellW, OG_HEIGHT - cellH - COLLAGE_GAP)
                    drawCoverInRect(g, photos[3], cellW + COLLAGE_GAP, cellH + COLLAGE_GAP, OG_WIDTH - cellW - COLLAGE_GAP, OG_HEIGHT - cellH - COLLAGE_GAP)
                }
            }

            g.paint = LinearGradientPaint(
                0f, 120f, 0f, OG_HEIGHT.toFloat(),
                floatArrayOf(0f, 0.45f, 1f),
                arrayOf(Color(0, 0, 0, 18), Color(0, 0, 0, 195), Color(0, 0, 0, 238)),
            )
            g.fillRect(0, 120, OG_WIDTH, OG_HEIGHT - 120)

            drawPills(g, pills, margin, 268, margin + contentWidth, outline = OG_ON_PHOTO_FAINT)

            fitTitleFont(g, card.title, 72f, 44f, contentWidth)
            drawShadowed(g, ellipsize(card.title, g.fontMetrics, contentWidth), margin, 412, OG_ON_PHOTO)

            card.subtitle?.let { subline ->
                g.font = ogBaseFont.deriveFont(32f)
                drawShadowed(g, ellipsize(subline, g.fontMetrics, contentWidth), margin, 482, OG_ON_PHOTO_MUTED)
            }

            drawPhotoFooter(g, margin, "Maru's Noodle Map")
        } else {
            drawWashiFrame(g, margin)
            drawPills(g, pills, margin, 170, margin + contentWidth)

            fitTitleFont(g, card.title, 76f, 44f, contentWidth)
            g.color = OG_INK
            g.drawString(ellipsize(card.title, g.fontMetrics, contentWidth), margin, 330)

            card.subtitle?.let { subline ->
                g.font = ogBaseFont.deriveFont(32f)
                g.color = OG_INK_MUTED
                g.drawString(ellipsize(subline, g.fontMetrics, contentWidth), margin, 420)
            }
        }
    } finally {
        g.dispose()
    }
    return ByteArrayOutputStream().also { ImageIO.write(img, "png", it) }.toByteArray()
}

private fun drawWashiFrame(g: Graphics2D, margin: Int) {
    g.color = OG_BG
    g.fillRect(0, 0, OG_WIDTH, OG_HEIGHT)
    g.color = OG_PAPER
    g.fillRoundRect(32, 32, OG_WIDTH - 64, OG_HEIGHT - 64, 40, 40)
    g.color = OG_SHU
    g.fillRect(margin, OG_HEIGHT - 72, OG_WIDTH - margin * 2, 6)
    g.drawImage(ogLogo, margin, 72, 60, 60, null)
    g.font = ogBaseFont.deriveFont(30f)
    g.color = OG_INK
    g.drawString("NoodleMap", margin + 76, centerBaseline(g, 72, 60))
}

private fun drawPhotoFooter(g: Graphics2D, margin: Int, leftText: String?) {
    val rowTop = 548
    val rowHeight = 44
    g.font = ogBaseFont.deriveFont(28f)
    val brandX = OG_WIDTH - margin - (rowHeight + 12 + g.fontMetrics.stringWidth("NoodleMap"))
    g.drawImage(ogLogo, brandX, rowTop, rowHeight, rowHeight, null)
    drawShadowed(g, "NoodleMap", brandX + rowHeight + 12, centerBaseline(g, rowTop, rowHeight), OG_ON_PHOTO)
    if (!leftText.isNullOrEmpty()) {
        g.font = ogBaseFont.deriveFont(28f)
        val clipped = ellipsize(leftText, g.fontMetrics, brandX - 32 - margin)
        drawShadowed(g, clipped, margin, centerBaseline(g, rowTop, rowHeight), OG_ON_PHOTO_MUTED)
    }
}
