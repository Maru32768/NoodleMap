package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.errors.FieldError
import dev.marulabs.noodlemap.errors.FieldErrorType
import dev.marulabs.noodlemap.generated.models.ShopLinkInput
import java.net.IDN

private const val SHOP_LINKS_MAX = 10
private const val SHOP_LINK_URL_MAX_LENGTH = 2048
private const val SHOP_LINK_LABEL_MAX_LENGTH = 100

// WHATWG parses a host whose last label looks numeric (decimal or 0x hex) as IPv4.
private val NUMERIC_LABEL = Regex("^(0x[0-9a-f]*|[0-9]+)$", RegexOption.IGNORE_CASE)
private val HTTP_URL = Regex("^(?i:https?)://([^/?#]*)(.*)$", RegexOption.DOT_MATCHES_ALL)
private const val FORBIDDEN_HOST_CHARS = " #%/:<>?@[\\]^|"

// Keep URL acceptance in sync with the browser checks in web/src/features/shops/shop-links.ts.
internal fun isHttpUrl(url: String): Boolean {
    if (url.any { it.isISOControl() }) return false
    val authority = HTTP_URL.matchEntire(url)?.groupValues?.get(1) ?: return false
    if ('@' in authority) return false
    val colon = authority.lastIndexOf(':')
    val host = if (colon < 0) authority else authority.substring(0, colon)
    val port = if (colon < 0) "" else authority.substring(colon + 1)
    if (port.isNotEmpty() && (!port.all { it in '0'..'9' } || port.toIntOrNull() !in 1..65535)) return false
    if (host.isEmpty()) return false
    val ascii = try {
        IDN.toASCII(host, IDN.ALLOW_UNASSIGNED)
    } catch (_: IllegalArgumentException) {
        return false
    }
    return ascii.isNotEmpty() && ascii.none { it in FORBIDDEN_HOST_CHARS } && isValidIpv4IfNumeric(ascii)
}

private fun isValidIpv4IfNumeric(host: String): Boolean {
    val labels = host.split('.').let { if (it.size > 1 && it.last().isEmpty()) it.dropLast(1) else it }
    if (!NUMERIC_LABEL.matches(labels.last())) return true
    return labels.size == 4 && labels.all { l -> l.length in 1..3 && l.all { it in '0'..'9' } && l.toInt() <= 255 }
}

internal fun normalizeLinks(links: List<ShopLinkInput>): List<ShopLinkInput> {
    fun invalid(message: String, type: FieldErrorType): Nothing =
        throw DomainException.InvalidRequestWithFields(message, listOf(FieldError("links", type)))

    if (links.size > SHOP_LINKS_MAX) invalid("too many links", FieldErrorType.OUT_OF_RANGE)
    return links.map { link ->
        val url = link.url.trim()
        if (url.length > SHOP_LINK_URL_MAX_LENGTH) invalid("link url too long", FieldErrorType.TOO_LONG)
        if (!isHttpUrl(url)) invalid("invalid link url", FieldErrorType.INVALID_FORMAT)
        val label = link.label?.trim()?.takeIf { it.isNotEmpty() }
        if (label != null && label.length > SHOP_LINK_LABEL_MAX_LENGTH) invalid("link label too long", FieldErrorType.TOO_LONG)
        link.copy(url = url, label = label)
    }
}
