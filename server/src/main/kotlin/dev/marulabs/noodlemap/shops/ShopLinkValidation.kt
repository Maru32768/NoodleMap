package dev.marulabs.noodlemap.shops

import dev.marulabs.noodlemap.errors.DomainException
import dev.marulabs.noodlemap.errors.FieldError
import dev.marulabs.noodlemap.errors.FieldErrorType
import dev.marulabs.noodlemap.generated.models.ShopLinkInput
import java.net.IDN

internal const val SHOP_LINKS_MAX = 10
private const val SHOP_LINK_URL_MAX_LENGTH = 2048
private const val SHOP_LINK_LABEL_MAX_LENGTH = 100

// WHATWG parses a host whose last label looks numeric (decimal or 0x hex) as IPv4.
private val NUMERIC_LABEL = Regex("^(0x[0-9a-f]*|[0-9]+)$", RegexOption.IGNORE_CASE)
private val HTTP_URL = Regex("^(?i:https?)://([^/?#]*)(.*)$", RegexOption.DOT_MATCHES_ALL)
private const val FORBIDDEN_HOST_CHARS = " #%/:<>?@[\\]^|"

/**
 * Accepts what browsers accept as an http(s) URL with a host (path, query and fragment are free text,
 * IDN and underscore hosts are fine) but rejects other schemes, userinfo, ports other than ASCII 1..65535
 * and numeric-looking hosts that are not a dotted-decimal IPv4 address.
 * Mirrored by `isHttpUrl` in web/src/features/shops/shop-links.ts.
 * shortcut: no IPv6 literal hosts; add them if a shop ever links to one.
 */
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
    // shortcut: browsers also accept short (1.2) and hex/octal IPv4 forms; extend if a link ever needs one.
    return labels.size == 4 && labels.all { label ->
        label.length in 1..3 && (label.length == 1 || !label.startsWith('0')) &&
            label.all { it in '0'..'9' } && label.toInt() <= 255
    }
}

internal fun normalizeLinks(links: List<ShopLinkInput>): List<ShopLinkInput> {
    fun invalid(message: String, type: FieldErrorType): Nothing =
        throw DomainException.InvalidRequestWithFields(message, listOf(FieldError("links", type)))

    if (links.size > SHOP_LINKS_MAX) invalid("too many links", FieldErrorType.OUT_OF_RANGE)
    return links.map { link ->
        val url = link.url.trim()
        if (url.codePointCount(0, url.length) > SHOP_LINK_URL_MAX_LENGTH) {
            invalid("link url too long", FieldErrorType.TOO_LONG)
        }
        if (!isHttpUrl(url)) invalid("invalid link url", FieldErrorType.INVALID_FORMAT)
        val label = link.label?.trim()?.takeIf { it.isNotEmpty() }
        if (label != null && label.codePointCount(0, label.length) > SHOP_LINK_LABEL_MAX_LENGTH) {
            invalid("link label too long", FieldErrorType.TOO_LONG)
        }
        link.copy(url = url, label = label)
    }
}
