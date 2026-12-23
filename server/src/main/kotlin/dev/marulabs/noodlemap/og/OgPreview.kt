package dev.marulabs.noodlemap.og

import dev.marulabs.noodlemap.shops.ShopRecord
import io.ktor.util.escapeHTML
import java.time.LocalDate

internal const val OG_SHOPS_PATH = "/api/v1/og/shops/"

internal class OgPreview(record: ShopRecord, publicBaseUrl: String, today: LocalDate) {
    val card = OgCard.of(record.shop, record.coverPhotoKey, today)
    val hash = card.hash()
    private val imageFile = "${record.shop.id}/$hash.png"
    val imagePath = "$OG_SHOPS_PATH$imageFile"
    val storageKey = "og/shops/$imageFile"
    val pageUrl = "$publicBaseUrl/search?shop=${record.shop.id}"
    val imageUrl = "$publicBaseUrl$imagePath"

    fun metaHtml(): String {
        val title = card.name.escapeHTML()
        val description = card.description().escapeHTML()
        val url = pageUrl.escapeHTML()
        return """<title>$title | NoodleMap</title>
<meta name="description" content="$description">
<meta property="og:type" content="website">
<meta property="og:site_name" content="NoodleMap">
<meta property="og:title" content="$title">
<meta property="og:description" content="$description">
<meta property="og:url" content="$url">
<meta property="og:image" content="${imageUrl.escapeHTML()}">
<meta property="og:image:width" content="$OG_WIDTH">
<meta property="og:image:height" content="$OG_HEIGHT">
<meta name="twitter:card" content="summary_large_image">
<link rel="canonical" href="$url">
"""
    }
}
