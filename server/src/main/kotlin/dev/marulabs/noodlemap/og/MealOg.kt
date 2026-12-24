package dev.marulabs.noodlemap.og

import dev.marulabs.noodlemap.db.NoodleMapDb
import dev.marulabs.noodlemap.generated.models.MealRecordStatus
import io.ktor.util.escapeHTML
import java.awt.Color
import java.awt.Graphics2D
import java.awt.LinearGradientPaint
import java.awt.RenderingHints
import java.awt.image.BufferedImage
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.time.LocalDate
import java.util.UUID
import javax.imageio.ImageIO
import kotlin.math.ceil

internal const val OG_MEAL_RECORDS_PATH = "/api/v1/og/meal-records/"

private const val MEAL_TEMPLATE_VERSION = 1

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
    if (row.status != MealRecordStatus.PUBLISHED.value) return null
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

    fun metaHtml(): String {
        val escapedTitle = listOfNotNull(card.title, card.menuSummary).joinToString(" - ").escapeHTML()
        val escapedDescription = card.description().escapeHTML()
        val escapedUrl = pageUrl.escapeHTML()
        return """<title>$escapedTitle | NoodleMap</title>
<meta name="description" content="$escapedDescription">
<meta property="og:type" content="article">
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
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON)
        g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON)
        g.setRenderingHint(RenderingHints.KEY_FRACTIONALMETRICS, RenderingHints.VALUE_FRACTIONALMETRICS_ON)
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC)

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
