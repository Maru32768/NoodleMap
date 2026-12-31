package dev.marulabs.noodlemap.http

import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.OutgoingContent
import io.ktor.server.application.ApplicationCall
import io.ktor.server.application.createApplicationPlugin
import io.ktor.server.application.hooks.ResponseBodyReadyForSend
import io.ktor.server.http.content.HttpStatusCodeContent
import io.ktor.server.response.header
import io.ktor.util.AttributeKey
import java.security.MessageDigest
import java.util.Base64

private val Revalidated = AttributeKey<Unit>("Revalidated")

/**
 * Lets the browser keep this response and revalidate it with If-None-Match, so an unchanged body
 * costs a 304 instead of a full download. Only for responses that are the same for every caller;
 * call it once the body is ready, so a failure keeps NoCache's no-store.
 */
fun ApplicationCall.allowRevalidation() {
    attributes.put(Revalidated, Unit)
    response.header(HttpHeaders.CacheControl, "no-cache")
}

/**
 * The ETag is weak because nginx weakens it on a gzipped 200 but not on a 304, and a cache must not
 * match a strong 304 validator against a weak stored one (RFC 9111 section 4.3.4).
 */
val Revalidation = createApplicationPlugin(name = "Revalidation") {
    on(ResponseBodyReadyForSend) { call, content ->
        if (!call.attributes.contains(Revalidated)) return@on
        if ((call.response.status() ?: HttpStatusCode.OK) != HttpStatusCode.OK) return@on
        if (content !is OutgoingContent.ByteArrayContent) return@on

        val digest = MessageDigest.getInstance("SHA-256").digest(content.bytes())
        val opaque = "\"" + Base64.getUrlEncoder().withoutPadding().encodeToString(digest) + "\""
        call.response.header(HttpHeaders.ETag, "W/$opaque")

        val status = when {
            // If-Match compares strongly, which a weak ETag never passes (RFC 9110 section 13.1.1).
            call.request.headers[HttpHeaders.IfMatch]?.let { it.trim() != "*" } == true -> HttpStatusCode.PreconditionFailed
            call.request.headers[HttpHeaders.IfNoneMatch]?.let { matchesWeakly(it, opaque) } == true -> HttpStatusCode.NotModified
            else -> return@on
        }
        transformBodyTo(HttpStatusCodeContent(status))
    }
}

private fun matchesWeakly(ifNoneMatch: String, opaque: String): Boolean =
    ifNoneMatch.split(',').map { it.trim().removePrefix("W/") }.any { it == "*" || it == opaque }
