package dev.marulabs.noodlemap.mealrecords

import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import java.net.URI

private val loopbackHosts = setOf("localhost", "127.0.0.1")

internal class UploadOrigins(publicBaseUrl: String) {
    private val site = URI(publicBaseUrl)

    // The Vite dev server and e2e preview run on different loopback ports.
    private val localDevelopment = site.scheme.equals("http", true) && site.host.lowercase() in loopbackHosts

    /** A missing Origin is never allowed: browsers always send one on a cross-site POST. */
    fun allows(headers: Headers): Boolean {
        val origin = headers.getAll(HttpHeaders.Origin)?.singleOrNull() ?: return false
        val url = runCatching { URI(origin) }.getOrNull() ?: return false
        if (url.scheme?.lowercase() !in setOf("http", "https") || url.host.isNullOrEmpty() ||
            url.rawUserInfo != null || url.rawQuery != null || url.rawFragment != null ||
            url.rawPath.isNotEmpty() || url.rawAuthority.endsWith(':') || url.port > 65535
        ) return false
        val sameSite = url.scheme.equals(site.scheme, true) && url.host.equals(site.host, true) &&
            url.effectivePort() == site.effectivePort()
        return sameSite || (localDevelopment && url.host.lowercase() in loopbackHosts)
    }

    private fun URI.effectivePort() = when {
        port != -1 -> port
        scheme.equals("https", true) -> 443
        else -> 80
    }
}
